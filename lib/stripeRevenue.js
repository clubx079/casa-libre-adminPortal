// Earnings ↔ Stripe: every successful payment of a Stripe-linked plan (revenue_items with
// stripe_customer, migration 019) becomes its own paid revenue row, automatically.
//   STRIPE_REVENUE_KEY  a Stripe RESTRICTED key, READ-only (Charges + Customers: Read) of the
//                       account that receives the partners' payments. Missing → STRIPE_SECRET_KEY
//                       (the same Airosofts Stripe account as the websites, all countries; owner
//                       2026-12-06). Neither → nothing happens.
// Runs when the Earnings page loads (at most every 10 min per country) and on "Sync with Stripe".
// Only reads Stripe; writes only revenue_items rows of the active country.
// A charge that pays a developer-plan invoice (dev_invoices: Stripe invoice / payment intent) is
// skipped: Earnings already lists it as a Developer package row (no double counting).
import 'server-only';
import { chargeToItem, devpackRefs, isDevpackCharge } from './earnings';

const API = 'https://api.stripe.com/v1';
export const stripeKey = (env = process.env) => env.STRIPE_REVENUE_KEY || env.STRIPE_SECRET_KEY || '';
export const stripeConfigured = (env = process.env) => !!stripeKey(env);

async function stripeGet(path, { key, fetchImpl }) {
  const res = await fetchImpl(`${API}${path}`, { headers: { Authorization: `Bearer ${key}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`stripe_${res.status}:${j?.error?.message || ''}`.slice(0, 200));
  return j;
}

// cus_… → [it]; an email → that email's Stripe customers.
async function customerIds(ref, opts) {
  if (/^cus_/.test(ref)) return [ref];
  const j = await stripeGet(`/customers?email=${encodeURIComponent(ref)}&limit=20`, opts);
  return (j.data || []).map((c) => c.id);
}

// All charges of a customer since `sinceDay` (paged, newest first).
async function chargesOf(customer, sinceDay, opts) {
  const since = Math.floor(Date.parse(`${sinceDay}T00:00:00Z`) / 1000) - 3 * 86400;
  const out = [];
  let after = null;
  for (let page = 0; page < 20; page++) {
    const j = await stripeGet(`/charges?customer=${encodeURIComponent(customer)}&limit=100&created[gte]=${since}${after ? `&starting_after=${after}` : ''}`, opts);
    out.push(...(j.data || []));
    if (!j.has_more || !j.data?.length) break;
    after = j.data[j.data.length - 1].id;
  }
  return out;
}

// The Stripe ids of this country's developer-plan invoices (empty when not set up / unreadable).
async function devRefsOf(db) {
  for (const cols of ['stripe_invoice_id,stripe_payment_intent_id', 'stripe_invoice_id']) {
    try { return devpackRefs(await db.select('dev_invoices', `select=${cols}&limit=20000`)); } catch { /* next */ }
  }
  return new Set();
}

// db = { select, insert } of ONE country DB. → { configured, plans, added, skippedDevpack, errors }
export async function syncStripePayments(db, { key = stripeKey(), fetchImpl = globalThis.fetch } = {}) {
  if (!key) return { configured: false, plans: 0, added: 0 };
  const opts = { key, fetchImpl };
  const plans = await db.select('revenue_items', 'select=id,customer,product_type,package,ad_campaign_id,user_id,start_date,status,stripe_customer&stripe_customer=not.is.null&status=neq.cancelled&limit=500');
  const summary = { configured: true, plans: plans.length, added: 0, errors: [] };
  if (!plans.length) return summary;
  const known = new Set((await db.select('revenue_items', 'select=stripe_ref&stripe_ref=not.is.null&limit=20000')).map((r) => r.stripe_ref));
  const devRefs = await devRefsOf(db);
  summary.skippedDevpack = 0;
  for (const plan of plans) {
    try {
      for (const cus of await customerIds(plan.stripe_customer, opts)) {
        for (const ch of await chargesOf(cus, String(plan.start_date).slice(0, 10), opts)) {
          if (known.has(ch.id)) continue;
          if (isDevpackCharge(ch, devRefs)) { summary.skippedDevpack++; continue; }
          const row = chargeToItem(ch, plan);
          if (!row) continue;
          try { await db.insert('revenue_items', [row]); known.add(ch.id); summary.added++; } catch (e) {
            if (!/duplicate|23505|unique/i.test(String(e?.message))) throw e;   // added meanwhile
            known.add(ch.id);
          }
        }
      }
    } catch (e) { summary.errors.push(`${plan.customer}: ${String(e?.message || e).slice(0, 160)}`); }
  }
  return summary;
}

// For the form: the account's recent paying customers (newest first), to link a plan in one click.
export async function recentStripeCustomers({ key = stripeKey(), fetchImpl = globalThis.fetch } = {}) {
  if (!key) return { configured: false, customers: [] };
  const j = await stripeGet('/charges?limit=100', { key, fetchImpl });
  const seen = new Map();
  for (const ch of j.data || []) {
    if (ch.status !== 'succeeded') continue;
    const id = ch.customer || null;
    const email = ch.billing_details?.email || ch.receipt_email || null;
    const k = id || email;
    if (!k || seen.has(k)) continue;
    seen.set(k, { ref: id || email, name: ch.billing_details?.name || null, email, last_amount: (Number(ch.amount) || 0) / 100, currency: String(ch.currency || '').toUpperCase(), last_date: new Date(ch.created * 1000).toISOString().slice(0, 10), description: ch.description || null });
  }
  return { configured: true, customers: [...seen.values()].slice(0, 40) };
}
