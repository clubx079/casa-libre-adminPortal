import { describe, it, expect } from 'vitest';
import {
  paymentProduct, paymentStatus, fromPayment, fromItem, itemStatus, dueDate, addMonths, billingDates, revenueEvents,
  outstanding, mrr, totals, monthSeries, monthsBetween, chartType, typeOrder, periodRange, previousRange, change,
  filterLedger, toCsv, validateItem, isDate, canEditRevenue, PRODUCT_TYPES, STATUSES,
} from '../lib/earnings.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const P = (o) => ({ id: o.id || Math.random().toString(36).slice(2), user_id: 'u1', status: 'succeeded', amount_usd: 5, created_at: '2026-11-10T10:00:00Z', ...o });
const auto = (o, ctx = { email: 'a@x.com', name: 'Ana' }) => fromPayment(P(o), ctx, NOW);
const I = (o) => ({ id: o.id || 'i-' + Math.random().toString(36).slice(2), customer: 'CasaLimpia', product_type: 'Partner ad', package: 'Sidebar', amount_usd: 100, billing: 'monthly', start_date: '2026-09-15', end_date: null, status: 'paid', ...o });
const man = (o) => fromItem(I(o), NOW);

describe('payments → ledger rows', () => {
  it('maps every paid kind to product type + package', () => {
    expect(paymentProduct({ kind: 'highlight', plan: 'verified' })).toEqual({ product_type: 'Featured listing', package: 'Verified' });
    expect(paymentProduct({ kind: 'highlight', plan: null })).toEqual({ product_type: 'Featured listing', package: 'Verified' });
    expect(paymentProduct({ kind: 'highlight', plan: 'home' })).toEqual({ product_type: 'Featured listing', package: 'Home page' });
    expect(paymentProduct({ kind: 'renewal' })).toEqual({ product_type: 'Featured listing', package: 'Renewal' });
    expect(paymentProduct({ kind: 'listing' })).toEqual({ product_type: 'Paid listing', package: 'Extra listing' });
    expect(paymentProduct({ kind: 'listing_extend' })).toEqual({ product_type: 'Paid listing', package: 'Listing extension' });
  });
  it('free / credit ledger rows never appear', () => {
    for (const kind of ['listing_free', 'listing_free_returned', 'listing_credit', 'something_new']) expect(auto({ kind, amount_usd: 0 })).toBe(null);
    expect(auto({ kind: 'listing', status: 'free' })).toBe(null);
  });
  it('status: succeeded → paid, failed → failed, started → pending under 24 h then abandoned', () => {
    expect(paymentStatus({ status: 'succeeded' }, NOW)).toBe('paid');
    expect(paymentStatus({ status: 'failed' }, NOW)).toBe('failed');
    expect(paymentStatus({ status: 'started', created_at: '2026-12-04T13:00:00Z' }, NOW)).toBe('pending');    // 23 h
    expect(paymentStatus({ status: 'started', created_at: '2026-12-04T11:59:00Z' }, NOW)).toBe('abandoned');  // 24 h 1 m
  });
  it('one-time, start = created_at, end = highlight_until, customer = name or email, card + listing', () => {
    const r = auto({ kind: 'highlight', plan: 'home', amount_usd: '20', highlight_until: '2026-12-10T10:00:00Z', card_brand: 'visa', card_last4: '4242' }, { email: 'a@x.com', name: null, listing: 'Casa · Villa Morra' });
    expect(r).toMatchObject({ source: 'auto', customer: 'a@x.com', email: 'a@x.com', product_type: 'Featured listing', package: 'Home page', amount_usd: 20, billing: 'one_time', start: '2026-11-10T10:00:00Z', end: '2026-12-10T10:00:00Z', status: 'paid', card: 'visa •••• 4242', listing: 'Casa · Villa Morra' });
    expect(auto({ kind: 'listing' }, {}).customer).toBe('Unknown seller');
  });
});

describe('manual entries', () => {
  it('due date: monthly → renewal/end else start; one-time → start', () => {
    expect(dueDate({ billing: 'monthly', start_date: '2026-11-01', end_date: '2026-12-01' })).toBe('2026-12-01');
    expect(dueDate({ billing: 'monthly', start_date: '2026-11-01' })).toBe('2026-11-01');
    expect(dueDate({ billing: 'one_time', start_date: '2026-11-01', end_date: '2027-01-01' })).toBe('2026-11-01');
  });
  it('a pending entry past its due date shows as overdue (stored status unchanged)', () => {
    expect(itemStatus({ status: 'pending', billing: 'one_time', start_date: '2026-12-04' }, NOW)).toBe('overdue');
    expect(itemStatus({ status: 'pending', billing: 'one_time', start_date: '2026-12-05' }, NOW)).toBe('pending');   // due today
    expect(itemStatus({ status: 'pending', billing: 'monthly', start_date: '2026-11-01', end_date: '2027-01-01' }, NOW)).toBe('pending');
    expect(itemStatus({ status: 'paid', billing: 'one_time', start_date: '2026-01-01' }, NOW)).toBe('paid');
    const r = man({ status: 'pending', billing: 'one_time', start_date: '2026-11-01' });
    expect(r).toMatchObject({ status: 'overdue', stored_status: 'pending', source: 'manual' });
  });
  it('linked ad label', () => {
    const ads = new Map([['ad-1', { advertiser: 'CasaLimpia', name: 'Mudanzas' }]]);
    expect(fromItem(I({ ad_campaign_id: 'ad-1' }), NOW, ads).ad).toBe('CasaLimpia — Mudanzas');
  });
});

describe('monthly spreading', () => {
  it('addMonths keeps the day, clamped to month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-15', 2)).toBe('2027-01-15');
  });
  it('billing dates run from start to today, stopping before the end/renewal date', () => {
    expect(billingDates({ start: '2026-09-15' }, NOW)).toEqual(['2026-09-15', '2026-10-15', '2026-11-15']);
    expect(billingDates({ start: '2026-09-05' }, NOW)).toEqual(['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05']);   // today counts
    expect(billingDates({ start: '2026-09-15', end: '2026-11-15' }, NOW)).toEqual(['2026-09-15', '2026-10-15']);
    expect(billingDates({ start: '2027-01-01' }, NOW)).toEqual([]);
  });
  it('paid monthly → every month; pending/overdue → latest period outstanding; cancelled → nothing', () => {
    expect(revenueEvents([man({})], NOW).map((e) => e.date)).toEqual(['2026-09-15', '2026-10-15', '2026-11-15']);
    expect(revenueEvents([man({ status: 'pending' })], NOW).map((e) => e.date)).toEqual(['2026-09-15', '2026-10-15']);
    expect(revenueEvents([man({ status: 'cancelled' })], NOW)).toEqual([]);
  });
  it('only paid one-time rows count, in their start month', () => {
    const rows = [auto({ kind: 'listing', amount_usd: 5.8 }), auto({ kind: 'listing', status: 'failed' }), man({ billing: 'one_time', status: 'pending', start_date: '2026-12-20' })];
    expect(revenueEvents(rows, NOW).map((e) => [e.date, e.amount])).toEqual([['2026-11-10', 5.8]]);
  });
});

describe('totals, outstanding, months', () => {
  const rows = [
    auto({ kind: 'listing', amount_usd: 5.8, created_at: '2026-11-03T10:00:00Z' }),
    auto({ kind: 'highlight', plan: 'home', amount_usd: 20, created_at: '2026-12-01T10:00:00Z', user_id: 'u2' }),
    auto({ kind: 'listing', amount_usd: 5.8, status: 'failed', created_at: '2026-11-04T10:00:00Z' }),
    auto({ kind: 'listing', amount_usd: 5.8, status: 'started', created_at: '2026-11-04T10:00:00Z' }),   // abandoned
    auto({ kind: 'highlight', amount_usd: 5, status: 'started', created_at: '2026-12-05T09:00:00Z' }),   // pending (3 h)
    man({}),                                                                                             // CasaLimpia US$100/mo since Sep 15, paid
    man({ customer: 'Dev SA', product_type: 'Developer package', billing: 'one_time', amount_usd: 300, start_date: '2026-10-20' }),
    man({ customer: 'Late Co', product_type: 'Pro subscription', amount_usd: 30, status: 'pending', start_date: '2026-10-01', end_date: '2026-12-01' }),   // overdue
    man({ customer: 'Odd', product_type: 'Photo shoot', billing: 'one_time', amount_usd: 50, start_date: '2026-11-20' }),
  ];
  it('outstanding = pending + overdue, abandoned excluded', () => {
    expect(outstanding(rows)).toEqual({ amount: 35, count: 2, overdue: 1 });
  });
  it('MRR = paid monthly entries running today', () => {
    expect(mrr(rows, NOW)).toBe(100);
  });
  it('totals for a period: revenue, by type (custom types kept), failed and abandoned', () => {
    const t = totals(rows, periodRange('custom', NOW, { from: '2026-11-01', to: '2026-11-30' }), NOW);
    expect(t.revenue).toBe(155.8);   // listing 5.8 + CasaLimpia Nov 100 + photo shoot 50
    expect(t.byType).toEqual({ 'Paid listing': 5.8, 'Partner ad': 100, 'Photo shoot': 50 });
    expect(t.failed).toBe(1);
    expect(t.abandoned).toBe(1);
    const all = totals(rows, null, NOW);
    expect(all.revenue).toBe(705.8);   // Late Co: Oct paid, Nov outstanding
    expect(all.byType['Pro subscription']).toBe(30);
    expect(Object.keys(all.byType)).toEqual(['Featured listing', 'Paid listing', 'Partner ad', 'Developer package', 'Pro subscription', 'Photo shoot']);
  });
  it('month-by-month by product type, every month present, custom → Other', () => {
    const s = monthSeries(rows, periodRange('12m', NOW), NOW);
    expect(s.length).toBe(12);
    expect(s[0].key).toBe('2026-01');
    expect(s.at(-1).key).toBe('2026-12');
    const by = Object.fromEntries(s.map((m) => [m.key, m]));
    expect(by['2026-09'].total).toBe(100);
    expect(by['2026-10']).toMatchObject({ total: 430, byType: expect.objectContaining({ 'Partner ad': 100, 'Developer package': 300, 'Pro subscription': 30 }) });
    expect(by['2026-11'].byType.Other).toBe(50);
    expect(by['2026-12'].total).toBe(20);
    expect(monthSeries(rows, null, NOW)[0].key).toBe('2026-09');   // all time starts at the first revenue
    expect(monthsBetween('2026-11-20', '2027-02-01')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(chartType('Photo shoot')).toBe('Other');
    expect(typeOrder(['Zeta', 'Partner ad', 'Alpha', 'Featured listing'])).toEqual(['Featured listing', 'Partner ad', 'Alpha', 'Zeta']);
  });
  it('ledger filters: period overlap for monthly, type, status, source, search', () => {
    const dec = periodRange('month', NOW);
    const inDec = filterLedger(rows, dec).map((r) => r.customer);
    expect(inDec).toContain('CasaLimpia');           // monthly, still running
    expect(inDec).not.toContain('Late Co');          // ended Dec 1 (exclusive)
    expect(inDec).not.toContain('Dev SA');           // one-time in October
    expect(filterLedger(rows, { type: 'Partner ad' }).length).toBe(1);
    expect(filterLedger(rows, { status: 'visible' }).some((r) => r.status === 'abandoned')).toBe(false);
    expect(filterLedger(rows, { status: 'owed' }).length).toBe(2);
    expect(filterLedger(rows, { source: 'manual' }).length).toBe(4);
    expect(filterLedger(rows, { q: 'casalimpia' }).length).toBe(1);
  });
  it('CSV has every column', () => {
    const csv = toCsv([man({ notes: 'Invoice "12", paid cash' })], NOW).split('\n');
    expect(csv[0]).toBe('source,customer,email,product_type,package,amount_usd,billing,start,renewal_or_end,status,listing,linked_ad,card,failure_reason,notes,id,link');
    expect(csv[1]).toContain('manual,CasaLimpia,,Partner ad,Sidebar,100,monthly,2026-09-15,2026-12-15,paid');   // running monthly → next renewal after NOW (Dec 5)
    expect(csv[1]).toContain('"Invoice ""12"", paid cash"');
  });
});

describe('periods', () => {
  it('presets and the previous period', () => {
    const now = new Date('2026-10-13T12:00:00Z');
    expect(periodRange('month', now)).toEqual({ from: '2026-10-01T00:00:00.000Z', to: '2026-10-14T00:00:00.000Z' });
    expect(periodRange('last_month', now)).toEqual({ from: '2026-09-01T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z' });
    expect(periodRange('12m', now)).toEqual({ from: '2025-11-01T00:00:00.000Z', to: '2026-10-14T00:00:00.000Z' });
    expect(previousRange(periodRange('7d', now))).toEqual({ from: '2026-09-30T00:00:00.000Z', to: '2026-10-07T00:00:00.000Z' });
    expect(previousRange(periodRange('all', now))).toBe(null);
    expect(change(15, 10)).toBe(50);
    expect(change(5, 0)).toBe(null);
  });
});

describe('validateItem', () => {
  const good = { customer: ' CasaLimpia ', product_type: 'Partner ad', amount_usd: '150.5', billing: 'monthly', start_date: '2026-12-01' };
  it('accepts and cleans a minimal entry (status defaults to pending)', () => {
    const { row, errors } = validateItem(good);
    expect(errors).toEqual([]);
    expect(row).toMatchObject({ customer: 'CasaLimpia', amount_usd: 150.5, status: 'pending', end_date: null, package: null, ad_campaign_id: null });
    expect(validateItem({ ...good, amount_usd: 'US$1,200' }).row.amount_usd).toBe(1200);
  });
  it('amount must be > 0', () => {
    for (const a of [0, -5, '', 'abc', null, '0.001', true]) expect(validateItem({ ...good, amount_usd: a }).errors, String(a)).toContain('amount_usd');
  });
  it('required fields, billing, status, dates, ids', () => {
    expect(validateItem({}).errors).toEqual(expect.arrayContaining(['customer', 'product_type', 'amount_usd', 'billing', 'start_date']));
    expect(validateItem({ ...good, billing: 'weekly' }).errors).toContain('billing');
    expect(validateItem({ ...good, status: 'failed' }).errors).toContain('status');
    expect(validateItem({ ...good, start_date: '2026-02-30' }).errors).toContain('start_date');
    expect(validateItem({ ...good, end_date: '2026-11-30' }).errors).toContain('end_date');
    expect(validateItem({ ...good, end_date: '2026-12-01' }).errors).toEqual([]);
    expect(validateItem({ ...good, ad_campaign_id: 'nope' }).errors).toContain('ad_campaign_id');
    expect(validateItem({ ...good, user_id: '123' }).errors).toContain('user_id');
    expect(validateItem({ ...good, ad_campaign_id: 'f0236109-0000-4000-8000-000000000001' }).errors).toEqual([]);
    expect(isDate('2026-12-31')).toBe(true);
    expect(isDate('2026-13-01')).toBe(false);
  });
  it('custom product types are allowed', () => {
    expect(validateItem({ ...good, product_type: 'Photo shoot' }).errors).toEqual([]);
  });
});

describe('access', () => {
  it('Super Admins and admins with Earnings may edit; others may not', () => {
    expect(canEditRevenue(null)).toBe(false);
    expect(canEditRevenue({ role: 'superadmin', access: { preset: 'marketing' } })).toBe(true);
    expect(canEditRevenue({ role: 'admin', access: null })).toBe(true);
    expect(canEditRevenue({ role: 'admin', access: { preset: 'custom', pages: ['earnings'] } })).toBe(true);
    expect(canEditRevenue({ role: 'admin', access: { preset: 'sales' } })).toBe(false);
  });
  it('constants', () => {
    expect(PRODUCT_TYPES).toContain('Partner ad');
    expect(STATUSES).toEqual(['paid', 'pending', 'overdue', 'failed', 'abandoned', 'cancelled', 'refunded']);
  });
});
