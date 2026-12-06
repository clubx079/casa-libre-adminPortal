// Developer plans on Earnings (owner 2026-12-07): every dev_invoices row in full detail, counted
// like the other one-time card payments, never twice with a Stripe-linked manual plan.
import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import {
  devInvoiceRows, devInvoiceStatus, devpackRefs, isDevpackCharge, dropDevpackDuplicates, chargeToItem,
  revenueEvents, totals, revenueSources, sourceOf, filterLedger, toCsv, withPlanStatus,
} from '../lib/earnings.js';
import { syncStripePayments } from '../lib/stripeRevenue.js';

const NOW = new Date('2026-12-07T12:00:00Z');
const PLANS = [{ code: 'proyecto', name: 'Proyecto' }, { code: 'destacado', name: 'Destacado' }];
const CTX = {
  developers: [{ id: 'd1', user_id: 'u1', brand: 'Torres SA', contact_email: null }, { id: 'd2', user_id: 'u2', brand: 'Altos', contact_email: 'ventas@altos.com.py' }],
  subscriptions: [{ id: 's1', plan_code: 'destacado', term_months: 6, coupon_code: 'FUNDADOR' }, { id: 's2', plan_code: 'proyecto', term_months: 1, coupon_code: null }],
  users: [{ id: 'u1', email: 'ana@torres.com.py' }, { id: 'u2', email: 'x@altos.com.py' }],
  plans: PLANS,
};
const inv = (id, extra = {}) => ({
  id, developer_id: 'd1', subscription_id: 's1', number: null, kind: 'stripe', amount_usd: 199.5, status: 'paid',
  period_start: '2026-11-03T00:00:00Z', period_end: '2026-12-03T00:00:00Z', due_at: null, paid_at: '2026-11-03T10:00:00Z',
  stripe_invoice_id: `in_${id}`, hosted_url: `https://invoice.stripe.com/${id}`, pdf_url: null, note: null, created_at: '2026-11-03T09:59:00Z', ...extra,
});
// with the 039 columns
const v2 = (id, extra = {}) => inv(id, { reason: 'first', plan_code: 'destacado', term_months: 6, coupon_code: 'FUNDADOR', discount_usd: 199.5, card: 'Visa 4242', stripe_payment_intent_id: `pi_${id}`, refunded_usd: null, ...extra });

describe('dev invoice → ledger row', () => {
  it('a paid card invoice: brand, plan, term, coupon, discount, card, period, reason, Stripe link', () => {
    const [r] = devInvoiceRows([v2('a')], CTX, NOW);
    expect(r).toMatchObject({
      source: 'auto', origin: 'devpack', id: 'a', customer: 'Torres SA', email: 'ana@torres.com.py', user_id: 'u1',
      product_type: 'Developer package', package: 'Destacado · 6-month term', amount_usd: 199.5, billing: 'one_time',
      start: '2026-11-03T10:00:00Z', end: '2026-12-03T00:00:00Z', status: 'paid', reason: 'first', reason_label: 'First payment',
      plan: 'Destacado', term_months: 6, coupon: 'FUNDADOR', discount_usd: 199.5, card: 'Visa 4242', payment_method: 'card',
      link: 'https://invoice.stripe.com/a', stripe_payment_intent: 'pi_a',
    });
    expect(r.notes).toContain('coupon FUNDADOR (−US$199.50)');
    expect(r.notes).toContain('period 2026-11-03 → 2026-12-03');
  });
  it('a bank invoice: contact email first, "Bank transfer", the invoice number, upgrade reason', () => {
    const [r] = devInvoiceRows([v2('b', { developer_id: 'd2', subscription_id: 's2', kind: 'bank', number: 'CL-DEV-2026-0002', reason: 'upgrade', plan_code: 'destacado', term_months: 1, coupon_code: null, discount_usd: null, card: null, hosted_url: null })], CTX, NOW);
    expect(r).toMatchObject({ customer: 'Altos', email: 'ventas@altos.com.py', card: 'Bank transfer', payment_method: 'bank', reason_label: 'Upgrade · bank transfer', package: 'Destacado · monthly', link: null, coupon: null });
    expect(r.notes).toMatch(/^Invoice CL-DEV-2026-0002 · Upgrade · bank transfer/);
  });
  it('statuses: paid / open (pending → overdue) / failed / void / refunded; a partial refund counts the rest', () => {
    expect(devInvoiceStatus({ status: 'paid', amount_usd: 100 }, NOW)).toBe('paid');
    expect(devInvoiceStatus({ status: 'paid', amount_usd: 100, refunded_usd: 100 }, NOW)).toBe('refunded');
    expect(devInvoiceStatus({ status: 'paid', amount_usd: 100, refunded_usd: 40 }, NOW)).toBe('paid');
    expect(devInvoiceStatus({ status: 'open', kind: 'bank', due_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' }, NOW)).toBe('pending');
    expect(devInvoiceStatus({ status: 'open', kind: 'bank', due_at: '2026-12-01T00:00:00Z', created_at: '2026-11-24T00:00:00Z' }, NOW)).toBe('overdue');
    expect(devInvoiceStatus({ status: 'open', kind: 'stripe', reason: 'first', created_at: '2026-12-01T00:00:00Z' }, NOW)).toBe('abandoned');
    expect(devInvoiceStatus({ status: 'open', kind: 'stripe', reason: 'renewal', created_at: '2026-12-01T00:00:00Z' }, NOW)).toBe('pending');
    expect(devInvoiceStatus({ status: 'failed' }, NOW)).toBe('failed');
    expect(devInvoiceStatus({ status: 'void' }, NOW)).toBe('cancelled');
    const [p] = devInvoiceRows([v2('r', { amount_usd: 100, refunded_usd: 40 })], CTX, NOW);
    expect(p.amount_usd).toBe(60);
    expect(p.notes).toContain('US$40.00 refunded');
    const [f] = devInvoiceRows([v2('f', { status: 'failed', paid_at: null })], CTX, NOW);
    expect(f).toMatchObject({ status: 'failed', failure: 'Card payment failed', start: '2026-11-03T09:59:00Z' });
  });
  it('invoices from before 039 (no reason column): first paid card invoice = first payment, later = renewal; coupon only on the first', () => {
    const rows = devInvoiceRows([
      inv('x2', { paid_at: '2026-12-03T10:00:00Z', created_at: '2026-12-03T09:00:00Z', amount_usd: 359.1 }),
      inv('x1'),
      inv('xb', { kind: 'bank', subscription_id: 's2', developer_id: 'd2', amount_usd: 149 }),
    ], CTX, NOW);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by.x1).toMatchObject({ reason: 'first', coupon: 'FUNDADOR', plan: 'Destacado', card: 'Card (Stripe)' });
    expect(by.x2).toMatchObject({ reason: 'renewal', coupon: null });
    expect(by.xb).toMatchObject({ reason: 'bank', reason_label: 'Bank transfer', plan: 'Proyecto', package: 'Proyecto · monthly' });
  });
});

describe('counting', () => {
  const rows = devInvoiceRows([
    v2('p1'),                                                                                       // paid Nov
    v2('p2', { reason: 'renewal', paid_at: '2026-12-03T10:00:00Z', created_at: '2026-12-03T09:00:00Z', amount_usd: 199.5 }), // paid Dec
    v2('o1', { kind: 'bank', status: 'open', paid_at: null, due_at: '2026-12-10T00:00:00Z', amount_usd: 399, created_at: '2026-12-03T00:00:00Z' }),
    v2('f1', { status: 'failed', paid_at: null, amount_usd: 50 }),
    v2('v1', { status: 'void', paid_at: null, amount_usd: 70 }),
    v2('r1', { amount_usd: 80, refunded_usd: 80 }),
  ], CTX, NOW);
  it('paid invoices count once in the month they were paid; open is owed; failed / void / refunded never count', () => {
    const ev = revenueEvents(rows, NOW);
    expect(ev.map((e) => [e.row.id, e.date, e.amount])).toEqual([['p1', '2026-11-03', 199.5], ['p2', '2026-12-03', 199.5]]);
    const t = totals(rows, { from: '2026-12-01T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' }, NOW);
    expect(t.revenue).toBe(199.5);
    expect(t.byType).toEqual({ 'Developer package': 199.5 });
    expect(t.outstanding).toEqual({ amount: 399, count: 1, overdue: 0 });
  });
  it('they are the Developer packages source, automatic', () => {
    expect(sourceOf(rows[0])).toBe('dev');
    const dev = revenueSources(rows, [], null, NOW).find((s) => s.key === 'dev');
    expect(dev).toMatchObject({ via: 'auto', revenue: 399, sales: 2, owed: 399 });
  });
  it('search, status filter and CSV carry the detail', () => {
    expect(filterLedger(rows, { q: 'fundador' }).length).toBe(rows.length);
    expect(filterLedger(rows, { status: 'refunded' }).map((r) => r.id)).toEqual(['r1']);
    expect(filterLedger(rows, { source: 'auto', type: 'Developer package' }).length).toBe(rows.length);
    const csv = toCsv([rows[0]], NOW).split('\n');
    expect(csv[1]).toContain('Torres SA,ana@torres.com.py,Developer package,Destacado · 6-month term,199.5,one-time');
    expect(csv[1]).toContain('Visa 4242');
    expect(csv[1].endsWith('https://invoice.stripe.com/p1')).toBe(true);
  });
});

describe('no double counting with Stripe-linked manual plans', () => {
  const invoices = [v2('a'), inv('legacy')];
  const refs = devpackRefs(invoices);
  it('refs = the Stripe invoice + payment intent ids', () => {
    expect([...refs].sort()).toEqual(['in_a', 'in_legacy', 'pi_a']);
  });
  it('a charge that pays a developer invoice is recognised by its payment intent or invoice', () => {
    expect(isDevpackCharge({ id: 'ch_1', payment_intent: 'pi_a' }, refs)).toBe(true);
    expect(isDevpackCharge({ id: 'ch_2', invoice: 'in_legacy' }, refs)).toBe(true);
    expect(isDevpackCharge({ id: 'ch_3', payment_intent: 'pi_other' }, refs)).toBe(false);
    expect(isDevpackCharge({ id: 'ch_4', payment_intent: { id: 'pi_a' } }, refs)).toBe(false);   // expanded object: not a string id
  });
  it('the imported Stripe row keeps the payment intent / invoice in its notes, so the ledger drops it', () => {
    const plan = { id: 'pl', customer: 'Torres SA', product_type: 'Developer package', package: 'Deal', stripe_customer: 'cus_TORRES123' };
    const item = chargeToItem({ id: 'ch_9', status: 'succeeded', paid: true, currency: 'usd', amount: 19950, amount_refunded: 0, created: 1764756000, payment_intent: 'pi_a' }, plan);
    expect(item.notes).toMatch(/^Stripe ch_9 pi_a \(added automatically\)$/);
    const manualRows = [
      { source: 'manual', id: 'm1', stripe_ref: 'ch_9', notes: item.notes, status: 'paid', amount_usd: 199.5, billing: 'one_time', start: '2026-11-03', product_type: 'Developer package', parent_id: 'pl' },
      { source: 'manual', id: 'm2', stripe_ref: 'ch_10', notes: 'Stripe ch_10 pi_zzz (added automatically)', status: 'paid', amount_usd: 49, billing: 'one_time', start: '2026-11-03', product_type: 'Partner ad' },
      { source: 'manual', id: 'm3', notes: 'by hand, pi_a mentioned', status: 'paid', amount_usd: 10, billing: 'one_time', start: '2026-11-03', product_type: 'Other' },
    ];
    expect(dropDevpackDuplicates(manualRows, refs).map((r) => r.id)).toEqual(['m2', 'm3']);
    expect(dropDevpackDuplicates(manualRows, new Set())).toHaveLength(3);
    // all together: the developer's payment counts once
    const all = withPlanStatus([...dropDevpackDuplicates(manualRows, refs), ...devInvoiceRows([v2('a')], CTX, NOW)], NOW);
    expect(revenueEvents(all, NOW).filter((e) => e.row.product_type === 'Developer package').map((e) => e.row.id)).toEqual(['a']);
  });
  it('Stripe sync skips charges of developer-plan invoices', async () => {
    const tables = {
      revenue_items: [{ id: 'pl', customer: 'Torres SA', product_type: 'Developer package', package: null, start_date: '2026-11-01', status: 'paid', stripe_customer: 'cus_TORRES123' }],
      dev_invoices: [{ stripe_invoice_id: 'in_a', stripe_payment_intent_id: 'pi_a' }],
    };
    const db = {
      select: async (t, q) => (t === 'dev_invoices' ? tables.dev_invoices
        : q.includes('stripe_customer=not.is.null') ? tables.revenue_items.filter((r) => r.stripe_customer) : tables.revenue_items.filter((r) => r.stripe_ref)),
      insert: async (t, rows) => { tables[t].push(...rows); return rows; },
    };
    const ch = (id, pi) => ({ id, status: 'succeeded', paid: true, currency: 'usd', amount: 19950, amount_refunded: 0, created: 1764756000, payment_intent: pi });
    const fetchImpl = async () => ({ ok: true, json: async () => ({ data: [ch('ch_dev', 'pi_a'), ch('ch_other', 'pi_b')], has_more: false }) });
    const r = await syncStripePayments(db, { key: 'rk_test', fetchImpl });
    expect(r).toMatchObject({ added: 1, skippedDevpack: 1 });
    expect(tables.revenue_items.filter((x) => x.stripe_ref).map((x) => x.stripe_ref)).toEqual(['ch_other']);
  });
});
