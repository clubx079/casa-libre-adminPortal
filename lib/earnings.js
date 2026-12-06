// Earnings — every paid product of the ACTIVE COUNTRY in one ledger (admin /earnings).
// Two sources, normalised to one row shape:
//   auto   — the country's `payments` table (our own record, no Stripe calls):
//              highlight verified → Featured listing / Verified      (US$5)
//              highlight home     → Featured listing / Home page     (US$20)
//              renewal            → Featured listing / Renewal
//              listing            → Paid listing / Extra listing     (past the free monthly ones, US$5.80)
//              listing_extend     → Paid listing / Listing extension (+30 days, US$5)
//            listing_free / listing_free_returned / listing_credit are US$0 ledger rows: never shown.
//            + developer plans: each country's dev_invoices (+ dev_subscriptions, developers) →
//              Developer package rows (origin 'devpack'), card (Stripe) and bank transfer, every
//              status, with brand, plan, term, coupon, discount, period, reason and Stripe link.
//   manual — `revenue_items` (admin migration 018): partner ads, bulk portfolios, Pro
//            subscriptions, other developer deals, anything else, entered on the page.
// Row: { source, id, customer, email?, product_type, package, amount_usd, billing, start, end,
//        status, stored_status?, listing?, card?, failure?, ad_campaign_id?, ad?, notes?, link? }
//
// Counting rules (REVENUE_RULES, shown on the page): only 'paid' is revenue. One-time → its
// amount in its start month. Monthly → its amount on every monthly billing date from the start
// (same day each month) that is on/before today and before the end/renewal date; a monthly
// entry still pending/overdue has its latest billing date outstanding instead (earlier ones paid).
// Outstanding = pending + overdue amounts. Cancelled entries never count.
// Pure — test/earnings.test.js.
import { canOpenPath } from './adminPages';

export const PRODUCT_TYPES = ['Featured listing', 'Paid listing', 'Bulk portfolio', 'Partner ad', 'Developer package', 'Pro subscription', 'Other'];
export const BILLINGS = ['monthly', 'one_time'];
export const BILLING_LABEL = { monthly: 'Monthly', one_time: 'One-time' };
export const ITEM_STATUSES = ['paid', 'pending', 'overdue', 'cancelled'];          // what an admin can store
export const STATUSES = ['paid', 'pending', 'overdue', 'failed', 'abandoned', 'cancelled', 'refunded'];   // what the ledger shows
export const STATUS_LABEL = { paid: 'Paid', pending: 'Pending', overdue: 'Overdue', failed: 'Failed', abandoned: 'Abandoned', cancelled: 'Cancelled', refunded: 'Refunded' };
export const MIGRATION_FILE = 'migrations/018_revenue_items.sql';
export const REVENUE_RULES = [
  'Only entries with status Paid count as revenue.',
  'One-time: its amount counts once, in the month of its start date.',
  'Monthly: its amount counts on every monthly billing date (same day each month) from the start date up to today, stopping before the renewal/end date.',
  'A monthly entry still Pending or Overdue: its latest billing date is outstanding; the earlier months count as paid.',
  'Outstanding = Pending + Overdue amounts (one period each). It is money owed now, whatever the period filter.',
  'A Pending entry whose due date (monthly: renewal/end date if set, else start; one-time: start) has passed shows as Overdue.',
  'Card checkouts opened but not finished: Pending for 24 hours, then Abandoned (not owed, never counted). Failed card payments never count.',
  'Cancelled entries never count. To keep months already paid, set the end date and leave the status Paid.',
  'Developer plans come in automatically from Developer accounts: each paid invoice (card or bank transfer) counts once, in the month it was paid. Open invoices are owed; failed, void and refunded ones never count (a partial refund counts the rest).',
];

export const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 86400000;
const ABANDON_AFTER = DAY;
const todayOf = (now) => new Date(now).toISOString().slice(0, 10);
const day10 = (v) => (v ? String(v).slice(0, 10) : null);
// A comparable ISO stamp: auto rows keep their exact time, manual dates are midnight UTC.
const stampOf = (v) => (v && String(v).length > 10 ? String(v) : `${day10(v)}T00:00:00.000Z`);
const within = (stamp, range) => !range || ((!range.from || stamp >= range.from) && (!range.to || stamp < range.to));

// ── auto rows (payments) ────────────────────────────────────────────────────────────────────
export function paymentProduct(p = {}) {
  if (p.kind === 'highlight') return { product_type: 'Featured listing', package: p.plan === 'home' ? 'Home page' : 'Verified' };
  if (p.kind === 'renewal') return { product_type: 'Featured listing', package: 'Renewal' };
  if (p.kind === 'listing') return { product_type: 'Paid listing', package: 'Extra listing' };
  if (p.kind === 'listing_extend') return { product_type: 'Paid listing', package: 'Listing extension' };
  return null;   // listing_free, listing_free_returned, listing_credit, anything new: not revenue
}

// succeeded → paid · failed → failed · started → pending under 24 h, then abandoned · else null (not shown)
export function paymentStatus(p = {}, now = new Date()) {
  if (p.status === 'succeeded') return 'paid';
  if (p.status === 'failed') return 'failed';
  if (p.status === 'started') return +new Date(now) - Date.parse(p.created_at) < ABANDON_AFTER ? 'pending' : 'abandoned';
  return null;
}

// ctx = { email, name, listing } of the payer / listing (the API looks them up).
export function fromPayment(p = {}, ctx = {}, now = new Date()) {
  const prod = paymentProduct(p);
  const status = paymentStatus(p, now);
  if (!prod || !status) return null;
  return {
    source: 'auto', id: p.id, customer: ctx.name || ctx.email || 'Unknown seller', email: ctx.email || null, user_id: p.user_id || null,
    ...prod, amount_usd: round(p.amount_usd), billing: 'one_time', start: p.created_at, end: p.highlight_until || null, status,
    listing: ctx.listing || null, card: p.card_last4 ? `${p.card_brand || 'card'} •••• ${p.card_last4}` : null, failure: p.failure_reason || null,
  };
}

// ── manual rows (revenue_items) ─────────────────────────────────────────────────────────────
// When the money is due: monthly → renewal/end date if set, else start; one-time → start.
export const dueDate = (item = {}) => day10(item.billing === 'monthly' ? (item.end_date || item.start_date) : item.start_date);

// The status shown: a pending entry past its due date is overdue (the stored value is unchanged).
export function itemStatus(item = {}, now = new Date()) {
  const s = ITEM_STATUSES.includes(item.status) ? item.status : 'pending';
  if (s === 'pending' && dueDate(item) && dueDate(item) < todayOf(now)) return 'overdue';
  return s;
}

// ads = Map(id → { advertiser, name }) of the country's ad_campaigns, for the linked-ad label.
export function fromItem(item = {}, now = new Date(), ads = new Map()) {
  const ad = item.ad_campaign_id ? ads.get(String(item.ad_campaign_id)) : null;
  return {
    source: 'manual', id: item.id, customer: item.customer || '—', email: null, user_id: item.user_id || null,
    product_type: item.product_type || 'Other', package: item.package || null, amount_usd: round(item.amount_usd),
    billing: item.billing === 'monthly' ? 'monthly' : 'one_time', start: day10(item.start_date), end: day10(item.end_date),
    status: itemStatus(item, now), stored_status: ITEM_STATUSES.includes(item.status) ? item.status : 'pending',
    ad_campaign_id: item.ad_campaign_id || null, ad: ad ? [ad.advertiser, ad.name].filter(Boolean).join(' — ') : null,
    notes: item.notes || null, created_by: item.created_by || null, updated_at: item.updated_at || null,
    stripe_customer: item.stripe_customer || null, stripe_ref: item.stripe_ref || null, parent_id: item.parent_id || null,
  };
}

// ── revenue maths ───────────────────────────────────────────────────────────────────────────
// 'YYYY-MM-DD' + n months, same day (clamped to the month's last day: Jan 31 → Feb 28).
export function addMonths(ymd, n) {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

// A monthly row's billing dates: start, start+1 month, … while on/before today and before the end.
export function billingDates(row = {}, now = new Date()) {
  const start = day10(row.start);
  if (!start) return [];
  const today = todayOf(now); const end = day10(row.end);
  const out = [];
  for (let i = 0; i < 600; i++) {
    const d = addMonths(start, i);
    if (d > today || (end && d >= end)) break;
    out.push(d);
  }
  return out;
}

// Rows → the paid revenue events [{ date 'YYYY-MM-DD', stamp, amount, product_type, row }].
export function revenueEvents(rows = [], now = new Date()) {
  const out = [];
  for (const r of rows) {
    if (r.stripe_customer) continue;   // a Stripe-linked plan: its real payments (own rows) are the revenue
    if (r.billing === 'monthly') {
      if (r.status === 'paid' || isOwed(r)) {
        const dates = billingDates(r, now);
        const paid = r.status === 'paid' ? dates : dates.slice(0, -1);
        for (const d of paid) out.push({ date: d, stamp: stampOf(d), amount: round(r.amount_usd), product_type: r.product_type, row: r });
      }
    } else if (r.status === 'paid' && r.start) {
      out.push({ date: day10(r.start), stamp: stampOf(r.start), amount: round(r.amount_usd), product_type: r.product_type, row: r });
    }
  }
  return out;
}

export const isOwed = (r) => r.status === 'pending' || r.status === 'overdue';
// Money owed now: pending + overdue, one period each.
export function outstanding(rows = []) {
  const owed = rows.filter(isOwed);
  return { amount: round(owed.reduce((s, r) => s + (Number(r.amount_usd) || 0), 0)), count: owed.length, overdue: owed.filter((r) => r.status === 'overdue').length };
}

// Monthly recurring revenue running now: paid monthly entries that have started and not ended.
export function mrr(rows = [], now = new Date()) {
  const today = todayOf(now);
  return round(rows.filter((r) => r.billing === 'monthly' && r.status === 'paid' && day10(r.start) <= today && (!r.end || day10(r.end) > today))
    .reduce((s, r) => s + (Number(r.amount_usd) || 0), 0));
}

// Product types in display order: the fixed list first, then custom ones A→Z.
export const typeOrder = (types) => [...new Set(types)].sort((a, b) => {
  const ia = PRODUCT_TYPES.indexOf(a); const ib = PRODUCT_TYPES.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || String(a).localeCompare(String(b));
});
// The chart stacks the fixed types; a custom type folds into 'Other'.
export const chartType = (t) => (PRODUCT_TYPES.includes(t) ? t : 'Other');

// Totals for the selected period: revenue, by product type, payments counted, customers, failed /
// abandoned card checkouts started in the period, plus outstanding and MRR (both "now").
export function totals(rows = [], range = null, now = new Date()) {
  const ev = revenueEvents(rows, now).filter((e) => within(e.stamp, range));
  const byType = {};
  for (const e of ev) byType[e.product_type] = (byType[e.product_type] || 0) + e.amount;
  const started = rows.filter((r) => r.source === 'auto' && r.start && within(stampOf(r.start), range));
  return {
    revenue: round(ev.reduce((s, e) => s + e.amount, 0)),
    byType: Object.fromEntries(typeOrder(Object.keys(byType)).map((t) => [t, round(byType[t])])),
    payments: ev.length,
    customers: new Set(ev.map((e) => (e.row.user_id ? `u:${e.row.user_id}` : `c:${String(e.row.customer).toLowerCase()}`))).size,
    failed: started.filter((r) => r.status === 'failed').length,
    abandoned: started.filter((r) => r.status === 'abandoned').length,
    outstanding: outstanding(rows),
    mrr: mrr(rows, now),
  };
}

// Month keys 'YYYY-MM' from `from` to `to` inclusive (max 120).
export function monthsBetween(from, to) {
  const out = []; let k = String(from).slice(0, 7); const end = String(to).slice(0, 7);
  while (k <= end && out.length < 120) { out.push(k); k = addMonths(`${k}-01`, 1).slice(0, 7); }
  return out;
}

// Month-by-month paid revenue for the period → [{ key, total, byType }] oldest first, every month
// present (byType has every fixed type; custom types are in 'Other'). All time starts at the first
// month with revenue.
export function monthSeries(rows = [], range = null, now = new Date()) {
  const ev = revenueEvents(rows, now).filter((e) => within(e.stamp, range));
  const today = todayOf(now);
  const lastDay = range?.to ? new Date(Date.parse(range.to) - 1).toISOString().slice(0, 10) : today;
  const end = lastDay < today ? lastDay : today;
  const first = range?.from && Date.parse(range.from) > 0 ? range.from.slice(0, 10) : (ev.length ? ev.map((e) => e.date).sort()[0] : end);
  const map = new Map(monthsBetween(first, end).map((k) => [k, { key: k, total: 0, byType: Object.fromEntries(PRODUCT_TYPES.map((t) => [t, 0])) }]));
  for (const e of ev) {
    const b = map.get(e.date.slice(0, 7));
    if (!b) continue;
    b.total += e.amount; b.byType[chartType(e.product_type)] += e.amount;
  }
  return [...map.values()].map((b) => ({ key: b.key, total: round(b.total), byType: Object.fromEntries(Object.entries(b.byType).map(([k, v]) => [k, round(v)])) }));
}

// ── periods ─────────────────────────────────────────────────────────────────────────────────
// Period presets → { from, to } (ISO, `to` exclusive). Custom: { from:'YYYY-MM-DD', to:'YYYY-MM-DD' }.
export function periodRange(preset, now = new Date(), custom = {}) {
  const startOfDay = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const today = startOfDay(now);
  const tomorrow = new Date(+today + DAY);
  const m0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  switch (preset) {
    case 'today': return { from: today.toISOString(), to: tomorrow.toISOString() };
    case '7d': return { from: new Date(+tomorrow - 7 * DAY).toISOString(), to: tomorrow.toISOString() };
    case '30d': return { from: new Date(+tomorrow - 30 * DAY).toISOString(), to: tomorrow.toISOString() };
    case '90d': return { from: new Date(+tomorrow - 90 * DAY).toISOString(), to: tomorrow.toISOString() };
    case 'month': return { from: m0.toISOString(), to: tomorrow.toISOString() };
    case 'last_month': return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString(), to: m0.toISOString() };
    case '12m': return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)).toISOString(), to: tomorrow.toISOString() };
    case 'year': return { from: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString(), to: tomorrow.toISOString() };
    case 'custom': {
      const f = custom.from ? new Date(`${custom.from}T00:00:00Z`) : new Date(0);
      const t = custom.to ? new Date(+new Date(`${custom.to}T00:00:00Z`) + DAY) : tomorrow;
      return { from: f.toISOString(), to: t.toISOString() };
    }
    default: return { from: new Date(0).toISOString(), to: tomorrow.toISOString() };   // all time
  }
}

// The same-length period just before (for "vs previous period"). All time → none.
export function previousRange({ from, to }) {
  if (from <= new Date(0).toISOString()) return null;
  const len = Date.parse(to) - Date.parse(from);
  return { from: new Date(Date.parse(from) - len).toISOString(), to: from };
}

// Percent change, or null when there is nothing to compare with.
export const change = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null);

// ── ledger filters ──────────────────────────────────────────────────────────────────────────
// f = { from, to, type, status, source, q }. Period: one-time rows by start; monthly rows when
// they run during the period (started before its end, not ended before its start).
// status 'visible' = everything but abandoned checkouts; 'owed' = pending + overdue.
export function filterLedger(rows = [], f = {}) {
  const q = String(f.q || '').trim().toLowerCase();
  return rows.filter((r) => {
    if (f.from || f.to) {
      if (r.billing === 'monthly') {
        if (f.to && stampOf(r.start) >= f.to) return false;
        if (f.from && r.end && day10(r.end) <= f.from.slice(0, 10)) return false;   // the end date is exclusive
      } else if (!within(stampOf(r.start), f)) return false;
    }
    if (f.type && f.type !== 'all' && r.product_type !== f.type) return false;
    if (f.source && f.source !== 'all' && r.source !== f.source) return false;
    if (f.status && f.status !== 'all') {
      if (f.status === 'visible') { if (r.status === 'abandoned') return false; }
      else if (f.status === 'owed') { if (!isOwed(r)) return false; }
      else if (r.status !== f.status) return false;
    }
    if (q && !`${r.customer || ''} ${r.email || ''} ${r.product_type || ''} ${r.package || ''} ${r.listing || ''} ${r.ad || ''} ${r.notes || ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export function toCsv(rows = [], now = new Date()) {
  const head = ['source', 'customer', 'email', 'product_type', 'package', 'amount_usd', 'billing', 'start', 'renewal_or_end', 'status', 'listing', 'linked_ad', 'card', 'failure_reason', 'notes', 'id', 'link'];
  const esc = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map((r) => [r.source, r.customer, r.email, r.product_type, r.package, r.amount_usd, r.billing === 'monthly' ? 'monthly' : 'one-time', r.start, r.end || nextRenewal(r, now), r.status, r.listing, r.ad, r.card, r.failure, r.notes, r.id, r.link].map(esc).join(','));
  return [head.join(','), ...lines].join('\n');
}

// ── manual entry validation (API + form) ────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => UUID.test(String(v || ''));
export function isDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === v;
}
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// body → { row, errors: [field…] }. Every field is checked (the API merges a PATCH with the saved
// row first, so the end-after-start rule always sees both dates).
export function validateItem(body = {}) {
  const errors = [];
  const customer = text(body.customer, 200);
  if (!customer) errors.push('customer');
  const product_type = text(body.product_type, 60);
  if (!product_type) errors.push('product_type');
  const pkg = text(body.package, 120) || null;
  const amountRaw = typeof body.amount_usd === 'string' ? body.amount_usd.replace(/[,\s]/g, '').replace(/^(US)?\$/i, '') : body.amount_usd;
  const amount = Number(amountRaw);
  if (amountRaw === '' || amountRaw == null || typeof amountRaw === 'boolean' || !Number.isFinite(amount) || round(amount) <= 0 || amount > 10000000) errors.push('amount_usd');
  const billing = BILLINGS.includes(body.billing) ? body.billing : null;
  if (!billing) errors.push('billing');
  const start_date = String(body.start_date || '').slice(0, 10);
  if (!isDate(start_date)) errors.push('start_date');
  const end_date = body.end_date ? String(body.end_date).slice(0, 10) : null;
  if (end_date && (!isDate(end_date) || (isDate(start_date) && end_date < start_date))) errors.push('end_date');
  const status = body.status == null || body.status === '' ? 'pending' : body.status;
  if (!ITEM_STATUSES.includes(status)) errors.push('status');
  const ad_campaign_id = body.ad_campaign_id ? String(body.ad_campaign_id) : null;
  if (ad_campaign_id && !isUuid(ad_campaign_id)) errors.push('ad_campaign_id');
  const user_id = body.user_id ? String(body.user_id) : null;
  if (user_id && !isUuid(user_id)) errors.push('user_id');
  const notes = String(body.notes ?? '').trim().slice(0, 2000) || null;
  const stripe_customer = text(body.stripe_customer, 200) || null;
  if (stripe_customer && !isStripeCustomer(stripe_customer)) errors.push('stripe_customer');
  const row = { customer, product_type, package: pkg, amount_usd: round(amount), billing, start_date, end_date, status, ad_campaign_id, user_id, notes };
  if ('stripe_customer' in body) row.stripe_customer = stripe_customer;   // only sent once migration 019 ran
  return { row, errors };
}

// Who may add / edit / cancel / delete manual revenue: Super Admins and admins whose page access
// includes Earnings (lib/adminPages.js).
export const canEditRevenue = (session) => !!session && canOpenPath(session, '/earnings');

// ── revenue sources (owner 2026-12-05: "list ALL our sources — ads and which company, the
// amount in USD, monthly or one-time — Verified badge, home display, extra listings,
// developers, any others") ─────────────────────────────────────────────────────────────────
// Every way Casa-Libre makes money, always listed (also at US$0). Card sources are filled in
// automatically from checkouts; the rest come from entries added on this page. Partner ads get
// one line per company: every ad in Ads (this country) + the fee entered for it.
export const SOURCES = [
  { key: 'verified', label: 'Verified badge', type: 'Featured listing', pkg: 'Verified', via: 'card', how: 'Per listing, paid by the seller at card checkout' },
  { key: 'home', label: 'Home page display', type: 'Featured listing', pkg: 'Home page', via: 'card', how: 'Per listing on the home page, paid at card checkout' },
  { key: 'renewal', label: 'Featured renewals', type: 'Featured listing', pkg: 'Renewal', via: 'card', how: 'A Verified / Home page period renewed by the seller' },
  { key: 'extra', label: 'Extra listings', type: 'Paid listing', pkg: 'Extra listing', via: 'card', how: 'Each listing past the free ones of the month' },
  { key: 'extend', label: 'Listing extensions', type: 'Paid listing', pkg: 'Listing extension', via: 'card', how: 'More days for a paid listing' },
  { key: 'bulk', label: 'Bulk portfolio', type: 'Bulk portfolio', via: 'manual', how: 'Agencies: US$5.80 per listing after their first 100 — added here' },
  { key: 'ads', label: 'Partner ads', type: 'Partner ad', via: 'manual', how: 'A company’s ad on the site and app (e.g. CasaLimpia) — its fee added here', perAd: true },
  { key: 'dev', label: 'Developer packages', type: 'Developer package', via: 'auto', how: 'Developer plans (card or bank transfer), automatic from Developer accounts; other developer deals can be added here' },
  { key: 'pro', label: 'Casa-Libre Pro', type: 'Pro subscription', via: 'manual', how: 'Subscription for agents — added here when it launches' },
  { key: 'other', label: 'Other', type: 'Other', via: 'manual', how: 'Anything else (custom product types) — added here' },
];

export function sourceOf(row = {}) {
  const t = row.product_type;
  if (row.source === 'auto' || t === 'Featured listing' || t === 'Paid listing') {
    const exact = SOURCES.find((s) => s.type === t && s.pkg && s.pkg === row.package);
    if (exact) return exact.key;
    const first = SOURCES.find((s) => s.type === t);
    if (first) return first.key;
  }
  return (SOURCES.find((s) => s.type === t && !s.pkg) || SOURCES.find((s) => s.key === 'other')).key;
}

const billingsOf = (rows) => [...new Set(rows.map((r) => r.billing))];
const lastAmount = (rows) => {
  const r = [...rows].filter((x) => Number(x.amount_usd) > 0).sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')))[0];
  return r ? round(r.amount_usd) : null;
};

// rows = the ledger rows (auto + manual), ads = [{ id, advertiser, name, status }], range = the
// period. → [{ key, label, how, via, revenue, sales, owed, price, billings, entries, lines? }]
//   revenue / sales = paid in the period · owed = pending + overdue now · price = the latest
//   amount seen (any status — an unfinished checkout still shows the price) · lines = Partner
//   ads per company: { company, ad, adStatus, adId, entries, revenue, owed, amount, billing, status }
export function revenueSources(rows = [], ads = [], range = null, now = new Date()) {
  const ev = revenueEvents(rows, now).filter((e) => within(e.stamp, range));
  const sum = (list) => round(list.reduce((s, e) => s + e.amount, 0));
  const owedOf = (list) => round(list.filter(isOwed).reduce((s, r) => s + (Number(r.amount_usd) || 0), 0));
  return SOURCES.map((s) => {
    const mine = rows.filter((r) => sourceOf(r) === s.key);
    const myEv = ev.filter((e) => sourceOf(e.row) === s.key);
    const out = {
      key: s.key, label: s.label, how: s.how, via: s.via,
      revenue: sum(myEv), sales: myEv.length, owed: owedOf(mine),
      price: lastAmount(mine), billings: billingsOf(mine), entries: mine.length,
    };
    if (s.perAd) {
      const lines = [];
      const used = new Set();
      for (const ad of ads) {
        const linked = mine.filter((r) => r.ad_campaign_id && String(r.ad_campaign_id) === String(ad.id));
        linked.forEach((r) => used.add(r.id));
        lines.push(adLine(ad.advertiser || ad.name || 'Unnamed ad', ad, linked, myEv));
      }
      // fees entered without an ad (or for an ad since deleted): one line per company
      const loose = mine.filter((r) => !used.has(r.id));
      for (const company of [...new Set(loose.map((r) => r.customer))]) lines.push(adLine(company, null, loose.filter((r) => r.customer === company), myEv));
      out.lines = lines;
    }
    return out;
  });
}

function adLine(company, ad, linked, ev) {
  const ids = new Set(linked.map((r) => r.id));
  // the PLAN (what the company pays) over its automatic Stripe payment rows
  const plans = linked.filter((r) => !r.stripe_ref);
  const pool = plans.length ? plans : linked;
  const live = pool.filter((r) => r.status !== 'cancelled');
  const cur = [...(live.length ? live : pool)].sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')))[0] || null;
  return {
    company, ad: ad ? ad.name : null, adId: ad ? ad.id : null, adStatus: ad ? ad.status || null : null,
    entries: linked.length,
    revenue: round(ev.filter((e) => ids.has(e.row.id)).reduce((s, e) => s + e.amount, 0)),
    owed: round(linked.filter(isOwed).reduce((s, r) => s + (Number(r.amount_usd) || 0), 0)),
    amount: cur ? round(cur.amount_usd) : null, billing: cur ? cur.billing : null, status: cur ? cur.status : null,
    start: cur ? cur.start : null, end: cur ? cur.end : null,
    stripe: cur ? cur.stripe_customer || null : null, last_paid: cur ? cur.last_paid || null : null,
    payments: linked.filter((r) => r.stripe_ref).length,
  };
}


// ── Stripe-linked plans (owner 2026-12-05: "connect CasaLimpia to Stripe so when they pay next
// time the amount is added automatically") — migration 019 ──────────────────────────────────
// A PLAN row (e.g. CasaLimpia, Partner ad, US$49 monthly) gets stripe_customer = the Stripe
// customer id (cus_…) or the email they pay with. lib/stripeRevenue.js then adds every successful
// Stripe payment of that customer as its own PAYMENT row (one-time, paid, stripe_ref = the charge
// id, parent_id = the plan). So revenue = the money that really came in; the plan itself only
// says what is expected: Paid while the current month is covered, else Pending → Overdue.
export const isStripeCustomer = (v) => /^cus_[A-Za-z0-9]{6,}$/.test(String(v || '')) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ''));
const CYCLE_GRACE_DAYS = 35;   // a monthly plan is covered for 35 days after a payment (card retries, month lengths)

// One Stripe charge → the payment row for its plan (null when it isn't money in: failed, refunded,
// not USD). Charges are in cents.
export function chargeToItem(charge = {}, plan = {}) {
  if (!charge.id || charge.status !== 'succeeded' || charge.paid === false) return null;
  if (String(charge.currency || '').toLowerCase() !== 'usd') return null;
  const net = (Number(charge.amount) || 0) - (Number(charge.amount_refunded) || 0);
  if (net <= 0) return null;
  const day = new Date((Number(charge.created) || 0) * 1000).toISOString().slice(0, 10);
  return {
    customer: plan.customer, product_type: plan.product_type, package: [plan.package, 'Stripe payment'].filter(Boolean).join(' — '),
    amount_usd: round(net / 100), billing: 'one_time', start_date: day, end_date: null, status: 'paid',
    ad_campaign_id: plan.ad_campaign_id || null, user_id: plan.user_id || null,
    // the payment intent / invoice ids too, so a charge that is also a developer-plan invoice can be
    // recognised (dropDevpackDuplicates)
    notes: `Stripe ${charge.id}${[charge.payment_intent, charge.invoice].filter((x) => typeof x === 'string' && x).map((x) => ` ${x}`).join('')}${charge.billing_details?.email ? ` · ${charge.billing_details.email}` : ''} (added automatically)`,
    stripe_ref: charge.id, parent_id: plan.id, created_by: 'stripe', updated_by: 'stripe',
  };
}

// A Stripe-linked plan's status from its payments: cancelled stays cancelled; a payment within
// the last 35 days (monthly) / any payment (one-time) → paid; else pending, overdue once due.
export function planStatus(plan = {}, payments = [], now = new Date()) {
  if (plan.status === 'cancelled') return { status: 'cancelled', last_paid: lastPaid(payments) };
  const last = lastPaid(payments);
  const today = todayOf(now);
  if (last) {
    if (plan.billing !== 'monthly') return { status: 'paid', last_paid: last };
    const covered = new Date(Date.parse(`${last}T00:00:00Z`) + CYCLE_GRACE_DAYS * DAY).toISOString().slice(0, 10);
    if (today < covered) return { status: 'paid', last_paid: last };
  }
  const due = last && plan.billing === 'monthly' ? addMonths(last, 1) : day10(plan.start);
  return { status: due && due < today ? 'overdue' : 'pending', last_paid: last };
}
const lastPaid = (payments) => payments.filter((p) => p.status === 'paid').map((p) => day10(p.start)).sort().pop() || null;

// The ledger rows with every Stripe-linked plan's status worked out from its payment rows.
export function withPlanStatus(rows = [], now = new Date()) {
  const kids = new Map();
  for (const r of rows) if (r.parent_id) kids.set(String(r.parent_id), [...(kids.get(String(r.parent_id)) || []), r]);
  return rows.map((r) => {
    if (!r.stripe_customer) return r;
    const { status, last_paid } = planStatus(r, kids.get(String(r.id)) || [], now);
    return { ...r, status, last_paid };
  });
}

// The next renewal of a running monthly entry with no end date: the first billing date after
// today (same day each month as the start). null for one-time, ended or cancelled entries.
// A plan linked to Stripe (e.g. a partner's monthly fee): bookkeeping only — its Stripe payments
// are the revenue rows, so the Earnings list shows those instead (owner 2026-12-06).
export const isStripePlan = (r = {}) => r.source === 'manual' && !!r.stripe_customer && !r.stripe_ref;

export function nextRenewal(row = {}, now = new Date()) {
  if (row.billing !== 'monthly' || row.end || row.status === 'cancelled' || !row.start) return null;
  const today = todayOf(now);
  for (let i = 1; i < 600; i++) { const d = addMonths(day10(row.start), i); if (d > today) return d; }
  return null;
}

// ── developer plans (owner 2026-12-07: "developer payments on Earnings, in full detail") ─────────
// One ledger row per dev_invoices row (website migrations 028 + 039): card invoices mirrored from
// Stripe and bank-transfer invoices made by the team. One-time rows (each invoice is one charge):
// a paid invoice counts once, in the month it was paid (paid_at).
//   paid → paid (refunded_usd ≥ amount → refunded; a partial refund counts the rest)
//   open → pending, overdue once due_at passed; a card first payment still open after 24 h →
//          abandoned (checkout not finished)
//   failed → failed · void → cancelled
export const DEV_REASON_LABEL = { first: 'First payment', renewal: 'Renewal', upgrade: 'Upgrade', bank: 'Bank transfer', prorate: 'Upgrade' };

export function devInvoiceStatus(inv = {}, now = new Date()) {
  const amount = Number(inv.amount_usd) || 0;
  const refunded = Number(inv.refunded_usd) || 0;
  if (inv.status === 'paid') return refunded > 0 && refunded >= amount - 0.005 ? 'refunded' : 'paid';
  if (inv.status === 'failed') return 'failed';
  if (inv.status === 'void') return 'cancelled';
  if (inv.status === 'open') {
    if (inv.due_at && day10(inv.due_at) < todayOf(now)) return 'overdue';
    if (inv.kind !== 'bank' && !inv.due_at && inv.reason !== 'renewal' && +new Date(now) - Date.parse(inv.created_at) >= ABANDON_AFTER) return 'abandoned';
    return 'pending';
  }
  return null;
}

// Invoices from before 039 have no reason: bank → 'bank'; card → the first paid one of its
// subscription is 'first', later ones 'renewal'.
function inferReasons(invoices) {
  const out = new Map();
  const bySub = new Map();
  for (const i of invoices) {
    if (i.reason) { out.set(i.id, i.reason); continue; }
    if (i.kind === 'bank') { out.set(i.id, 'bank'); continue; }
    const k = String(i.subscription_id || i.developer_id || '');
    if (!bySub.has(k)) bySub.set(k, []);
    bySub.get(k).push(i);
  }
  for (const list of bySub.values()) {
    list.sort((a, b) => String(a.paid_at || a.created_at || '').localeCompare(String(b.paid_at || b.created_at || '')));
    list.forEach((i, n) => out.set(i.id, n === 0 ? 'first' : 'renewal'));
  }
  return out;
}

const money = (n) => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// invoices = dev_invoices rows; ctx = { developers: [..], subscriptions: [..], users: [..], plans: [{ code, name }] }
export function devInvoiceRows(invoices = [], ctx = {}, now = new Date()) {
  const devs = new Map((ctx.developers || []).map((d) => [String(d.id), d]));
  const subs = new Map((ctx.subscriptions || []).map((s) => [String(s.id), s]));
  const users = new Map((ctx.users || []).map((u) => [String(u.id), u]));
  const planName = (code) => (ctx.plans || []).find((p) => p.code === code)?.name || (code ? code.charAt(0).toUpperCase() + code.slice(1) : null);
  const reasons = inferReasons(invoices);
  const out = [];
  for (const inv of invoices) {
    const status = devInvoiceStatus(inv, now);
    if (!status) continue;
    const dev = devs.get(String(inv.developer_id)) || {};
    const sub = subs.get(String(inv.subscription_id)) || {};
    const user = users.get(String(dev.user_id)) || {};
    const planCode = inv.plan_code || sub.plan_code || null;
    const plan = planName(planCode);
    const term = Number(inv.term_months || sub.term_months) || null;
    // the coupon: the invoice's own (039); before 039 the subscription's, on its first payment only
    const reason = reasons.get(inv.id) || null;
    const coupon = inv.coupon_code || (inv.coupon_code === undefined && reason === 'first' ? sub.coupon_code || null : null);
    const discount = Number(inv.discount_usd) > 0 ? round(inv.discount_usd) : null;
    const refunded = Number(inv.refunded_usd) > 0 ? round(inv.refunded_usd) : 0;
    const bank = inv.kind === 'bank';
    const reasonLabel = [DEV_REASON_LABEL[reason] || reason, bank && reason !== 'bank' ? 'bank transfer' : null].filter(Boolean).join(' · ') || null;
    const paidAmount = status === 'paid' && refunded ? round((Number(inv.amount_usd) || 0) - refunded) : round(inv.amount_usd);
    const period = inv.period_start ? `period ${day10(inv.period_start)} → ${day10(inv.period_end) || '…'}` : null;
    out.push({
      source: 'auto', origin: 'devpack', id: inv.id,
      customer: dev.brand || 'Developer', email: dev.contact_email || user.email || null, user_id: dev.user_id || null,
      product_type: 'Developer package',
      package: [plan, term && term > 1 ? `${term}-month term` : term === 1 ? 'monthly' : null].filter(Boolean).join(' · ') || null,
      amount_usd: paidAmount, billing: 'one_time',
      start: status === 'paid' || status === 'refunded' ? inv.paid_at || inv.created_at : inv.created_at,
      end: inv.period_end || null,
      status, invoice_status: inv.status, reason, reason_label: reasonLabel,
      plan, plan_code: planCode, term_months: term, coupon, discount_usd: discount, refunded_usd: refunded || null,
      card: bank ? 'Bank transfer' : inv.card || 'Card (Stripe)', payment_method: bank ? 'bank' : 'card',
      number: inv.number || null, period_start: inv.period_start || null, period_end: inv.period_end || null,
      link: inv.hosted_url || null, pdf: inv.pdf_url || null,
      stripe_invoice: inv.stripe_invoice_id || null, stripe_payment_intent: inv.stripe_payment_intent_id || null,
      failure: status === 'failed' ? (bank ? 'Bank transfer failed' : 'Card payment failed') : null,
      notes: [
        inv.number ? `Invoice ${inv.number}` : null, reasonLabel,
        coupon ? `coupon ${coupon}${discount ? ` (−${money(discount)})` : ''}` : discount ? `discount −${money(discount)}` : null,
        period,
        status === 'paid' && refunded ? `${money(refunded)} refunded` : null,
        inv.note || null,
      ].filter(Boolean).join(' · '),
    });
  }
  return out;
}

// Stripe ids of the developer-plan invoices (invoice + payment intent) — a charge with one of
// these is already on the ledger as a Developer package row.
export function devpackRefs(invoices = []) {
  const refs = new Set();
  for (const i of invoices) for (const k of ['stripe_invoice_id', 'stripe_payment_intent_id']) if (i?.[k]) refs.add(String(i[k]));
  return refs;
}
export const isDevpackCharge = (charge = {}, refs = new Set()) => [charge.id, charge.payment_intent, charge.invoice]
  .some((x) => typeof x === 'string' && x && refs.has(x));

// No double counting: a payment row pulled from Stripe for a manual plan (stripe_ref) that is
// also a developer-plan invoice (its notes carry the charge's payment intent / invoice id) is
// dropped — the Developer package row is the one that counts.
const STRIPE_ID = /\b(?:in|pi|ch)_[A-Za-z0-9]+/g;
export function dropDevpackDuplicates(rows = [], refs = new Set()) {
  if (!refs.size) return rows;
  return rows.filter((r) => !(r.source === 'manual' && r.stripe_ref
    && (refs.has(String(r.stripe_ref)) || (String(r.notes || '').match(STRIPE_ID) || []).some((x) => refs.has(x)))));
}
