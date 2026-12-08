// Ads → Settings / Performance helpers (lib/adsAdmin.js) and the copied website rules (lib/adsCore.js).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { validateAd, cleanAreas, formModes, whereText, whenText, statusNow, summarizeStats, areaOptions, waUrl } from '../lib/adsAdmin';
import { pickAd } from '../lib/adsCore';
import { pageKeyForPath, canOpenPath } from '../lib/adminPages';

const good = { advertiser: 'CasaLimpia', name: 'Mudanzas', title: '¿Te mudás?', link_url: '/casa-limpia', placements: ['sidebar', 'mobile'], status: 'active' };
const TZ = 'America/Asuncion';
const WED_1530 = Date.parse('2026-12-02T18:30:00Z');

describe('validateAd', () => {
  it('accepts a minimal ad and cleans it', () => {
    const { row, errors } = validateAd({ ...good, priority: '7.6', title: '  ¿Te   mudás?  ' });
    expect(errors).toEqual([]);
    expect(row).toMatchObject({ status: 'active', priority: 8, target_mode: 'all', target_areas: [], days_of_week: [], hour_from: null, hour_to: null, starts_on: null, ends_on: null, title: '¿Te mudás?' });
  });
  it('flags missing fields and bad links', () => {
    expect(validateAd({}).errors).toEqual(expect.arrayContaining(['name', 'advertiser', 'title', 'link_url', 'placements']));
    expect(validateAd({ ...good, link_url: '', whatsapp_url: '0972 993 999' }).errors).toEqual([]);   // WhatsApp-only ad is fine
    expect(validateAd({ ...good, whatsapp_url: 'https://evil.com/x' }).errors).toContain('whatsapp_url');
    expect(validateAd({ ...good, link_url: 'javascript:alert(1)' }).errors).toContain('link_url');
    expect(validateAd({ ...good, link_url: 'https://casalimpia.com.py/x' }).errors).toEqual([]);
    expect(validateAd({ ...good, image_url: 'ftp://x' }).errors).toContain('image_url');
  });
  it('areas mode needs at least one area; all mode drops them', () => {
    expect(validateAd({ ...good, target_mode: 'areas', target_areas: [] }).errors).toContain('target_areas');
    expect(validateAd({ ...good, target_mode: 'areas', target_areas: [{ city: 'Asunción', barrio: 'Villa Morra' }] }).errors).toEqual([]);
    expect(validateAd({ ...good, target_mode: 'all', target_areas: [{ city: 'Asunción' }] }).row.target_areas).toEqual([]);
  });
  it('days: some needs a day, all seven = every day', () => {
    expect(validateAd({ ...good, days_mode: 'some', days_of_week: [] }).errors).toContain('days_of_week');
    expect(validateAd({ ...good, days_mode: 'some', days_of_week: [5, '1', 9, 1] }).row.days_of_week).toEqual([1, 5]);
    expect(validateAd({ ...good, days_mode: 'some', days_of_week: [0, 1, 2, 3, 4, 5, 6] }).row.days_of_week).toEqual([]);
    expect(validateAd({ ...good, days_mode: 'all', days_of_week: [1] }).row.days_of_week).toEqual([]);
  });
  it('hours and dates', () => {
    expect(validateAd({ ...good, hours_mode: 'some', hour_from: 8, hour_to: 8 }).errors).toContain('hours');
    expect(validateAd({ ...good, hours_mode: 'some', hour_from: 22, hour_to: 6 }).row).toMatchObject({ hour_from: 22, hour_to: 6 });
    expect(validateAd({ ...good, hours_mode: 'all', hour_from: 8, hour_to: 20 }).row).toMatchObject({ hour_from: null, hour_to: null });
    expect(validateAd({ ...good, dates_mode: 'range', starts_on: '2026-12-10', ends_on: '2026-12-01' }).errors).toContain('dates');
    expect(validateAd({ ...good, dates_mode: 'range' }).errors).toContain('dates');
    expect(validateAd({ ...good, dates_mode: 'always', starts_on: '2026-12-10' }).row.starts_on).toBeNull();
  });
  it('cleanAreas de-duplicates ignoring accents and case', () => {
    expect(cleanAreas([{ city: 'Asunción', barrio: 'Villa Morra' }, { city: 'asuncion', barrio: 'VILLA MORRA' }, {}, { city: 'Luque' }])).toEqual([{ city: 'Asunción', barrio: 'Villa Morra' }, { city: 'Luque', barrio: '' }]);
  });
});

describe('WhatsApp button', () => {
  it('number or wa.me link → https://wa.me link; local 0 → country code', () => {
    expect(waUrl('0972 993 999')).toBe('https://wa.me/595972993999');
    expect(waUrl('+595 972 993 999')).toBe('https://wa.me/595972993999');
    expect(waUrl('0712 3456', '591')).toBe('https://wa.me/5917123456');
    expect(waUrl('wa.me/595972993999?text=Hola')).toBe('https://wa.me/595972993999?text=Hola');
    const cl = 'https://wa.me/595972993999?text=Hola%20Casa%20Limpia%2C%20los%20encontr%C3%A9%20en%20Casa-Libre%20y%20quiero%20consultar%20por%20una%20limpieza';
    expect(waUrl(cl)).toBe(cl);
    expect(waUrl('https://evil.com')).toBe('bad');
    expect(waUrl('')).toBeNull();
    expect(validateAd({ ...good, whatsapp_url: '0712 3456' }, { country: 'bo' }).row.whatsapp_url).toBe('https://wa.me/5917123456');
  });
  it('clicks are split by button', () => {
    const s = summarizeStats([
      { ad_id: 'a', day: '2026-12-03', kind: 'click', target: 'whatsapp', events: 3, visitors: 3 },
      { ad_id: 'a', day: '2026-12-03', kind: 'click', target: 'site', events: 1, visitors: 1 },
      { ad_id: 'a', day: '2026-12-03', kind: 'click', target: '', events: 2, visitors: 2 },
    ], [{ id: 'a', name: 'A', advertiser: 'X', status: 'active' }]);
    expect(s.totals).toMatchObject({ clicks: 6, waClicks: 3, siteClicks: 1, waPeople: 3, sitePeople: 1 });
    expect(s.ads[0]).toMatchObject({ waClicks: 3, siteClicks: 1 });
  });
});

describe('texts and status', () => {
  it('formModes reads a stored row', () => {
    expect(formModes({ days_of_week: [1], hour_from: 8, hour_to: 20, starts_on: '2026-12-01' })).toEqual({ days_mode: 'some', hours_mode: 'some', dates_mode: 'range' });
    expect(formModes({})).toEqual({ days_mode: 'all', hours_mode: 'all', dates_mode: 'always' });
  });
  it('whereText / whenText', () => {
    expect(whereText({ placements: ['sidebar', 'mobile'], target_mode: 'all' })).toBe('All listings · Desktop + Phones');
    expect(whereText({ placements: ['mobile'], target_mode: 'areas', target_areas: [{ city: 'Asunción', barrio: 'Villa Morra' }, { city: 'Luque', barrio: '' }] })).toBe('2 areas: Villa Morra (Asunción), all of Luque · Phones');
    expect(whenText({ days_of_week: [], hour_from: null, hour_to: null })).toBe('Every day · all day · no end date');
    expect(whenText({ days_of_week: [5, 1], hour_from: 8, hour_to: 20, starts_on: '2026-12-01', ends_on: '2026-12-31' })).toBe('Mon, Fri · 08:00–20:00 · 1 Dec 2026 → 31 Dec 2026');
  });
  it('statusNow explains why an ad is or isn\'t on', () => {
    const on = { ...good, days_of_week: [], status: 'active' };
    expect(statusNow(on, { now: WED_1530, tz: TZ }).label).toBe('Showing now');
    expect(statusNow({ ...on, status: 'paused' }, { now: WED_1530, tz: TZ }).label).toBe('Paused');
    expect(statusNow({ ...on, starts_on: '2026-12-10' }, { now: WED_1530, tz: TZ }).label).toBe('Starts 10 Dec 2026');
    expect(statusNow({ ...on, ends_on: '2026-12-01' }, { now: WED_1530, tz: TZ }).label).toBe('Ended');
    expect(statusNow({ ...on, days_of_week: [0, 6] }, { now: WED_1530, tz: TZ }).label).toBe('Not on Wed');
    expect(statusNow({ ...on, hour_from: 18, hour_to: 22 }, { now: WED_1530, tz: TZ }).label).toBe('Outside hours (18:00–22:00)');
  });
  it('a saved row is served by the website rules', () => {
    const { row } = validateAd({ ...good, target_mode: 'areas', target_areas: [{ city: 'Asunción', barrio: 'Villa Morra' }] });
    const ad = { ...row, id: 'x' };
    expect(pickAd([ad], { placement: 'sidebar', listing: { id: '1', city: 'Asuncion', barrio: 'villa morra' }, now: WED_1530, tz: TZ })?.id).toBe('x');
    expect(pickAd([ad], { placement: 'sidebar', listing: { id: '1', city: 'Asunción', barrio: 'Recoleta' }, now: WED_1530, tz: TZ })).toBeNull();
  });
});

describe('summarizeStats / areaOptions', () => {
  it('adds up views, clicks, rates, per ad / day / area / placement', () => {
    const rows = [
      { ad_id: 'a', day: '2026-12-01', kind: 'view', placement: 'sidebar', city: 'Asunción', barrio: 'Villa Morra', events: 10, visitors: 8 },
      { ad_id: 'a', day: '2026-12-02', kind: 'view', placement: 'mobile', city: 'Asunción', barrio: 'Villa Morra', events: 10, visitors: 9 },
      { ad_id: 'a', day: '2026-12-02', kind: 'click', placement: 'mobile', city: 'Asunción', barrio: 'Villa Morra', events: 2, visitors: 2 },
      { ad_id: 'gone', day: '2026-12-02', kind: 'view', placement: 'mobile', city: 'Luque', barrio: '', events: 5, visitors: 5 },
    ];
    const s = summarizeStats(rows, [{ id: 'a', name: 'A', advertiser: 'Acme', status: 'active' }, { id: 'b', name: 'B', advertiser: 'Acme', status: 'paused' }]);
    expect(s.totals).toMatchObject({ views: 25, clicks: 2, viewers: 22 });
    expect(s.totals.ctr).toBeCloseTo(0.08);
    expect(s.ads.map((x) => [x.id, x.views, x.clicks])).toEqual([['a', 20, 2], ['gone', 5, 0], ['b', 0, 0]]);
    expect(s.ads.find((x) => x.id === 'a').lastDay).toBe('2026-12-02');
    expect(s.ads.find((x) => x.id === 'gone').name).toBe('(deleted placement)');
    expect(s.days.map((d) => [d.day, d.views, d.clicks])).toEqual([['2026-12-01', 10, 0], ['2026-12-02', 15, 2]]);
    expect(s.areas[0]).toMatchObject({ barrio: 'Villa Morra', views: 20, clicks: 2 });
    expect(s.placements.map((p) => p.placement)).toEqual(['mobile', 'sidebar']);
    expect(s.advertisers).toEqual(['Acme']);
  });
  it('areaOptions groups listings by city + neighbourhood', () => {
    const out = areaOptions([{ city: 'Asunción', neighborhood: 'Villa Morra' }, { city: 'Asunción', neighborhood: 'villa morra' }, { city: 'Asunción', neighborhood: 'Recoleta' }, { city: null }, { city: 'Luque', neighborhood: null }]);
    expect(out).toEqual([{ city: 'Asunción', barrio: 'Villa Morra', listings: 2 }, { city: 'Asunción', barrio: 'Recoleta', listings: 1 }, { city: 'Luque', barrio: '', listings: 1 }]);
  });
});

describe('page access', () => {
  it('/ads and /ads/settings are the "ads" page', () => {
    expect(pageKeyForPath('/ads')).toBe('ads');
    expect(pageKeyForPath('/ads/settings')).toBe('ads');
    const sales = { role: 'admin', access: { preset: 'sales' } };
    expect(canOpenPath(sales, '/ads/settings')).toBe(false);
    expect(canOpenPath(sales, '/api/ads/stats')).toBe(false);
    expect(canOpenPath({ role: 'admin', access: { preset: 'custom', pages: ['ads'] } }, '/api/ads/upload')).toBe(true);
  });
  it('the copied website rules match the buyer portal file when it is next to this repo', () => {
    const buyer = 'L:/wt-ads-live-buyer/lib/ads/core.js';   // the website worktree that ships to main
    if (!fs.existsSync(buyer)) return;
    const strip = (s) => s.replace(/\r/g, '').split('\n').filter((l) => !l.startsWith('// COPY of') && !l.startsWith('// whether an ad is showing')).join('\n');
    expect(strip(fs.readFileSync('lib/adsCore.js', 'utf8'))).toBe(strip(fs.readFileSync(buyer, 'utf8')));
  });
});

// ── advertiser / ad page (summarizeAdvertiser), reach, cancel ──
import { advertiserSlug, summarizeAdvertiser, clickLogCsv, reachCount, DAYPARTS } from '../lib/adsAdmin.js';

describe('advertiser page', () => {
  const AD = { id: 'ad-1', name: 'CasaLimpia — 7 cities', advertiser: 'CasaLimpia', status: 'active' };
  const U = '11111111-2222-4333-8444-555555555555';
  // 2026-12-01 is a Tuesday; 10:15 UTC = 07:15 in Asunción (UTC-3)
  const ev = (o) => ({ id: Math.random(), ad_id: 'ad-1', kind: 'view', placement: 'mobile', property_id: 'p1', city: 'Asunción', barrio: 'Villa Morra', visitor_hash: 'h1', created_at: '2026-12-01T10:15:00Z', ...o });
  const events = [
    ev({}),
    ev({ kind: 'click', target: 'whatsapp', ip: '181.1.1.1', visitor_country: 'PY', visitor_city: 'Luque', device: 'Android', user_id: U }),
    ev({ kind: 'click', target: 'site', ip: '181.1.1.1', visitor_country: 'PY', visitor_city: 'Luque', device: 'Android', user_id: U, created_at: '2026-12-02T23:30:00Z' }),
    ev({ property_id: 'p2', city: 'Luque', barrio: '', visitor_hash: 'h2', ip: '8.8.8.8', visitor_country: 'AR', device: 'iPhone', placement: 'app' }),
  ];
  const s = summarizeAdvertiser(events, {
    ads: [AD], props: [{ id: 'p1', title: 'Depto en Villa Morra', city: 'Asunción', neighborhood: 'Villa Morra' }],
    users: [{ id: U, full_name: 'Ana', email: 'ana@x.com', phone: '+595981000000' }],
    since: '2026-12-01', now: Date.parse('2026-12-03T15:00:00Z'), tz: 'America/Asuncion',
  });

  it('slugs advertiser names', () => {
    expect(advertiserSlug('CasaLimpia')).toBe('casalimpia');
    expect(advertiserSlug('  Mudanzas Ñandú S.A. ')).toBe('mudanzas-nandu-s-a');
    expect(advertiserSlug('')).toBe('advertiser');
  });

  it('totals: views, clicks per button, people, signed-in', () => {
    expect(s.totals).toMatchObject({ views: 2, clicks: 2, wa: 1, site: 1, waPeople: 1, sitePeople: 1, signedIn: 1, people: 3, withIp: 3, events: 4 });
    expect(s.totals.ctr).toBe(1);
  });

  it('every local day of the range, hours and weekday x hour in local time', () => {
    expect(s.days.map((d) => d.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(s.days[0]).toMatchObject({ views: 2, wa: 1, site: 0 });
    expect(s.days[1]).toMatchObject({ site: 1 });                  // 23:30 UTC = 20:30 local, same day
    expect(s.hours[7]).toMatchObject({ views: 2, wa: 1, clicks: 1 });
    expect(s.hours[20]).toMatchObject({ site: 1 });
    expect(s.heat[2][7]).toMatchObject({ views: 2, clicks: 1, people: 3 });   // Tuesday 07h
    expect(s.heat[3][20]).toMatchObject({ clicks: 1, people: 1 });            // Wednesday 20h
    expect(s.dayparts.find((d) => d.key === 'early')).toMatchObject({ views: 2, wa: 1, clicks: 1 });
    expect(s.dayparts.find((d) => d.key === 'evening')).toMatchObject({ site: 1 });
    expect(DAYPARTS.flatMap((d) => d.hours).sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, i) => i));
  });

  it('listings, neighbourhoods, visitor places, devices, IPs and accounts', () => {
    expect(s.listings[0]).toMatchObject({ id: 'p1', title: 'Depto en Villa Morra', barrio: 'Villa Morra', views: 1, wa: 1, site: 1 });
    expect(s.areas[0]).toMatchObject({ city: 'Asunción', barrio: 'Villa Morra', clicks: 2 });
    expect(s.cities.map((c) => c.city)).toEqual(['Asunción', 'Luque']);
    expect(s.visitorPlaces.find((p) => p.city === 'Luque')).toMatchObject({ country: 'PY', people: 1, clicks: 2 });
    expect(s.visitorCountries.map((c) => c.country)).toContain('AR');
    expect(s.devices.find((d) => d.device === 'Android').people).toBe(1);
    expect(s.placements.find((p) => p.placement === 'app').views).toBe(1);
    expect(s.ips[0]).toMatchObject({ ip: '181.1.1.1', wa: 1, site: 1 });
    expect(s.ips[0].users[0]).toMatchObject({ name: 'Ana', email: 'ana@x.com' });
    expect(s.accounts[0]).toMatchObject({ wa: 1, site: 1, ips: ['181.1.1.1'] });
    expect(s.perAd[0]).toMatchObject({ id: 'ad-1', name: AD.name, clicks: 2 });
  });

  it('click log + CSV', () => {
    expect(s.log).toHaveLength(2);
    expect(s.log[0]).toMatchObject({ target: 'whatsapp', ip: '181.1.1.1', city: 'Luque', user: { name: 'Ana' }, listing: { id: 'p1', barrio: 'Villa Morra' } });
    const csv = clickLogCsv(s.log).split('\n');
    expect(csv[0]).toContain('time_utc,button,source,where,device,ip');
    expect(csv[1]).toContain('WhatsApp,Website,Phones,Android,181.1.1.1,PY,,Luque,Ana,ana@x.com,+595981000000,p1,Depto en Villa Morra');
  });
});

describe('reach + cancel', () => {
  const areas = [{ city: 'Asunción', barrio: 'Villa Morra', listings: 5 }, { city: 'Asuncion', barrio: '', listings: 2 }, { city: 'Luque', barrio: 'Centro', listings: 3 }, { city: 'Luque', barrio: 'Otro', listings: 9 }];
  it('counts the listings an ad reaches', () => {
    expect(reachCount({ target_mode: 'all' }, areas)).toMatchObject({ listings: 19, total: 19 });
    const r = reachCount({ target_mode: 'areas', target_areas: [{ city: 'Asunción', barrio: '' }, { city: 'Luque', barrio: 'centro' }] }, areas);
    expect(r).toMatchObject({ listings: 10, total: 19 });
    expect(r.perArea.map((a) => a.listings)).toEqual([7, 3]);
    expect(reachCount({ target_mode: 'areas', target_areas: [{ city: 'Encarnación', barrio: '' }] }, areas).listings).toBe(0);
  });
  it('a cancelled ad stays cancelled and says so', () => {
    expect(statusNow({ status: 'cancelled' }).label).toBe('Cancelled');
    expect(validateAd({ name: 'n', advertiser: 'a', title: 't', link_url: 'https://x.com', placements: ['sidebar'], status: 'cancelled' }).row.status).toBe('cancelled');
  });
});

describe('website vs mobile app', () => {
  it('splits views, clicks, people and accounts by source', async () => {
    const { sourceSplit, summarizeAdvertiser } = await import('../lib/adsAdmin.js');
    const U = '11111111-2222-4333-8444-555555555555';
    const e = (o) => ({ ad_id: 'a', kind: 'view', visitor_hash: 'h', created_at: '2026-12-01T15:00:00Z', ...o });
    const evs = [e({ placement: 'sidebar' }), e({ placement: 'mobile', visitor_hash: 'h2' }), e({ placement: null, visitor_hash: 'h3' }),
      e({ placement: 'app', ip: '1.1.1.1', device: 'iPhone' }), e({ placement: 'app', kind: 'click', target: 'whatsapp', ip: '1.1.1.1', device: 'iPhone', user_id: U }),
      e({ placement: 'mobile', kind: 'click', target: 'site', visitor_hash: 'h2' })];
    const s = sourceSplit(evs);
    expect(s.web).toMatchObject({ views: 3, clicks: 1, site: 1, wa: 0, people: 3, sitePeople: 1, signedIn: 0 });
    expect(s.app).toMatchObject({ views: 1, clicks: 1, wa: 1, people: 2, waPeople: 1, signedIn: 1, ctr: 1 });
    const sum = summarizeAdvertiser(evs, { since: '2026-12-01', now: Date.parse('2026-12-01T20:00:00Z') });
    expect(sum.days[0]).toMatchObject({ webViews: 3, appViews: 1, webClicks: 1, appClicks: 1 });
    expect(sum.log.map((r) => r.source).sort()).toEqual(['app', 'web']);
  });
});

// Owner rule 2026-12-04: our own team's visits (Pakistan) never count in ad analytics.
import { keepEvent, dailyRows } from '../lib/adsAdmin.js';
describe('ads analytics leave out Pakistan (our team)', () => {
  const ev = (o) => ({ ad_id: 'a1', kind: 'view', placement: 'mobile', city: 'Luque', barrio: '', target: null, visitor_hash: 'h1', created_at: '2026-12-04T15:00:00Z', ...o });
  it('keepEvent drops PK only (unknown country stays)', () => {
    expect(keepEvent(ev({ visitor_country: 'PK' }))).toBe(false);
    expect(keepEvent(ev({ visitor_country: 'pk' }))).toBe(false);
    expect(keepEvent(ev({ visitor_country: 'PY' }))).toBe(true);
    expect(keepEvent(ev({ visitor_country: null }))).toBe(true);
    expect(keepEvent(ev({}))).toBe(true);
  });
  it('dailyRows matches the ad_stats_daily view shape and counts', () => {
    const rows = dailyRows([
      ev({}), ev({ visitor_hash: 'h2' }), ev({}),
      ev({ kind: 'click', target: 'whatsapp' }),
      ev({ created_at: '2026-12-03T10:00:00Z' }),
    ]);
    const today = rows.find((r) => r.day === '2026-12-04' && r.kind === 'view');
    expect(today).toEqual({ ad_id: 'a1', day: '2026-12-04', kind: 'view', placement: 'mobile', city: 'Luque', barrio: '', target: '', events: 3, visitors: 2 });
    expect(rows.find((r) => r.kind === 'click')).toMatchObject({ target: 'whatsapp', events: 1, visitors: 1 });
    expect(rows).toHaveLength(3);
  });
  it('end to end: PK views do not reach the Performance totals', () => {
    const events = [ev({ visitor_country: 'PY' }), ev({ visitor_country: 'PK', visitor_hash: 'us' }), ev({ kind: 'click', target: 'site', visitor_country: 'PK', visitor_hash: 'us' })];
    const s = summarizeStats(dailyRows(events.filter(keepEvent)), [{ id: 'a1', name: 'CL', advertiser: 'CasaLimpia', status: 'active' }]);
    expect(s.totals.views).toBe(1);
    expect(s.totals.clicks).toBe(0);
  });
  it('both data reads apply the filter', () => {
    const src = fs.readFileSync(new URL('../lib/adsData.js', import.meta.url), 'utf8');
    expect(src).toMatch(/dailyRows\(events\.filter\(keepEvent\)\)/);
    expect(src).toMatch(/events = events\.filter\(keepEvent\);/);
  });
});

// Email campaign clicks on an advertiser's link (buyer /e/…, placement 'email').
import { sourceOf as srcOf, sourceSplit as split, SOURCES as SRCS } from '../lib/adsAdmin.js';
describe('ads: email campaign source', () => {
  it('placement email is its own source, clicks only', () => {
    expect(srcOf({ placement: 'email' })).toBe('email');
    expect(srcOf({ placement: 'app' })).toBe('app');
    expect(srcOf({ placement: 'mobile' })).toBe('web');
    expect(SRCS.email).toBe('Email campaign');
    const s = split([
      { kind: 'view', placement: 'mobile', ip: '1' },
      { kind: 'click', target: 'site', placement: 'email', ip: '2' },
      { kind: 'click', target: 'site', placement: 'email', ip: '2' },
    ]);
    expect(s.email).toMatchObject({ clicks: 2, site: 2, sitePeople: 1, views: 0 });
    expect(s.web).toMatchObject({ views: 1, clicks: 0 });
  });
});

describe('ad reach — messy place fields (2026-12-05, CasaLimpia on Asunción listings)', () => {
  it('counts barrio-as-city Asunción listings, "Barrio, City" and D.C. under Asunción', async () => {
    const { placeOfRow, areaOptions, reachCount } = await import('../lib/adsAdmin.js');
    expect(placeOfRow({ city: 'Recoleta', province: 'Asunción' })).toEqual({ city: 'Asunción', barrio: 'Recoleta' });
    expect(placeOfRow({ city: 'Mburucuyá, Asunción' })).toEqual({ city: 'Asunción', barrio: 'Mburucuyá' });
    expect(placeOfRow({ city: 'Asunción D.c' })).toEqual({ city: 'Asunción', barrio: '' });
    expect(placeOfRow({ city: 'Luque', province: 'Central' })).toEqual({ city: 'Luque', barrio: '' });
    const areas = areaOptions([{ city: 'Asunción' }, { city: 'Recoleta', province: 'Asunción' }, { city: 'Villa Morra', province: 'Asunción', neighborhood: 'Villa Morra' }, { city: 'Luque', province: 'Central' }, { city: 'Encarnación', province: 'Itapúa' }]);
    const r = reachCount({ target_mode: 'areas', target_areas: [{ city: 'Asunción', barrio: '' }, { city: 'Luque', barrio: '' }] }, areas);
    expect(r.listings).toBe(4);
    expect(r.total).toBe(5);
  });
});
