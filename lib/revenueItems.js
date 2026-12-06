// Earnings — server side (admin /earnings, /api/earnings*), always on the ACTIVE country's DB:
//   loadLedger  payments (auto) + revenue_items (manual, migration 018) → one ledger (lib/earnings.js)
//   createItem / updateItem / deleteItem  manual revenue, validated (validateItem)
//   revenueRoute  session → page access (Super Admin or Earnings in their page access) → handler
// Reads `payments` only — no Stripe calls. Before migration 018 runs in a country DB the ledger
// is the automatic rows only (manualReady: false) and writes answer migration_pending.
import 'server-only';
import { NextResponse } from 'next/server';
import { getSession } from './auth';
import { activeCountry } from './adminCountry';
import { dbFor } from './db';
import { isMissingTable } from './automationDb';
import { fromPayment, fromItem, validateItem, canEditRevenue, isUuid, MIGRATION_FILE, withPlanStatus } from './earnings';
import { syncStripePayments, stripeConfigured } from './stripeRevenue';

export const STRIPE_MIGRATION = 'migrations/019_revenue_items_stripe.sql';

export class RevenueError extends Error {
  constructor(code, status = 400, extra = {}) { super(code); this.code = code; this.status = status; Object.assign(this, extra); }
}

const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const inList = (ids) => `in.(${ids.map((i) => `"${String(i).replace(/"/g, '')}"`).join(',')})`;
const BASE_COLS = 'id,customer,product_type,package,amount_usd,billing,start_date,end_date,status,ad_campaign_id,user_id,notes,created_by,updated_by,created_at,updated_at';
const ITEM_COLS = `${BASE_COLS},stripe_customer,stripe_ref,parent_id`;
const isMissingStripeCols = (e) => /stripe_customer|stripe_ref|parent_id|42703/i.test(String(e?.message || e));

// The country's ads (for the "link to an ad" picker and labels). [] where ads aren't set up.
export async function listAds(country) {
  return dbFor(country).select('ad_campaigns', 'select=id,name,advertiser,status,starts_on,ends_on&order=created_at.desc&limit=500').catch(() => []);
}

// The manual entries, or null when migration 018 hasn't run in this country DB.
// → { items, stripeReady } — stripeReady false = migration 019 (Stripe columns) not run yet.
export async function listItems(country) {
  const db = dbFor(country);
  try {
    return { items: await db.select('revenue_items', `select=${ITEM_COLS}&order=start_date.desc&limit=5000`), stripeReady: true };
  } catch (e) {
    if (isMissingStripeCols(e) && !/relation .*revenue_items.* does not exist|PGRST205/i.test(String(e?.message))) {
      try { return { items: await db.select('revenue_items', `select=${BASE_COLS}&order=start_date.desc&limit=5000`), stripeReady: false }; } catch (e2) { if (isMissingTable(e2)) return { items: null, stripeReady: false }; throw e2; }
    }
    if (isMissingTable(e)) return { items: null, stripeReady: false };
    throw e;
  }
}

// Stripe → revenue rows, at most every 10 min per country (or now, when forced).
const lastSync = new Map();
export async function syncStripe(country, { force = false } = {}) {
  if (!stripeConfigured()) return { configured: false };
  const at = lastSync.get(country) || 0;
  if (!force && Date.now() - at < 10 * 60e3) return { configured: true, skipped: 'recent' };
  lastSync.set(country, Date.now());
  try { return await syncStripePayments(dbFor(country)); } catch (e) { return { configured: true, error: String(e?.message || e).slice(0, 200) }; }
}

// → { country, rows, manualReady, ads }
export async function loadLedger(country, now = new Date()) {
  const { select } = dbFor(country);
  const pre = await listItems(country);
  // Stripe-linked plans: pull new payments first (throttled), then read everything
  const stripe = pre.stripeReady && pre.items?.some((i) => i.stripe_customer) ? await syncStripe(country) : { configured: stripeConfigured() };
  const [pays, list, ads] = await Promise.all([
    select('payments', 'select=id,user_id,property_id,kind,plan,amount_usd,status,created_at,highlight_until,card_brand,card_last4,failure_reason&kind=in.(highlight,renewal,listing,listing_extend)&status=in.(succeeded,failed,started)&order=created_at.desc&limit=20000'),
    stripe.added ? listItems(country) : Promise.resolve(pre),
    listAds(country),
  ]);
  const items = list.items;
  const users = new Map();
  for (const part of chunks([...new Set(pays.map((r) => r.user_id).filter(Boolean))], 150)) {
    for (const u of await select('users', `select=id,email,full_name&id=${inList(part)}`).catch(() => [])) users.set(String(u.id), u);
  }
  const props = new Map();
  for (const part of chunks([...new Set(pays.map((r) => r.property_id).filter(Boolean))], 150)) {
    for (const p of await select('properties', `select=id,property_type,neighborhood,city&id=${inList(part)}`).catch(() => [])) props.set(String(p.id), p);
  }
  const adMap = new Map(ads.map((a) => [String(a.id), a]));
  const auto = pays.map((p) => {
    const u = users.get(String(p.user_id)) || {};
    const pr = props.get(String(p.property_id));
    const listing = pr ? [pr.property_type, pr.neighborhood || pr.city].filter(Boolean).join(' · ') : (p.property_id ? 'Deleted listing' : null);
    return fromPayment(p, { email: u.email || null, name: u.full_name || null, listing }, now);
  }).filter(Boolean);
  const manual = (items || []).map((i) => fromItem(i, now, adMap));
  return {
    country, manualReady: items !== null, migration: MIGRATION_FILE,
    stripe: { ready: !!list.stripeReady, configured: stripeConfigured(), migration: STRIPE_MIGRATION, ...(stripe.added || stripe.errors?.length ? { added: stripe.added || 0, errors: stripe.errors || [] } : {}) },
    rows: withPlanStatus([...manual, ...auto], now).sort((a, b) => String(b.start || '').localeCompare(String(a.start || ''))),
    ads: ads.map((a) => ({ id: a.id, name: a.name, advertiser: a.advertiser, status: a.status })),
  };
}

async function checkAd(country, id) {
  if (!id) return;
  const hit = await dbFor(country).select('ad_campaigns', `select=id&id=eq.${id}&limit=1`).catch(() => []);
  if (!hit.length) throw new RevenueError('invalid', 400, { errors: ['ad_campaign_id'] });
}

async function needStripeCols(country, body) {
  if (!body || !body.stripe_customer) return;
  const { stripeReady } = await listItems(country);
  if (!stripeReady) throw new RevenueError('migration_pending', 409, { migration: STRIPE_MIGRATION });
}

export async function createItem(country, body, by) {
  await needStripeCols(country, body);
  const { row, errors } = validateItem(body);
  if (errors.length) throw new RevenueError('invalid', 400, { errors });
  await checkAd(country, row.ad_campaign_id);
  const [item] = await dbFor(country).insert('revenue_items', [{ ...row, created_by: by, updated_by: by }]);
  return { ok: true, item };
}

// PATCH: the sent fields over the saved entry, then the whole entry is validated again
// (so { status: 'cancelled' } alone works, and an end date can't move before the start).
export async function updateItem(country, id, body, by) {
  if (!isUuid(id)) throw new RevenueError('not_found', 404);
  await needStripeCols(country, body);
  const db = dbFor(country);
  const [cur] = await db.select('revenue_items', `select=${ITEM_COLS}&id=eq.${id}&limit=1`)
    .catch((e) => (isMissingStripeCols(e) ? db.select('revenue_items', `select=${BASE_COLS}&id=eq.${id}&limit=1`) : Promise.reject(e)));
  if (!cur) throw new RevenueError('not_found', 404);
  const editable = ['customer', 'product_type', 'package', 'amount_usd', 'billing', 'start_date', 'end_date', 'status', 'ad_campaign_id', 'user_id', 'notes', 'stripe_customer'];
  const merged = { ...cur };
  for (const k of editable) if (body && k in body) merged[k] = body[k];
  const { row, errors } = validateItem(merged);
  if (errors.length) throw new RevenueError('invalid', 400, { errors });
  if (row.ad_campaign_id && row.ad_campaign_id !== cur.ad_campaign_id) await checkAd(country, row.ad_campaign_id);
  const [item] = await db.update('revenue_items', `id=eq.${id}`, { ...row, updated_by: by, updated_at: new Date().toISOString() });
  if (!item) throw new RevenueError('not_found', 404);
  return { ok: true, item };
}

export async function deleteItem(country, id) {
  if (!isUuid(id)) throw new RevenueError('not_found', 404);
  await dbFor(country).remove('revenue_items', `id=eq.${id}`);
  return { ok: true };
}

// Wrapper for the write routes: signed in → may edit Earnings → active country → handler.
// RevenueError → its status; a DB without migration 018 → 409 migration_pending (+ the file name).
export function revenueRoute(handler) {
  return async (req, ctx) => {
    const session = getSession();
    if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    if (!canEditRevenue(session)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const country = activeCountry();
    const body = req.method === 'POST' || req.method === 'PATCH' ? await req.json().catch(() => ({})) : {};
    try {
      const out = await handler({ params: ctx?.params || {}, country, body, by: String(session.email || session.name || 'admin').slice(0, 120) });
      return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
    } catch (e) {
      if (e instanceof RevenueError) {
        const { code, status, message, stack, ...extra } = e;
        return NextResponse.json({ error: code, ...extra }, { status });
      }
      if (isMissingTable(e)) return NextResponse.json({ error: 'migration_pending', migration: MIGRATION_FILE, country }, { status: 409 });
      return NextResponse.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 });
    }
  };
}
