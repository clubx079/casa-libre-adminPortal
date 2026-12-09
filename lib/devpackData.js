// Developer Packages, Stage 1 — the admin's reads and writes (server only). Pure rules are in
// lib/devpackAdmin.js + lib/devpackCore.js; this file talks to the country DB (dbFor), Resend
// (lib/email.js), Relay (WhatsApp templates) and the website's revalidate endpoint.
//
// Every decision / payment: patch the row → re-apply unitAdminStatus to the affected units →
// POST {site}/api/devpack/revalidate (best effort) → email + WhatsApp to the developer.
//
// v2 (owner 2026-12-07, website migration 039): delete a developer account (soft delete, the
// website cancels the Stripe plan first), paused projects, pending downgrades, upgrade invoices
// paid by bank transfer, the "approval needed" email list. Reads work before 039 runs (the new
// columns are left out); the v2 writes answer 'migration_039' until it runs.
import 'server-only';
import { dbFor } from './db';
import { selectAll, selectIn } from './selectAll';
import { BUYER_ORIGIN } from './buyerSite';
import { sendAutomationEmail } from './email';
import { renderTemplate } from './emailTemplateRender';
import { countryFrame } from './automationAdmin';
import { BADGE_APPLE_CID, BADGE_PLAY_CID } from './emailBadges';
import { relay, inboxMode } from './relayInbox';
import { relayTemplates } from './relayAdmin';
import { normalizeConfig, currentSubscription, planByCode, foundingUsed } from './devpackCore';
import {
  DEV_ACTIONS, PROJECT_ACTIONS, WA_LANGUAGE, OPEN_SUB, checkDecision, decisionPatch, unitStatusGroups,
  nextInvoiceNumber, nextBankInvoice, paidEffects, validateConfig, foundingLeft, decisionMessage, invoiceMessage,
  bankInvoiceDetail, upgradeEffects, planChangeMessage, deletePlan, cancelGate, deletePatch, cancelSubPatch,
  validateNotifyEmails, MAX_NOTIFY_EMAILS, CHANGE_ACTIONS, checkChanges, changesPatch, shownAccountEmail,
} from './devpackAdmin';

const DAY = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => UUID.test(String(v || ''));
const inList = (ids) => `in.(${ids.map((x) => `"${String(x).replace(/"/g, '')}"`).join(',')})`;
const enc = encodeURIComponent;
export const MIGRATION_039 = 'migrations/039_developer_accounts_v2.sql';

export class DevpackError extends Error {
  constructor(code, status = 400, extra = {}) { super(code); this.code = code; this.status = status; Object.assign(this, extra); }
}

// ── migration 039 ─────────────────────────────────────────────────────────────────────────────
// PostgREST: an unknown column in select / patch → 42703 ("column x does not exist") or PGRST204.
export const isMissingColumn = (e) => e?.code === '42703' || e?.code === 'PGRST204'
  || /column .* does not exist|Could not find the '.*' column/i.test(String(e?.message || ''));

// Read with the 039 columns, else without them. → { rows, v2 }
async function readCompat(read, v2Cols, baseCols) {
  try {
    return { rows: await read(v2Cols), v2: true };
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    return { rows: await read(baseCols), v2: false };
  }
}

// Has 039 run in this country DB? (developers.deleted_at exists). Only "yes" is remembered.
const v2Known = new WeakSet();
export async function hasV2(db) {
  if (v2Known.has(db)) return true;
  try {
    await db.select('developers', 'select=deleted_at&limit=1');
    v2Known.add(db);
    return true;
  } catch (e) {
    if (isMissingColumn(e)) return false;
    throw e;
  }
}
async function needV2(db) {
  if (!(await hasV2(db))) throw new DevpackError('migration_039', 409, { migration: MIGRATION_039 });
}

// ── site ──────────────────────────────────────────────────────────────────────────────────────
export const siteOrigin = (cc) => String(process.env[`DEVPACK_SITE_URL_${String(cc).toUpperCase()}`] || BUYER_ORIGIN[cc] || BUYER_ORIGIN.py).replace(/\/+$/, '');
const panelUrl = (cc, path = '') => `${siteOrigin(cc)}/cuenta/desarrollador${path}`;
const paymentsUrl = (cc) => `${siteOrigin(cc)}/cuenta/pagos`;
const devSecret = () => String(process.env.DEVPACK_REVALIDATE_SECRET || '').trim();

// Tell the website to drop its listings + devpack caches. Never throws, never blocks long.
export async function revalidateSite(cc) {
  const secret = devSecret();
  const url = `${siteOrigin(cc)}/api/devpack/revalidate`;
  if (!secret) return { ok: false, url, error: 'DEVPACK_REVALIDATE_SECRET not set' };
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'x-devpack-secret': secret, 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store', signal: AbortSignal.timeout(6000) });
    return r.ok ? { ok: true, url, status: r.status } : { ok: false, url, status: r.status, error: `HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, url, error: String(e?.cause?.code || e?.name || e?.message || e).slice(0, 120) };
  }
}

// Ask the website to cancel the developer's open Stripe subscription NOW (no refund) and mark it
// canceled. Website: POST /api/devpack/admin/cancel-subscription { developerId } → { ok, canceled,
// subscriptionId }. Never throws. → { ok, canceled?, subscriptionId?, url, status?, error? }
export async function cancelSubscriptionOnSite(cc, developerId) {
  const secret = devSecret();
  const url = `${siteOrigin(cc)}/api/devpack/admin/cancel-subscription`;
  if (!secret) return { ok: false, url, error: 'DEVPACK_REVALIDATE_SECRET not set' };
  try {
    const r = await fetch(url, {
      method: 'POST', headers: { 'x-devpack-secret': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ developerId }), cache: 'no-store', signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.ok === false) return { ok: false, url, status: r.status, error: String(j?.error || `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, url, status: r.status, canceled: !!j?.canceled, subscriptionId: j?.subscriptionId || null };
  } catch (e) {
    return { ok: false, url, error: String(e?.cause?.code || e?.name || e?.message || e).slice(0, 120) };
  }
}

// ── config ────────────────────────────────────────────────────────────────────────────────────
export async function readConfigRow(db) {
  const [row] = await db.select('dev_package_config', 'select=*&id=eq.default&limit=1');
  return row || null;
}
export async function readConfig(cc) {
  return normalizeConfig(await readConfigRow(dbFor(cc)));
}

// ── notifications ─────────────────────────────────────────────────────────────────────────────
async function ownerOf(db, dev) {
  if (!dev?.user_id) return null;
  const [u] = await db.select('users', `select=id,email,full_name,first_name&id=eq.${dev.user_id}&limit=1`).catch(() => []);
  return u || null;
}
const firstName = (u) => String(u?.first_name || u?.full_name || '').trim().split(/\s+/)[0] || '';
// The developer's real address: the company contact email, else the account's email.
const devAddress = (dev, owner) => String(dev?.contact_email || owner?.email || '').trim();

// Developer emails go to the developer's real address — also on staging (owner 2026-12-07:
// "staging must behave like real life"). MANAGER_SEND_TO (a local override for other admin
// emails) is NOT applied here; DEVPACK_EMAIL_TEST_TO is the opt-in override for local tests.
async function sendEmail(cc, to, tpl) {
  if (!to) return { status: 'no_email' };
  const msg = renderTemplate(tpl, {}, countryFrame(cc, { appleSrc: `cid:${BADGE_APPLE_CID}`, playSrc: `cid:${BADGE_PLAY_CID}` }));
  const redirectTo = String(process.env.DEVPACK_EMAIL_TEST_TO || '').trim();
  const r = await sendAutomationEmail({ country: cc, to, subject: msg.subject, html: msg.html, text: msg.text, fromHola: true, redirectTo })
    .catch((e) => ({ ok: false, error: String(e?.message || e) }));
  return r.ok ? { status: 'sent', to: r.to, redirected: !!r.redirected, intendedFor: to, id: r.id || null } : { status: 'failed', to, error: r.error || 'send_failed' };
}

// Is this template APPROVED in Relay? The live key's list (lib/relayAdmin.js) when configured,
// else the list of the key we send with (test mode locally).
async function templateApproved(name, mode) {
  let list = [];
  try {
    const d = await relayTemplates();
    if (d?.configured) list = d.templates || [];
    else {
      const r = await relay(mode, '/templates?status=all');
      list = (r.ok ? r.data?.data || [] : []).map((t) => ({ name: t.name, language: t.language, status: String(t.status || '').toUpperCase() }));
    }
  } catch { list = []; }
  const hits = list.filter((t) => t.name === name && t.status === 'APPROVED');
  return hits.find((t) => !t.language || t.language === WA_LANGUAGE) || hits[0] || null;
}

async function sendWhatsApp(cc, dev, wa, key) {
  if (!wa) return { status: 'not_applicable' };
  const testTo = String(process.env.DEVPACK_WA_TEST_TO || '').trim();
  const mode = testTo ? 'test' : inboxMode();
  const to = testTo || (dev.sales_whatsapp || [])[0] || '';
  if (!String(to).replace(/\D/g, '')) return { status: 'no_number', template: wa.template };
  const tpl = await templateApproved(wa.template, mode);
  if (!tpl) return { status: 'template_missing', template: wa.template };
  const res = await relay(mode, '/messages/template', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    json: { to, template: wa.template, language: tpl.language || WA_LANGUAGE, variables: { body: wa.body }, metadata: { source: 'devpack', developer: String(dev.id), country: cc } },
  }).catch((e) => ({ ok: false, data: { error: { message: String(e?.message || e) } } }));
  return res.ok
    ? { status: 'sent', template: wa.template, mode, redirected: !!testTo, id: res.data?.id || null }
    : { status: 'failed', template: wa.template, mode, error: String(res.data?.error?.code || res.data?.error?.message || `relay_${res.status}`).slice(0, 200) };
}

// ── units ─────────────────────────────────────────────────────────────────────────────────────
// Re-apply unitAdminStatus to every unit of these projects (sold units stay as they are).
// A paused project's units stay inactive (devpackAdmin.unitStatusGroups).
export async function reapplyUnits(db, projects, developerStatus) {
  const g = unitStatusGroups(projects, developerStatus);
  const out = { active: 0, inactive: 0 };
  for (const status of ['active', 'inactive']) {
    if (!g[status].length) continue;
    const rows = await db.update('properties', `project_id=${inList(g[status])}&unit_availability=neq.sold&select=id`, { admin_status: status, updated_at: new Date().toISOString() });
    out[status] = (rows || []).length;
  }
  return out;
}

// A developer's projects with their paused state (when 039 ran).
async function projectsOf(db, developerId, extra = '') {
  const { rows } = await readCompat(
    (cols) => db.select('projects', `select=${cols}&developer_id=eq.${developerId}${extra}`),
    'id,name,status,paused_at,paused_reason,created_at', 'id,name,status,created_at',
  );
  return rows;
}

// ── decisions ─────────────────────────────────────────────────────────────────────────────────
// kind 'developer' | 'project'; action approve | changes | reject | suspend (| unsuspend for developers)
export async function decide(cc, { kind, id, action, note, by }) {
  if (!['developer', 'project'].includes(kind)) throw new DevpackError('bad_kind');
  if (!isUuid(id)) throw new DevpackError('bad_id');
  if (!(kind === 'project' ? PROJECT_ACTIONS : DEV_ACTIONS)[action]) throw new DevpackError('unknown_action');
  const db = dbFor(cc);
  const now = Date.now();
  let dev; let project = null;
  if (kind === 'project') {
    [project] = await db.select('projects', `select=*&id=eq.${id}&limit=1`);
    if (!project) throw new DevpackError('not_found', 404);
    [dev] = await db.select('developers', `select=*&id=eq.${project.developer_id}&limit=1`);
  } else {
    [dev] = await db.select('developers', `select=*&id=eq.${id}&limit=1`);
  }
  if (!dev) throw new DevpackError('not_found', 404);
  if (dev.status === 'deleted') throw new DevpackError('developer_deleted', 409, { current: 'deleted' });
  const row = kind === 'project' ? project : dev;
  const ok = checkDecision(kind, row.status, action);
  if (!ok.ok) throw new DevpackError(ok.error, 409, { current: row.status });

  const patch = decisionPatch(kind, row, action, { note, by, now });
  const table = kind === 'project' ? 'projects' : 'developers';
  // only if nobody changed it meanwhile
  const [saved] = await db.update(table, `id=eq.${id}&status=eq.${enc(row.status)}`, patch);
  if (!saved) throw new DevpackError('changed_meanwhile', 409);

  const devAfter = kind === 'developer' ? saved : dev;
  const affected = kind === 'project'
    ? [{ id: saved.id, status: saved.status, paused_at: saved.paused_at || null }]
    : await projectsOf(db, dev.id);
  const units = await reapplyUnits(db, affected, devAfter.status).catch((e) => ({ error: String(e?.message || e).slice(0, 200) }));
  const revalidate = await revalidateSite(cc);

  const owner = await ownerOf(db, dev);
  const to = devAddress(dev, owner);
  const projectUrl = saved.id && kind === 'project' ? `${siteOrigin(cc)}/proyecto/${saved.id}` : null;
  const msg = decisionMessage(kind, action, {
    name: firstName(owner), brand: dev.brand, project: project?.name, note: patch.review_note, from: row.status,
    panelUrl: kind === 'project' ? panelUrl(cc, `/proyectos/${saved.id}`) : panelUrl(cc), planUrl: panelUrl(cc, '/plan'), projectUrl,
  });
  const [email, whatsapp] = await Promise.all([
    sendEmail(cc, to, msg.tpl),
    sendWhatsApp(cc, dev, msg.whatsapp, `devpack:${kind}:${id}:${action}:${patch.reviewed_at}`),
  ]);
  return { ok: true, kind, row: saved, units, revalidate, email, whatsapp };
}

// ── an approved developer's edited company details (migration 040, owner 2026-12-07) ─────────
// approve_changes: the waiting changes are applied to the row; decline_changes: dropped, the note
// kept for the developer. The status never changes, so projects and units are untouched; the
// website is refreshed (brand / about show on the public pages) and the developer is emailed.
export async function decideChanges(cc, { id, action, note, by, now = Date.now() }) {
  if (!isUuid(id)) throw new DevpackError('bad_id');
  if (!CHANGE_ACTIONS.includes(action)) throw new DevpackError('unknown_action');
  const db = dbFor(cc);
  const [dev] = await db.select('developers', `select=*&id=eq.${id}&limit=1`);
  const ok = checkChanges(dev);
  if (!ok.ok) throw new DevpackError(ok.error, ok.error === 'not_found' ? 404 : 409, dev ? { current: dev.status } : {});
  const patch = changesPatch(dev, action, { note, by, now });
  // only if the developer didn't send other changes meanwhile
  const [saved] = await db.update('developers', `id=eq.${id}&changes_submitted_at=eq.${enc(dev.changes_submitted_at)}`, patch);
  if (!saved) throw new DevpackError('changed_meanwhile', 409);
  const revalidate = action === 'approve_changes' ? await revalidateSite(cc) : null;
  const owner = await ownerOf(db, saved);
  const msg = decisionMessage('developer', action, { name: firstName(owner), brand: saved.brand, note: action === 'decline_changes' ? patch.changes_note : note, panelUrl: panelUrl(cc) });
  const email = await sendEmail(cc, devAddress(saved, owner), msg.tpl);
  return { ok: true, kind: 'developer', row: saved, revalidate, email, whatsapp: { status: 'none' } };
}

// ── delete a developer account (owner 2026-12-07) ─────────────────────────────────────────────
// 1. an open plan is cancelled on the website first (Stripe, at once, no refund); if that fails
//    for a card plan nothing else changes. 2. open subscription rows → canceled; open bank
//    invoices → void (paid ones stay: payment history is kept). 3. developers.status 'deleted'
//    (+ deleted_at, deleted_by). 4. every project paused ('account_deleted'), every unit inactive.
// 5. website refreshed. 6. the developer is emailed at their real address.
export async function deleteDeveloper(cc, { id, note, by, now = Date.now() }) {
  if (!isUuid(id)) throw new DevpackError('bad_id');
  const db = dbFor(cc);
  const [dev] = await db.select('developers', `select=*&id=eq.${id}&limit=1`);
  const subs = dev ? await db.select('dev_subscriptions', `select=id,status,payment_method,stripe_subscription_id,plan_code,created_at&developer_id=eq.${id}`) : [];
  const plan = deletePlan(dev, subs);
  if (!plan.ok) throw new DevpackError(plan.error, plan.error === 'not_found' ? 404 : 409, plan.error === 'already_deleted' ? { current: 'deleted' } : {});
  await needV2(db);

  const site = plan.needsSite ? await cancelSubscriptionOnSite(cc, id) : null;
  const gate = cancelGate(plan, site);
  if (!gate.proceed) throw new DevpackError('cancel_failed', 502, { detail: gate.detail, site });

  const t = new Date(now).toISOString();
  const canceled = plan.open.length
    ? await db.update('dev_subscriptions', `developer_id=eq.${id}&status=in.(${OPEN_SUB.join(',')})`, cancelSubPatch(now))
    : [];
  const voided = await db.update('dev_invoices', `developer_id=eq.${id}&kind=eq.bank&status=eq.open`, { status: 'void' }).catch(() => []);
  const [saved] = await db.update('developers', `id=eq.${id}&status=neq.deleted`, deletePatch({ note, by, now }));
  if (!saved) throw new DevpackError('changed_meanwhile', 409, { current: 'deleted' });

  const projects = await projectsOf(db, id);
  await db.update('projects', `developer_id=eq.${id}&paused_at=is.null`, { paused_at: t, paused_reason: 'account_deleted', updated_at: t }).catch(() => []);
  const units = await reapplyUnits(db, projects.map((p) => ({ ...p, paused_at: p.paused_at || t })), 'deleted')
    .catch((e) => ({ error: String(e?.message || e).slice(0, 200) }));
  const revalidate = await revalidateSite(cc);

  const owner = await ownerOf(db, dev);
  const msg = decisionMessage('developer', 'delete', { name: firstName(owner), brand: dev.brand, note: saved.review_note, planCanceled: plan.needsSite });
  const email = await sendEmail(cc, devAddress(dev, owner), msg.tpl);
  const whatsapp = await sendWhatsApp(cc, dev, msg.whatsapp, `devpack:developer:${id}:delete:${t}`);
  return {
    ok: true, kind: 'developer', row: saved,
    cancel: { via: gate.via, site, subscriptions: (canceled || []).length },
    invoicesVoided: (voided || []).length, projects: projects.length, units, revalidate, email, whatsapp,
  };
}

// ── lists ─────────────────────────────────────────────────────────────────────────────────────
const DEV_COLS = 'id,user_id,slug,brand,legal_name,tax_id,logo_url,about,website,founded_year,contact_email,sales_whatsapp,status,review_note,reviewed_by,reviewed_at,founding,founding_until,created_at,updated_at';
const PRJ_COLS = 'id,developer_id,slug,name,city,city_slug,zone,address,latitude,longitude,stage,delivery_date,price_from,price_to,currency,description,amenities,photos,renders,brochure_url,video_url,status,review_note,reviewed_by,reviewed_at,submitted_at,published_at,views,brochure_downloads,created_at,updated_at';
const SUB_COLS = 'id,developer_id,plan_code,term_months,coupon_code,payment_method,status,zone,zone_city,quote,current_period_start,current_period_end,commitment_end,cancel_at_period_end,canceled_at,past_due_since,extras_off_at,stripe_subscription_id,created_at,updated_at';
const INV_COLS = 'id,developer_id,subscription_id,number,kind,amount_usd,status,period_start,period_end,due_at,paid_at,hosted_url,pdf_url,note,created_by,created_at';
// + migration 039
const DEV_V2 = `${DEV_COLS},deleted_at,deleted_by,logo_check`;
const DEV_V3 = `${DEV_V2},pending_changes,changes_submitted_at,changes_note`;
const DEV_V4 = `${DEV_V3},outreach_contacts`;   // 044: the developer's own contacts found by the team
const PRJ_V2 = `${PRJ_COLS},paused_at,paused_reason,photo_check`;
const SUB_V2 = `${SUB_COLS},pending_plan_code,pending_change_at,previous_plan_code,plan_changed_at`;
const INV_V2 = `${INV_COLS},reason,plan_code,term_months,coupon_code,discount_usd,card,stripe_payment_intent_id,refunded_usd`;

function subView(sub, cfg) {
  if (!sub) return null;
  const plan = planByCode(cfg, sub.plan_code);
  return {
    ...sub, planName: plan?.name || sub.plan_code, planPriceUsd: plan?.priceUsd ?? null, quoteToday: sub.quote?.today ?? null, quoteTotal: sub.quote?.total ?? null, commitMonths: sub.quote?.commitMonths ?? null,
    pendingPlanName: sub.pending_plan_code ? planByCode(cfg, sub.pending_plan_code)?.name || sub.pending_plan_code : null,
    previousPlanName: sub.previous_plan_code ? planByCode(cfg, sub.previous_plan_code)?.name || sub.previous_plan_code : null,
  };
}

// developers: with the 044 column (outreach contacts), else the 040 ones (pending changes), else the 039 ones, else the base ones.
async function readDevelopers(db) {
  const read = (c) => selectAll(db, 'developers', `select=${c}&order=created_at.desc,id.asc`);
  for (const [cols, v2] of [[DEV_V4, true], [DEV_V3, true], [DEV_V2, true]]) {
    try { return { rows: await read(cols), v2 }; } catch (e) { if (!isMissingColumn(e)) throw e; }
  }
  return { rows: await read(DEV_COLS), v2: false };
}

async function baseData(db) {
  const [cfgRow, devs, projects, subs] = await Promise.all([
    readConfigRow(db),
    readDevelopers(db),
    readCompat((c) => selectAll(db, 'projects', `select=${c}&order=created_at.desc,id.asc`), PRJ_V2, PRJ_COLS),
    readCompat((c) => selectAll(db, 'dev_subscriptions', `select=${c}&order=created_at.desc,id.asc`), SUB_V2, SUB_COLS),
  ]);
  const cfg = normalizeConfig(cfgRow);
  const userIds = [...new Set(devs.rows.map((d) => d.user_id).filter(Boolean))];
  const users = userIds.length ? await selectIn(db.select, 'users', 'id,email,full_name,phone', 'id', userIds) : [];
  const projIds = projects.rows.map((p) => p.id);
  const units = projIds.length ? await selectIn(db.select, 'properties', 'id,project_id,unit_availability,admin_status', 'project_id', projIds) : [];
  return { cfg, devs: devs.rows, projects: projects.rows, subs: subs.rows, users, units, v2: devs.v2 && projects.v2 && subs.v2 };
}

function unitCounts(units) {
  const m = new Map();
  for (const u of units) {
    const c = m.get(u.project_id) || { total: 0, available: 0, reserved: 0, sold: 0, active: 0 };
    c.total += 1;
    if (u.unit_availability && c[u.unit_availability] != null) c[u.unit_availability] += 1;
    if (u.admin_status === 'active') c.active += 1;
    m.set(u.project_id, c);
  }
  return m;
}

// Approvals page: developers (all, the page shows pending + needs_changes first) and projects.
// Deleted developers (and their projects) come along flagged; the page hides them by default.
export async function loadApprovals(cc) {
  const db = dbFor(cc);
  const { cfg, devs, projects, subs, users, units, v2 } = await baseData(db);
  const userById = new Map(users.map((u) => [u.id, u]));
  const subsByDev = groupBy(subs, 'developer_id');
  const counts = unitCounts(units);
  const devView = (d) => {
    const u = userById.get(d.user_id);
    return { ...d, userEmail: shownAccountEmail(u?.email), userName: u?.full_name || null, userPhone: u?.phone || null, subscription: subView(currentSubscription(subsByDev.get(d.id) || []), cfg) };
  };
  const developers = devs.map(devView);
  const devById = new Map(developers.map((d) => [d.id, d]));
  const live = (p) => devById.get(p.developer_id)?.status !== 'deleted';
  return {
    country: cc,
    mode: cfg.mode,
    v2,
    developers: developers.map((d) => ({ ...d, projectCount: projects.filter((p) => p.developer_id === d.id).length })),
    projects: projects.map((p) => {
      const d = devById.get(p.developer_id);
      return { ...p, units: counts.get(p.id) || { total: 0, available: 0, reserved: 0, sold: 0, active: 0 }, developer: d ? { id: d.id, brand: d.brand, status: d.status, logo_url: d.logo_url, sales_whatsapp: d.sales_whatsapp, subscription: d.subscription } : null };
    }),
    pending: { developers: developers.filter((d) => d.status === 'pending').length, projects: projects.filter((p) => p.status === 'pending_review' && live(p)).length },
  };
}

function groupBy(rows, key) {
  const m = new Map();
  for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
}

// Developer accounts page.
export async function loadAccounts(cc, now = Date.now()) {
  const db = dbFor(cc);
  const [{ cfg, devs, projects, subs, users, units, v2 }, invoices, enquiries] = await Promise.all([
    baseData(db),
    readCompat((c) => selectAll(db, 'dev_invoices', `select=${c}&order=created_at.desc,id.asc`), INV_V2, INV_COLS).then((r) => r.rows),
    selectAll(db, 'dev_enquiries', 'select=id,project_id,developer_id,created_at&order=id.asc'),
  ]);
  const since = now - 30 * DAY;
  const userById = new Map(users.map((u) => [u.id, u]));
  const counts = unitCounts(units);
  const enqByProject = new Map();
  for (const e of enquiries) {
    const c = enqByProject.get(e.project_id) || { total: 0, last30: 0 };
    c.total += 1;
    if (Date.parse(e.created_at) >= since) c.last30 += 1;
    enqByProject.set(e.project_id, c);
  }
  const subsByDev = groupBy(subs, 'developer_id');
  const invByDev = groupBy(invoices, 'developer_id');
  const prjByDev = groupBy(projects, 'developer_id');
  const list = devs.map((d) => {
    const u = userById.get(d.user_id);
    const sub = currentSubscription(subsByDev.get(d.id) || []);
    const myInv = (invByDev.get(d.id) || []).map((i) => ({ ...i, planName: i.plan_code ? planByCode(cfg, i.plan_code)?.name || i.plan_code : null }));
    const prjs = (prjByDev.get(d.id) || []).map((p) => ({
      id: p.id, name: p.name, city: p.city, zone: p.zone, stage: p.stage, status: p.status, slug: p.slug, city_slug: p.city_slug,
      paused_at: p.paused_at || null, paused_reason: p.paused_reason || null,
      units: counts.get(p.id) || { total: 0, available: 0, reserved: 0, sold: 0, active: 0 },
      enquiries: enqByProject.get(p.id) || { total: 0, last30: 0 },
    }));
    const next = sub ? nextBankInvoice(sub, myInv) : { ok: false, error: 'no_subscription' };
    return {
      ...d, userEmail: shownAccountEmail(u?.email), userName: u?.full_name || null,
      subscription: subView(sub, cfg), subscriptions: (subsByDev.get(d.id) || []).map((s) => subView(s, cfg)),
      invoices: myInv, projects: prjs,
      enquiries: prjs.reduce((s, p) => ({ total: s.total + p.enquiries.total, last30: s.last30 + p.enquiries.last30 }), { total: 0, last30: 0 }),
      nextInvoice: next.ok ? { amount: next.amount, month: next.month } : { error: next.error },
    };
  });
  return { country: cc, mode: cfg.mode, v2, plans: cfg.plans, founding: cfg.founding, developers: list };
}

// ── bank invoices ─────────────────────────────────────────────────────────────────────────────
export async function createBankInvoice(cc, { developerId, note, by, now = Date.now() }) {
  if (!isUuid(developerId)) throw new DevpackError('bad_id');
  const db = dbFor(cc);
  const [dev] = await db.select('developers', `select=*&id=eq.${developerId}&limit=1`);
  if (!dev) throw new DevpackError('not_found', 404);
  if (dev.status === 'deleted') throw new DevpackError('developer_deleted', 409, { current: 'deleted' });
  const [subs, invoices, cfg, v2] = await Promise.all([
    db.select('dev_subscriptions', `select=*&developer_id=eq.${developerId}`),
    readCompat((c) => db.select('dev_invoices', `select=${c}&developer_id=eq.${developerId}`), 'id,subscription_id,kind,status,number,reason', 'id,subscription_id,kind,status,number').then((r) => r.rows),
    readConfig(cc),
    hasV2(db),
  ]);
  const sub = currentSubscription(subs);
  if (sub && sub.payment_method !== 'bank') throw new DevpackError('not_bank', 409);
  const next = nextBankInvoice(sub, invoices);
  if (!next.ok) throw new DevpackError(next.error, 409);
  const year = new Date(now).getUTCFullYear();
  const numbers = await db.select('dev_invoices', `select=number&number=like.${enc(`CL-DEV-${year}-%`)}`);
  const dueAt = new Date(now + 7 * DAY).toISOString();
  const plan = planByCode(cfg, sub.plan_code);
  const row = {
    developer_id: dev.id, subscription_id: sub.id, number: nextInvoiceNumber(numbers.map((n) => n.number), now), kind: 'bank',
    amount_usd: next.amount, status: 'open', due_at: dueAt, note: String(note || '').trim().slice(0, 1000) || null, created_by: by || null,
    ...(v2 ? bankInvoiceDetail(sub, next.month, next.amount, plan?.priceUsd) : {}),
  };
  const [invoice] = await db.insert('dev_invoices', [row]);
  const owner = await ownerOf(db, dev);
  const tpl = invoiceMessage({
    name: firstName(owner), brand: dev.brand, number: invoice.number, amount: invoice.amount_usd, dueAt,
    planName: plan?.name, bankDetails: process.env.DEVPACK_BANK_DETAILS, note: row.note,
    panelUrl: paymentsUrl(cc),
  });
  const email = await sendEmail(cc, devAddress(dev, owner), tpl);
  return { ok: true, invoice, month: next.month, email };
}

export async function markInvoicePaid(cc, { invoiceId, by, now = Date.now() }) {
  if (!isUuid(invoiceId)) throw new DevpackError('bad_id');
  const db = dbFor(cc);
  const [inv] = await db.select('dev_invoices', `select=*&id=eq.${invoiceId}&limit=1`);
  if (!inv) throw new DevpackError('not_found', 404);
  if (inv.kind !== 'bank') throw new DevpackError('not_bank', 409);
  if (inv.status !== 'open') throw new DevpackError('not_open', 409, { current: inv.status });
  const [sub] = inv.subscription_id ? await db.select('dev_subscriptions', `select=*&id=eq.${inv.subscription_id}&limit=1`) : [];
  if (!sub) throw new DevpackError('no_subscription', 409);
  const cfg = await readConfig(cc);
  if (inv.reason === 'upgrade' && inv.plan_code) return applyUpgrade(cc, db, { inv, sub, cfg, by, now });

  const fx = paidEffects(sub, inv, cfg.founding, { now });
  const [invoice] = await db.update('dev_invoices', `id=eq.${inv.id}&status=eq.open`, fx.invoicePatch);
  if (!invoice) throw new DevpackError('changed_meanwhile', 409);
  const [subscription] = await db.update('dev_subscriptions', `id=eq.${sub.id}`, fx.subPatch);
  let developer = null;
  if (fx.developerPatch) {
    [developer] = await db.update('developers', `id=eq.${sub.developer_id}`, fx.developerPatch);
    // FUNDADOR used: recorded by tax ID (migration 039) so a deleted + re-made account can't use it again
    await db.insert('dev_coupon_redemptions', [{ code: String(cfg.founding?.code || sub.coupon_code || '').toUpperCase(), tax_id: developer?.tax_id || null, developer_id: sub.developer_id, subscription_id: sub.id }]).catch(() => null);
  }
  const revalidate = await revalidateSite(cc);
  return { ok: true, invoice, subscription, developer, period: fx.period, first: fx.first, revalidate, by };
}

// An upgrade paid by bank transfer: the new plan starts now, paused projects come back up to the
// new limit, the developer is emailed (devpackAdmin.upgradeEffects).
async function applyUpgrade(cc, db, { inv, sub, cfg, by, now }) {
  const projects = await projectsOf(db, sub.developer_id);
  const fx = upgradeEffects(sub, inv, cfg, projects, { now });
  if (!fx.ok) throw new DevpackError(fx.error, 409, { plan: inv.plan_code });
  const [invoice] = await db.update('dev_invoices', `id=eq.${inv.id}&status=eq.open`, fx.invoicePatch);
  if (!invoice) throw new DevpackError('changed_meanwhile', 409);
  const [subscription] = await db.update('dev_subscriptions', `id=eq.${sub.id}`, fx.subPatch);
  const t = new Date(now).toISOString();
  const back = fx.unpause.length
    ? await db.update('projects', `id=${inList(fx.unpause)}&paused_at=not.is.null`, { paused_at: null, paused_reason: null, updated_at: t })
    : [];
  const [dev] = await db.select('developers', `select=*&id=eq.${sub.developer_id}&limit=1`);
  const units = back.length
    ? await reapplyUnits(db, back.map((p) => ({ id: p.id, status: p.status, paused_at: null })), dev?.status).catch((e) => ({ error: String(e?.message || e).slice(0, 200) }))
    : null;
  const revalidate = await revalidateSite(cc);
  const owner = dev ? await ownerOf(db, dev) : null;
  const tpl = planChangeMessage({
    name: firstName(owner), brand: dev?.brand, planName: fx.plan.name, previousPlanName: fx.previous?.name,
    number: invoice.number, amount: invoice.amount_usd, unpaused: back.map((p) => p.name), stillPaused: fx.stillPaused,
    panelUrl: panelUrl(cc, '/plan'),
  });
  const email = dev ? await sendEmail(cc, devAddress(dev, owner), tpl) : { status: 'no_email' };
  return {
    ok: true, invoice, subscription, upgrade: { from: fx.previous?.code || sub.plan_code, to: fx.plan.code, toName: fx.plan.name },
    unpaused: back.map((p) => ({ id: p.id, name: p.name })), stillPaused: fx.stillPaused, units, revalidate, email, by,
  };
}

export async function voidInvoice(cc, { invoiceId }) {
  if (!isUuid(invoiceId)) throw new DevpackError('bad_id');
  const db = dbFor(cc);
  const [inv] = await db.select('dev_invoices', `select=id,status,kind&id=eq.${invoiceId}&limit=1`);
  if (!inv) throw new DevpackError('not_found', 404);
  if (inv.kind !== 'bank') throw new DevpackError('not_bank', 409);
  if (inv.status !== 'open') throw new DevpackError('not_open', 409, { current: inv.status });
  const [invoice] = await db.update('dev_invoices', `id=eq.${inv.id}&status=eq.open`, { status: 'void' });
  if (!invoice) throw new DevpackError('changed_meanwhile', 409);
  return { ok: true, invoice };
}

// Sponsored zone of a subscription (Destacado: the zone its projects are "Patrocinado" in).
export async function setSubscriptionZone(cc, { subscriptionId, zone, zoneCity }) {
  if (!isUuid(subscriptionId)) throw new DevpackError('bad_id');
  const db = dbFor(cc);
  const z = String(zone ?? '').trim().slice(0, 120) || null;
  const c = String(zoneCity ?? '').trim().slice(0, 120) || null;
  const [subscription] = await db.update('dev_subscriptions', `id=eq.${subscriptionId}`, { zone: z, zone_city: c, updated_at: new Date().toISOString() });
  if (!subscription) throw new DevpackError('not_found', 404);
  const revalidate = await revalidateSite(cc);
  return { ok: true, subscription, revalidate };
}

// ── plans & coupons ───────────────────────────────────────────────────────────────────────────
export async function saveConfig(cc, input, by) {
  const db = dbFor(cc);
  const current = await readConfigRow(db);
  const v = validateConfig(input, current || {});
  if (!v.ok) throw new DevpackError('invalid', 400, { errors: v.errors });
  const row = { id: 'default', ...v.row, updated_by: by || null, updated_at: new Date().toISOString() };
  const [saved] = await db.insert('dev_package_config', [row], { upsert: true, onConflict: 'id' });
  const revalidate = await revalidateSite(cc);
  return { ok: true, config: normalizeConfig(saved), row: saved, revalidate };
}

// ── "approval needed" email list (dev_package_config.notify_emails, migration 039) ───────────
// The website's lib/devpack/notify.js sends "approval needed" notices ONLY to this list; an empty
// list → the website's DEVPACK_TEAM_EMAIL (default hola@casa-libre.com.py).
export const teamDefaultEmail = () => String(process.env.DEVPACK_TEAM_EMAIL || 'hola@casa-libre.com.py').trim();

export async function readNotifyEmails(cc) {
  const db = dbFor(cc);
  const base = { country: cc, fallback: teamDefaultEmail(), max: MAX_NOTIFY_EMAILS, migration: MIGRATION_039 };
  try {
    const [row] = await db.select('dev_package_config', 'select=id,notify_emails,updated_by,updated_at&id=eq.default&limit=1');
    return { ...base, ready: true, exists: !!row, emails: row?.notify_emails || [], updatedBy: row?.updated_by || null, updatedAt: row?.updated_at || null };
  } catch (e) {
    if (isMissingColumn(e)) return { ...base, ready: false, exists: false, emails: [] };
    throw e;
  }
}

export async function saveNotifyEmails(cc, input, by) {
  const v = validateNotifyEmails(input);
  if (!v.ok) throw new DevpackError(v.error, 400, { invalid: v.invalid, max: MAX_NOTIFY_EMAILS });
  const cur = await readNotifyEmails(cc);
  if (!cur.ready) throw new DevpackError('migration_039', 409, { migration: MIGRATION_039 });
  const db = dbFor(cc);
  const t = new Date().toISOString();
  let saved;
  if (cur.exists) {
    [saved] = await db.update('dev_package_config', 'id=eq.default', { notify_emails: v.emails, updated_by: by || null, updated_at: t });
  } else {
    // no settings row yet: create it with the default plans (same as a first save of the plans page)
    const base = validateConfig({}, {});
    [saved] = await db.insert('dev_package_config', [{ id: 'default', ...base.row, notify_emails: v.emails, updated_by: by || null, updated_at: t }]);
  }
  return { ...cur, ok: true, exists: true, emails: saved?.notify_emails || v.emails, updatedBy: by || null, updatedAt: t };
}

// FUNDADOR spots per country (each country DB's own config + subscriptions).
export async function foundingSpots(codes, now = Date.now()) {
  return Promise.all(codes.map(async (cc) => {
    try {
      const db = dbFor(cc);
      const [row, subs] = await Promise.all([
        readConfigRow(db),
        selectAll(db, 'dev_subscriptions', 'select=id,developer_id,coupon_code,status,current_period_start,created_at&coupon_code=not.is.null&order=id.asc'),
      ]);
      const cfg = normalizeConfig(row);
      const used = foundingUsed(subs, cfg.founding.code, new Date(now));   // a Date: core ms() reads numbers as NaN
      return { country: cc, code: cfg.founding.code, perCountry: cfg.founding.perCountry, used, left: foundingLeft(cfg.founding.perCountry, used), active: cfg.founding.active, mode: cfg.mode };
    } catch (e) {
      return { country: cc, error: String(e?.message || e).slice(0, 160) };
    }
  }));
}

// Sidebar badge: what waits for the TEAM — developers 'pending' + projects 'pending_review'
// (needs_changes waits for the developer). Projects of a deleted developer don't wait.
export async function pendingCount(cc) {
  const db = dbFor(cc);
  const deleted = await db.select('developers', 'select=id&status=eq.deleted&limit=1000').catch(() => []);
  const notDeleted = deleted.length ? `&developer_id=not.${inList(deleted.map((d) => d.id))}` : '';
  const [a, b] = await Promise.all([
    db.selectWithCount('developers', 'select=id&status=eq.pending&limit=1'),
    db.selectWithCount('projects', `select=id&status=eq.pending_review${notDeleted}&limit=1`),
  ]);
  return a.count + b.count;
}
