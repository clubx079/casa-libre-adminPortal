// Revenue sources (owner 2026-12-05): every source listed, Partner ads per company.
import { describe, it, expect } from 'vitest';
import { revenueSources, sourceOf, SOURCES } from '../lib/earnings.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const auto = (id, type, pkg, amount, status, start) => ({ source: 'auto', id, customer: 'Seller', product_type: type, package: pkg, amount_usd: amount, billing: 'one_time', start, status });
const manual = (id, type, amount, billing, status, start, extra = {}) => ({ source: 'manual', id, customer: 'X', product_type: type, package: null, amount_usd: amount, billing, start, end: null, status, ...extra });

describe('revenueSources', () => {
  it('lists every source even at US$0, in a fixed order', () => {
    const s = revenueSources([], [], null, NOW);
    expect(s.map((x) => x.label)).toEqual(SOURCES.map((x) => x.label));
    expect(s.every((x) => x.revenue === 0 && x.sales === 0)).toBe(true);
    expect(s.find((x) => x.key === 'ads').lines).toEqual([]);
  });

  it('card checkouts go to their source; an unfinished checkout still shows the price', () => {
    const rows = [
      auto('a', 'Featured listing', 'Verified', 5, 'paid', '2026-11-10T10:00:00Z'),
      auto('b', 'Featured listing', 'Home page', 20, 'abandoned', '2026-11-11T10:00:00Z'),
      auto('c', 'Paid listing', 'Extra listing', 5.8, 'paid', '2026-11-12T10:00:00Z'),
      auto('d', 'Paid listing', 'Extra listing', 5.8, 'paid', '2026-11-13T10:00:00Z'),
    ];
    const s = Object.fromEntries(revenueSources(rows, [], null, NOW).map((x) => [x.key, x]));
    expect(s.verified).toMatchObject({ revenue: 5, sales: 1, price: 5 });
    expect(s.home).toMatchObject({ revenue: 0, sales: 0, price: 20 });
    expect(s.extra).toMatchObject({ revenue: 11.6, sales: 2, price: 5.8 });
  });

  it('partner ads: one line per ad with its fee, monthly or one-time; an ad without a fee shows empty', () => {
    const ads = [{ id: 'ad1', advertiser: 'CasaLimpia', name: 'Gran Asunción', status: 'active' }, { id: 'ad2', advertiser: 'Mudanzas Ya', name: 'Luque', status: 'paused' }];
    const rows = [
      manual('m1', 'Partner ad', 150, 'monthly', 'paid', '2026-10-01', { ad_campaign_id: 'ad1', customer: 'CasaLimpia' }),
      manual('m2', 'Partner ad', 80, 'one_time', 'pending', '2026-12-01', { customer: 'Pinturas SA' }),
    ];
    const ads0 = revenueSources(rows, ads, null, NOW).find((x) => x.key === 'ads');
    expect(ads0.lines).toHaveLength(3);
    const [cl, my, loose] = ads0.lines;
    expect(cl).toMatchObject({ company: 'CasaLimpia', ad: 'Gran Asunción', amount: 150, billing: 'monthly', status: 'paid', revenue: 450 });   // Oct, Nov, Dec
    expect(my).toMatchObject({ company: 'Mudanzas Ya', adStatus: 'paused', amount: null, entries: 0 });
    expect(loose).toMatchObject({ company: 'Pinturas SA', ad: null, amount: 80, billing: 'one_time', owed: 80 });
    expect(ads0.revenue).toBe(450);
    expect(ads0.owed).toBe(80);
  });

  it('manual types map to their source; custom types fall into Other', () => {
    expect(sourceOf(manual('x', 'Developer package', 1, 'one_time', 'paid', '2026-01-01'))).toBe('dev');
    expect(sourceOf(manual('x', 'Bulk portfolio', 1, 'one_time', 'paid', '2026-01-01'))).toBe('bulk');
    expect(sourceOf(manual('x', 'Pro subscription', 1, 'monthly', 'paid', '2026-01-01'))).toBe('pro');
    expect(sourceOf(manual('x', 'Sponsorship', 1, 'one_time', 'paid', '2026-01-01'))).toBe('other');
    expect(sourceOf(auto('x', 'Featured listing', 'Renewal', 5, 'paid', '2026-01-01'))).toBe('renewal');
  });

  it('the period limits revenue, not the list', () => {
    const rows = [auto('a', 'Featured listing', 'Verified', 5, 'paid', '2025-01-10T10:00:00Z')];
    const range = { from: '2026-01-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' };
    const v = revenueSources(rows, [], range, NOW).find((x) => x.key === 'verified');
    expect(v).toMatchObject({ revenue: 0, sales: 0, price: 5, entries: 1 });
  });
});
