// Stripe-linked plans (owner 2026-12-05: CasaLimpia's payments added automatically).
import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { chargeToItem, planStatus, withPlanStatus, revenueEvents, revenueSources, validateItem, isStripeCustomer } from '../lib/earnings.js';
import { syncStripePayments } from '../lib/stripeRevenue.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const PLAN = { id: 'p1', source: 'manual', customer: 'CasaLimpia', product_type: 'Partner ad', package: 'Gran Asunción', amount_usd: 49, billing: 'monthly', start: '2026-12-03', start_date: '2026-12-03', end: null, status: 'pending', ad_campaign_id: 'ad1', stripe_customer: 'cus_ABC123456' };
const ts = (d) => Math.floor(Date.parse(`${d}T12:00:00Z`) / 1000);
const charge = (id, day, cents = 4900, extra = {}) => ({ id, status: 'succeeded', paid: true, currency: 'usd', amount: cents, amount_refunded: 0, created: ts(day), billing_details: { email: 'pay@casalimpia.com.py' }, ...extra });

describe('Stripe → revenue', () => {
  it('a successful USD charge becomes a paid one-time row of the plan; failed / refunded / other currency do not', () => {
    const r = chargeToItem(charge('ch_1', '2026-12-03'), PLAN);
    expect(r).toMatchObject({ customer: 'CasaLimpia', product_type: 'Partner ad', amount_usd: 49, billing: 'one_time', start_date: '2026-12-03', status: 'paid', stripe_ref: 'ch_1', parent_id: 'p1', ad_campaign_id: 'ad1' });
    expect(chargeToItem(charge('ch_2', '2026-12-03', 4900, { status: 'failed' }), PLAN)).toBeNull();
    expect(chargeToItem(charge('ch_3', '2026-12-03', 4900, { amount_refunded: 4900 }), PLAN)).toBeNull();
    expect(chargeToItem(charge('ch_4', '2026-12-03', 4900, { currency: 'pyg' }), PLAN)).toBeNull();
    expect(chargeToItem(charge('ch_5', '2026-12-03', 4900, { amount_refunded: 900 }), PLAN).amount_usd).toBe(40);
  });

  it('plan status: paid for 35 days after a payment, then overdue; never paid → overdue after the start', () => {
    const pay = { status: 'paid', start: '2026-12-03' };
    expect(planStatus(PLAN, [pay], NOW).status).toBe('paid');
    expect(planStatus(PLAN, [pay], new Date('2027-01-06T12:00:00Z')).status).toBe('paid');
    expect(planStatus(PLAN, [pay], new Date('2027-01-08T12:00:00Z')).status).toBe('overdue');
    expect(planStatus(PLAN, [], NOW).status).toBe('overdue');
    expect(planStatus({ ...PLAN, start: '2026-12-10' }, [], NOW).status).toBe('pending');
    expect(planStatus({ ...PLAN, status: 'cancelled' }, [pay], NOW).status).toBe('cancelled');
  });

  it('revenue = the Stripe payments, not the plan; MRR / sources read the plan', () => {
    const rows = withPlanStatus([PLAN, { id: 'x1', source: 'manual', customer: 'CasaLimpia', product_type: 'Partner ad', amount_usd: 49, billing: 'one_time', start: '2026-12-03', status: 'paid', ad_campaign_id: 'ad1', stripe_ref: 'ch_1', parent_id: 'p1' }], NOW);
    expect(rows[0].status).toBe('paid');
    const ev = revenueEvents(rows, NOW);
    expect(ev).toHaveLength(1);
    expect(ev[0].amount).toBe(49);
    const ads = revenueSources(rows, [{ id: 'ad1', advertiser: 'CasaLimpia', name: 'Gran Asunción', status: 'active' }], null, NOW).find((s) => s.key === 'ads');
    expect(ads.revenue).toBe(49);
    expect(ads.lines[0]).toMatchObject({ amount: 49, billing: 'monthly', status: 'paid', stripe: 'cus_ABC123456', last_paid: '2026-12-03', payments: 1 });
  });

  it('validates the Stripe link: cus_… or an email', () => {
    expect(isStripeCustomer('cus_ABC123456')).toBe(true);
    expect(isStripeCustomer('pay@casalimpia.com.py')).toBe(true);
    expect(isStripeCustomer('casalimpia')).toBe(false);
    const ok = validateItem({ customer: 'A', product_type: 'Partner ad', amount_usd: 49, billing: 'monthly', start_date: '2026-12-03', stripe_customer: 'cus_ABC123456' });
    expect(ok.errors).toEqual([]);
    expect(ok.row.stripe_customer).toBe('cus_ABC123456');
    expect(validateItem({ customer: 'A', product_type: 'Partner ad', amount_usd: 49, billing: 'monthly', start_date: '2026-12-03', stripe_customer: 'nope' }).errors).toEqual(['stripe_customer']);
    expect('stripe_customer' in validateItem({ customer: 'A', product_type: 'Partner ad', amount_usd: 49, billing: 'monthly', start_date: '2026-12-03' }).row).toBe(false);
  });

  it('sync: adds each new charge once, by email or cus_ id; nothing without a key', async () => {
    const tables = { revenue_items: [{ ...PLAN, stripe_customer: 'pay@casalimpia.com.py' }] };
    const db = {
      select: async (t, q) => (q.includes('stripe_customer=not.is.null') ? tables[t].filter((r) => r.stripe_customer && r.status !== 'cancelled') : tables[t].filter((r) => r.stripe_ref)),
      insert: async (t, rows) => { tables[t].push(...rows); return rows; },
    };
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      const body = url.includes('/customers?') ? { data: [{ id: 'cus_ABC123456' }] }
        : { data: [charge('ch_1', '2026-12-03'), charge('ch_f', '2026-12-04', 4900, { status: 'failed' })], has_more: false };
      return { ok: true, json: async () => body };
    };
    expect(await syncStripePayments(db, { key: null, fetchImpl })).toMatchObject({ configured: false });
    const r1 = await syncStripePayments(db, { key: 'rk_test', fetchImpl });
    expect(r1).toMatchObject({ configured: true, plans: 1, added: 1 });
    expect(calls[0]).toContain('/customers?email=pay%40casalimpia.com.py');
    expect(calls[1]).toContain('/charges?customer=cus_ABC123456');
    const r2 = await syncStripePayments(db, { key: 'rk_test', fetchImpl });
    expect(r2.added).toBe(0);
    expect(tables.revenue_items.filter((r) => r.stripe_ref === 'ch_1')).toHaveLength(1);
  });
});

describe('next renewal', async () => {
  const { nextRenewal } = await import('../lib/earnings.js');
  it('a running monthly entry renews on the same day next month; one-time / ended / cancelled have none', () => {
    const NOW2 = new Date('2026-12-06T12:00:00Z');
    expect(nextRenewal({ billing: 'monthly', start: '2026-12-03', status: 'paid' }, NOW2)).toBe('2027-01-03');
    expect(nextRenewal({ billing: 'monthly', start: '2026-10-31', status: 'paid' }, NOW2)).toBe('2026-12-31');
    expect(nextRenewal({ billing: 'one_time', start: '2026-12-03', status: 'paid' }, NOW2)).toBeNull();
    expect(nextRenewal({ billing: 'monthly', start: '2026-12-03', end: '2027-03-03', status: 'paid' }, NOW2)).toBeNull();
    expect(nextRenewal({ billing: 'monthly', start: '2026-12-03', status: 'cancelled' }, NOW2)).toBeNull();
  });
});

// owner 2026-12-06: the list shows the Stripe payments, not the linked plan; one Stripe account
// (the websites' STRIPE_SECRET_KEY) for every country.
import { isStripePlan } from '../lib/earnings.js';
import { stripeKey, stripeConfigured } from '../lib/stripeRevenue.js';
describe('read-only Earnings list + shared Stripe key', () => {
  it('a Stripe-linked plan is hidden; its payments and unlinked entries are not', () => {
    expect(isStripePlan(PLAN)).toBe(true);
    expect(isStripePlan({ ...PLAN, stripe_customer: null })).toBe(false);
    expect(isStripePlan({ ...PLAN, id: 'x', billing: 'one_time', stripe_customer: null, stripe_ref: 'ch_1', parent_id: 'p1' })).toBe(false);
    expect(isStripePlan({ source: 'auto', stripe_customer: 'cus_1' })).toBe(false);
  });
  it('STRIPE_REVENUE_KEY first, else STRIPE_SECRET_KEY', () => {
    expect(stripeKey({ STRIPE_REVENUE_KEY: 'rk_a', STRIPE_SECRET_KEY: 'sk_b' })).toBe('rk_a');
    expect(stripeKey({ STRIPE_SECRET_KEY: 'sk_b' })).toBe('sk_b');
    expect(stripeConfigured({})).toBe(false);
    expect(stripeConfigured({ STRIPE_SECRET_KEY: 'sk_b' })).toBe(true);
  });
});
