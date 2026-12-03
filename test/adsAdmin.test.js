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
    expect(s.ads.find((x) => x.id === 'gone').name).toBe('(deleted ad)');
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
    const buyer = 'L:/wt-partner-ad/lib/ads/core.js';
    if (!fs.existsSync(buyer)) return;
    const strip = (s) => s.replace(/\r/g, '').split('\n').filter((l) => !l.startsWith('// COPY of') && !l.startsWith('// whether an ad is showing')).join('\n');
    expect(strip(fs.readFileSync('lib/adsCore.js', 'utf8'))).toBe(strip(fs.readFileSync(buyer, 'utf8')));
  });
});
