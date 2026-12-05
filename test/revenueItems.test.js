// Earnings API (lib/revenueItems.js): the ledger load, manual revenue create / edit / cancel /
// delete with validation, page access, and a country DB without migration 018.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const AD = 'f0236109-0000-4000-8000-000000000001';
const ITEM = 'a1111111-0000-4000-8000-000000000001';
const h = vi.hoisted(() => {
  const st = { session: { role: 'superadmin', email: 'owner@x.com' }, missing: false, items: [], ads: [], payments: [], calls: [] };
  const missingErr = () => Object.assign(new Error('relation "public.revenue_items" does not exist'), { code: '42P01' });
  st.db = {
    select: async (table, q) => {
      st.calls.push(['select', table, q]);
      if (table === 'revenue_items') {
        if (st.missing) throw missingErr();
        const id = /id=eq\.([^&]+)/.exec(q)?.[1];
        return id ? st.items.filter((i) => i.id === id) : st.items;
      }
      if (table === 'ad_campaigns') {
        const id = /id=eq\.([^&]+)/.exec(q)?.[1];
        return id ? st.ads.filter((a) => a.id === id) : st.ads;
      }
      if (table === 'payments') return st.payments;
      if (table === 'users') return [{ id: 'u1', email: 'seller@x.com', full_name: 'Seller One' }];
      if (table === 'properties') return [{ id: 'p1', property_type: 'Casa', neighborhood: 'Villa Morra' }];
      return [];
    },
    insert: async (table, rows) => {
      st.calls.push(['insert', table, rows]);
      if (st.missing) throw missingErr();
      const row = { id: ITEM, ...rows[0] }; st.items.push(row); return [row];
    },
    update: async (table, filter, patch) => {
      st.calls.push(['update', table, filter, patch]);
      const id = filter.replace('id=eq.', '');
      const i = st.items.findIndex((x) => x.id === id);
      if (i < 0) return [];
      st.items[i] = { ...st.items[i], ...patch }; return [st.items[i]];
    },
    remove: async (table, filter) => { st.calls.push(['remove', table, filter]); st.items = st.items.filter((x) => `id=eq.${x.id}` !== filter); return null; },
  };
  return st;
});
vi.mock('server-only', () => ({}));
vi.mock('../lib/auth', () => ({ getSession: () => h.session }));
vi.mock('../lib/adminCountry', () => ({ activeCountry: () => 'py', DEFAULT_COUNTRY: 'py' }));
vi.mock('../lib/db', () => ({ dbFor: () => h.db }));

const { revenueRoute, createItem, updateItem, deleteItem, loadLedger } = await import('../lib/revenueItems.js');
const req = (method, body) => new Request('http://x/api/earnings/items', { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const POST = revenueRoute(({ country, body, by }) => createItem(country, body, by));
const PATCH = revenueRoute(({ country, params, body, by }) => updateItem(country, params.id, body, by));
const DELETE = revenueRoute(({ country, params }) => deleteItem(country, params.id));
const good = { customer: 'CasaLimpia', product_type: 'Partner ad', package: 'Sidebar + mobile', amount_usd: 120, billing: 'monthly', start_date: '2026-12-01', status: 'paid' };

beforeEach(() => {
  h.session = { role: 'superadmin', email: 'owner@x.com' };
  h.missing = false; h.items = []; h.ads = [{ id: AD, name: 'Mudanzas', advertiser: 'CasaLimpia', status: 'active' }]; h.payments = []; h.calls = [];
});

describe('POST /api/earnings/items', () => {
  it('creates a validated entry in the active country, stamped with who added it', async () => {
    const res = await POST(req('POST', { ...good, ad_campaign_id: AD }));
    expect(res.status).toBe(200);
    const ins = h.calls.find((c) => c[0] === 'insert');
    expect(ins[1]).toBe('revenue_items');
    expect(ins[2][0]).toMatchObject({ customer: 'CasaLimpia', amount_usd: 120, billing: 'monthly', status: 'paid', ad_campaign_id: AD, created_by: 'owner@x.com', updated_by: 'owner@x.com' });
  });
  it('400 with the bad fields: amount must be > 0, dates, billing, status', async () => {
    const res = await POST(req('POST', { ...good, amount_usd: 0, billing: 'yearly', start_date: 'soon', status: 'maybe' }));
    expect(res.status).toBe(400);
    const j = await res.json();
    expect(j.error).toBe('invalid');
    expect(j.errors).toEqual(expect.arrayContaining(['amount_usd', 'billing', 'start_date', 'status']));
    expect(h.calls.some((c) => c[0] === 'insert')).toBe(false);
  });
  it('a linked ad must exist in this country', async () => {
    const res = await POST(req('POST', { ...good, ad_campaign_id: 'f0236109-0000-4000-8000-0000000000ff' }));
    expect(res.status).toBe(400);
    expect((await res.json()).errors).toEqual(['ad_campaign_id']);
  });
  it('401 signed out, 403 for a role without Earnings; admins with Earnings may write', async () => {
    h.session = null;
    expect((await POST(req('POST', good))).status).toBe(401);
    h.session = { role: 'admin', email: 'sales@x.com', access: { preset: 'sales' } };
    expect((await POST(req('POST', good))).status).toBe(403);
    h.session = { role: 'admin', email: 'money@x.com', access: { preset: 'custom', pages: ['earnings'] } };
    expect((await POST(req('POST', good))).status).toBe(200);
  });
  it('409 migration_pending (with the file name) when the table is missing', async () => {
    h.missing = true;
    const res = await POST(req('POST', good));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'migration_pending', migration: 'migrations/018_revenue_items.sql' });
  });
});

describe('PATCH / DELETE /api/earnings/items/<id>', () => {
  beforeEach(() => { h.items = [{ id: ITEM, ...good, end_date: null, ad_campaign_id: null, user_id: null, notes: null }]; });
  it('cancel = { status: "cancelled" } alone, the rest is kept', async () => {
    const res = await PATCH(req('PATCH', { status: 'cancelled' }), { params: { id: ITEM } });
    expect(res.status).toBe(200);
    expect(h.items[0]).toMatchObject({ status: 'cancelled', customer: 'CasaLimpia', amount_usd: 120, updated_by: 'owner@x.com' });
  });
  it('the merged entry is validated (end before start → 400)', async () => {
    const res = await PATCH(req('PATCH', { end_date: '2026-11-01' }), { params: { id: ITEM } });
    expect(res.status).toBe(400);
    expect((await res.json()).errors).toEqual(['end_date']);
  });
  it('unknown / malformed id → 404', async () => {
    expect((await PATCH(req('PATCH', { status: 'paid' }), { params: { id: 'nope' } })).status).toBe(404);
    expect((await PATCH(req('PATCH', { status: 'paid' }), { params: { id: 'b2222222-0000-4000-8000-000000000001' } })).status).toBe(404);
  });
  it('delete', async () => {
    const res = await DELETE(req('DELETE'), { params: { id: ITEM } });
    expect(res.status).toBe(200);
    expect(h.items).toEqual([]);
  });
});

describe('loadLedger', () => {
  it('payments + manual entries in one list; free ledger rows are not even read', async () => {
    h.payments = [
      { id: 'pay1', user_id: 'u1', property_id: 'p1', kind: 'highlight', plan: 'home', amount_usd: 20, status: 'succeeded', created_at: '2026-12-01T10:00:00Z', highlight_until: '2026-12-31T10:00:00Z' },
      { id: 'pay2', user_id: 'u1', property_id: null, kind: 'listing', amount_usd: 5.8, status: 'started', created_at: '2026-11-01T10:00:00Z' },
    ];
    h.items = [{ id: ITEM, ...good, ad_campaign_id: AD }];
    const out = await loadLedger('py', new Date('2026-12-05T12:00:00Z'));
    expect(out.manualReady).toBe(true);
    const payQ = h.calls.find((c) => c[1] === 'payments')[2];
    expect(payQ).toContain('kind=in.(highlight,renewal,listing,listing_extend)');
    expect(payQ).toContain('status=in.(succeeded,failed,started)');
    expect(out.rows.map((r) => [r.source, r.product_type, r.status])).toEqual([
      ['auto', 'Featured listing', 'paid'], ['manual', 'Partner ad', 'paid'], ['auto', 'Paid listing', 'abandoned'],   // newest first
    ]);
    expect(out.rows[1].ad).toBe('CasaLimpia — Mudanzas');
    expect(out.rows[0]).toMatchObject({ customer: 'Seller One', email: 'seller@x.com', listing: 'Casa · Villa Morra' });
    expect(out.ads).toEqual([{ id: AD, name: 'Mudanzas', advertiser: 'CasaLimpia', status: 'active' }]);
  });
  it('before migration 018: automatic rows only, manualReady false', async () => {
    h.missing = true;
    h.payments = [{ id: 'pay1', user_id: 'u1', kind: 'listing', amount_usd: 5.8, status: 'succeeded', created_at: '2026-12-01T10:00:00Z' }];
    const out = await loadLedger('py');
    expect(out.manualReady).toBe(false);
    expect(out.migration).toBe('migrations/018_revenue_items.sql');
    expect(out.rows).toHaveLength(1);
  });
});
