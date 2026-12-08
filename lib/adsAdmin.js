// Advertisers (admin → Advertisers: Overview / Clients / Placements; routes /ads/…) — pure helpers: form → ad_campaigns row + errors,
// plain-English "where / when / showing now" lines, and the Performance page totals.
// The website's rules live in the buyer portal's lib/ads/core.js (copied here as lib/adsCore.js).
import { PLACEMENTS, COUNTRY_TZ, localParts, inDates, onDay, inHours, norm, waHref, adHref, areaMatches } from './adsCore.js';

export { adHref, waHref };

export { PLACEMENTS, COUNTRY_TZ };
export const COUNTRY_NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
export const PLACEMENT_LABEL = { sidebar: 'Desktop — right column, under the contact card and its links', mobile: 'Phones (website + app) — under the property details: price, specs, zoning' };
export const PLACEMENT_SHORT = { sidebar: 'Desktop', mobile: 'Phones', app: 'Mobile app', email: 'Email campaign' };
export const WEEKDAYS = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['0', 'Sun']];
const DAY_NAME = Object.fromEntries(WEEKDAYS.map(([n, l]) => [Number(n), l]));

const txt = (v, n) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, n) : null; };
const intOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const goodLink = (v) => /^\/[^/\\]/.test(v) || v === '/' || /^https?:\/\/[^\s]+\.[^\s]+/i.test(v);

// WhatsApp field → a https://wa.me link. Accepts the full link (with its ?text= message), "wa.me/…",
// or just the number (0972 993 999 / +595 972 993 999 → https://wa.me/595972993999).
export function waUrl(v, prefix = '595') {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^[+\d][\d\s().-]{5,}$/.test(s)) {
    let d = s.replace(/\D/g, '');
    if (d.startsWith('0')) d = prefix + d.slice(1);
    return d.length >= 8 && d.length <= 15 ? `https://wa.me/${d}` : 'bad';
  }
  const full = /^(wa\.me|api\.whatsapp\.com)\//i.test(s) ? `https://${s}` : s;
  return waHref({ whatsapp_url: full }) || 'bad';
}

// Areas typed or picked in the form → clean, de-duplicated { city, barrio } list.
export function cleanAreas(list) {
  const out = []; const seen = new Set();
  for (const a of Array.isArray(list) ? list : []) {
    const city = txt(a?.city, 80); const barrio = txt(a?.barrio, 80);
    if (!city && !barrio) continue;
    const k = `${norm(city)}|${norm(barrio)}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push({ city: city || '', barrio: barrio || '' });
  }
  return out.slice(0, 300);
}

// Form body → { row, errors }. errors are field keys the form highlights.
export const WA_PREFIX = { py: '595', bo: '591', uy: '598', ve: '58', sv: '503' };
export function validateAd(b = {}, { country = 'py' } = {}) {
  const errors = [];
  const row = {
    name: txt(b.name, 120), advertiser: txt(b.advertiser, 80),
    status: b.status === 'active' ? 'active' : b.status === 'cancelled' ? 'cancelled' : 'paused',
    priority: Math.max(-100, Math.min(100, Math.round(Number(b.priority) || 0))),
    placements: PLACEMENTS.filter((p) => (Array.isArray(b.placements) ? b.placements : []).includes(p)),
    target_mode: b.target_mode === 'areas' ? 'areas' : 'all',
    target_areas: cleanAreas(b.target_areas),
    days_of_week: [...new Set((Array.isArray(b.days_of_week) ? b.days_of_week : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(),
    hour_from: intOrNull(b.hour_from), hour_to: intOrNull(b.hour_to),
    starts_on: b.starts_on ? String(b.starts_on).slice(0, 10) : null, ends_on: b.ends_on ? String(b.ends_on).slice(0, 10) : null,
    label: txt(b.label, 60), title: txt(b.title, 90), body: txt(b.body, 240), cta_label: txt(b.cta_label, 30),
    label_en: txt(b.label_en, 60), title_en: txt(b.title_en, 90), body_en: txt(b.body_en, 240), cta_label_en: txt(b.cta_label_en, 30),
    link_url: txt(b.link_url, 500), image_url: txt(b.image_url, 500), logo_url: txt(b.logo_url, 500),
    whatsapp_url: waUrl(b.whatsapp_url, WA_PREFIX[country] || '595'),
  };
  if (!row.name) errors.push('name');
  if (!row.advertiser) errors.push('advertiser');
  if (!row.title) errors.push('title');
  if (row.whatsapp_url === 'bad') { errors.push('whatsapp_url'); row.whatsapp_url = null; }
  if (row.link_url && !goodLink(row.link_url)) errors.push('link_url');
  if (!row.link_url && !row.whatsapp_url && !errors.includes('whatsapp_url')) errors.push('link_url');   // needs a button
  if (row.image_url && !goodLink(row.image_url)) errors.push('image_url');
  if (row.logo_url && !goodLink(row.logo_url)) errors.push('logo_url');
  if (!row.placements.length) errors.push('placements');
  if (row.target_mode === 'areas' && !row.target_areas.length) errors.push('target_areas');
  if (b.days_mode === 'some' && !row.days_of_week.length) errors.push('days_of_week');
  if (row.days_of_week.length === 7) row.days_of_week = [];           // all seven = every day
  if (b.days_mode === 'all') row.days_of_week = [];
  if (b.hours_mode === 'all') { row.hour_from = null; row.hour_to = null; }
  for (const k of ['hour_from', 'hour_to']) if (row[k] !== null && (!Number.isInteger(row[k]) || row[k] < 0 || row[k] > 24)) errors.push('hours');
  if (b.hours_mode === 'some' && (row.hour_from === null || row.hour_to === null || row.hour_from === row.hour_to)) errors.push('hours');
  if (b.dates_mode === 'always') { row.starts_on = null; row.ends_on = null; }
  if ((row.starts_on && !DATE.test(row.starts_on)) || (row.ends_on && !DATE.test(row.ends_on)) || (row.starts_on && row.ends_on && row.ends_on < row.starts_on)) errors.push('dates');
  if (b.dates_mode === 'range' && !row.starts_on && !row.ends_on) errors.push('dates');
  if (row.target_mode === 'all') row.target_areas = [];
  return { row, errors: [...new Set(errors)] };
}

// Stored row → the form's modes (all / some …).
export function formModes(ad = {}) {
  return {
    days_mode: ad.days_of_week?.length ? 'some' : 'all',
    hours_mode: ad.hour_from == null && ad.hour_to == null ? 'all' : 'some',
    dates_mode: ad.starts_on || ad.ends_on ? 'range' : 'always',
  };
}

const hh = (h) => `${String(h ?? 0).padStart(2, '0')}:00`;
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function whereText(ad = {}) {
  const pl = (ad.placements || []).map((p) => PLACEMENT_SHORT[p] || p).join(' + ') || 'no placement';
  if (ad.target_mode !== 'areas') return `All listings · ${pl}`;
  const areas = ad.target_areas || [];
  const names = areas.slice(0, 3).map((a) => (a.barrio ? `${a.barrio}${a.city ? ` (${a.city})` : ''}` : `all of ${a.city}`));
  return `${areas.length} area${areas.length === 1 ? '' : 's'}: ${names.join(', ')}${areas.length > 3 ? ` +${areas.length - 3} more` : ''} · ${pl}`;
}

export function whenText(ad = {}) {
  const days = ad.days_of_week?.length ? WEEKDAYS.filter(([n]) => ad.days_of_week.map(Number).includes(Number(n))).map(([, l]) => l).join(', ') : 'Every day';
  const hours = ad.hour_from == null && ad.hour_to == null ? 'all day' : `${hh(ad.hour_from)}–${hh(ad.hour_to ?? 24)}`;
  const dates = ad.starts_on || ad.ends_on
    ? `${ad.starts_on ? fmtDay(ad.starts_on) : 'now'} → ${ad.ends_on ? fmtDay(ad.ends_on) : 'no end'}`
    : 'no end date';
  return `${days} · ${hours} · ${dates}`;
}

// Is it on the website right now (ignoring which listing)? → { tone, label }
export function statusNow(ad = {}, { now = Date.now(), tz = COUNTRY_TZ.py } = {}) {
  if (ad.status === 'cancelled') return { tone: 'danger', label: 'Cancelled' };
  if (ad.status !== 'active') return { tone: 'neutral', label: 'Paused' };
  const t = localParts(now, tz);
  if (ad.starts_on && t.date < String(ad.starts_on).slice(0, 10)) return { tone: 'info', label: `Starts ${fmtDay(String(ad.starts_on).slice(0, 10))}` };
  if (!inDates(ad.starts_on, ad.ends_on, t.date)) return { tone: 'neutral', label: 'Ended' };
  if (!onDay(ad.days_of_week, t.weekday)) return { tone: 'warning', label: `Not on ${DAY_NAME[t.weekday]}` };
  if (!inHours(ad.hour_from, ad.hour_to, t.hour)) return { tone: 'warning', label: `Outside hours (${hh(ad.hour_from)}–${hh(ad.hour_to ?? 24)})` };
  return { tone: 'success', label: 'Showing now' };
}

// Our own team's visits never count (owner rule 2026-12-04: "always remove the Pakistani IP
// addresses" — that traffic is us testing). Applied to every ad analytics read.
export const EXCLUDED_VISITOR_COUNTRIES = ['PK'];
export const keepEvent = (e) => !EXCLUDED_VISITOR_COUNTRIES.includes(String(e?.visitor_country || '').toUpperCase());

// Raw ad_events rows → the same daily rows as the ad_stats_daily view (UTC day; visitors =
// distinct visitor_hash per group), so excluded visitors can be left out before counting.
export function dailyRows(events = []) {
  const groups = new Map();
  for (const e of events) {
    const day = String(e.created_at || '').slice(0, 10);
    const k = [e.ad_id, day, e.kind, e.placement || '', e.city || '', e.barrio || '', e.target || ''].join('|');
    const g = groups.get(k) || { ad_id: e.ad_id, day, kind: e.kind, placement: e.placement || '', city: e.city || '', barrio: e.barrio || '', target: e.target || '', events: 0, hashes: new Set() };
    g.events += 1; if (e.visitor_hash) g.hashes.add(e.visitor_hash);
    groups.set(k, g);
  }
  return [...groups.values()].map(({ hashes, ...g }) => ({ ...g, visitors: hashes.size }));
}

// ad_stats_daily rows → everything the Performance page shows.
export function summarizeStats(rows = [], ads = []) {
  const byId = new Map(ads.map((a) => [a.id, a]));
  const blank = () => ({ views: 0, clicks: 0, viewers: 0, waClicks: 0, siteClicks: 0, waPeople: 0, sitePeople: 0 });
  const add = (o, r) => {
    if (r.kind !== 'click') { o.views += r.events; o.viewers += r.visitors; return; }
    o.clicks += r.events;
    if (r.target === 'whatsapp') { o.waClicks += r.events; o.waPeople += r.visitors; }
    else if (r.target === 'site') { o.siteClicks += r.events; o.sitePeople += r.visitors; }   // older clicks: no button
  };
  const ctr = (o) => ({ ...o, ctr: o.views ? o.clicks / o.views : 0 });
  const totals = blank(); const perAd = new Map(); const days = new Map(); const areas = new Map(); const places = new Map();
  for (const raw of rows) {
    const r = { ...raw, events: Number(raw.events) || 0, visitors: Number(raw.visitors) || 0 };
    add(totals, r);
    const a = perAd.get(r.ad_id) || { ...blank(), lastDay: '' }; add(a, r); if (r.day > a.lastDay) a.lastDay = r.day; perAd.set(r.ad_id, a);
    const d = days.get(r.day) || blank(); add(d, r); days.set(r.day, d);
    const ak = `${r.city}|${r.barrio}`; const ar = areas.get(ak) || { ...blank(), city: r.city, barrio: r.barrio }; add(ar, r); areas.set(ak, ar);
    const pk = r.placement || 'unknown'; const pr = places.get(pk) || blank(); add(pr, r); places.set(pk, pr);
  }
  const ids = [...new Set([...ads.map((a) => a.id), ...perAd.keys()])];
  return {
    totals: ctr(totals),
    ads: ids.map((id) => {
      const a = byId.get(id) || { id, name: '(deleted placement)', advertiser: '', status: 'deleted' };
      return { id, name: a.name, advertiser: a.advertiser, status: a.status, ...ctr(perAd.get(id) || { ...blank(), lastDay: '' }) };
    }).sort((x, y) => y.views - x.views || String(x.name).localeCompare(String(y.name))),
    days: [...days.entries()].map(([day, o]) => ({ day, ...ctr(o) })).sort((a, b) => a.day.localeCompare(b.day)),
    areas: [...areas.values()].map(ctr).sort((a, b) => b.views - a.views).slice(0, 50),
    placements: [...places.entries()].map(([placement, o]) => ({ placement, ...ctr(o) })).sort((a, b) => b.views - a.views),
    advertisers: [...new Set(ads.map((a) => a.advertiser).filter(Boolean))].sort(),
  };
}

// How many active listings an ad can show on: areas = areaOptions() of the country's listings.
// → { listings, total, perArea: [{ city, barrio, listings }] } (perArea follows target_areas).
export function reachCount(ad = {}, areas = []) {
  const total = areas.reduce((s, a) => s + (Number(a.listings) || 0), 0);
  if (ad.target_mode !== 'areas') return { listings: total, total, perArea: [] };
  const targets = Array.isArray(ad.target_areas) ? ad.target_areas : [];
  const listings = areas.reduce((s, a) => s + (areaMatches(targets, a) ? Number(a.listings) || 0 : 0), 0);
  const perArea = targets.map((t) => ({ city: t.city || '', barrio: t.barrio || '', listings: areas.reduce((s, a) => s + (areaMatches([t], a) ? Number(a.listings) || 0 : 0), 0) }));
  return { listings, total, perArea };
}

// Listings' city + neighbourhood → [{ city, barrio, listings }] for the area picker.
// The feed's place fields are messy (2026-12-05, CasaLimpia reach): in Asunción most listings carry
// the BARRIO in `city` and "Asunción" in `province` → city Asunción, barrio = neighborhood || city;
// "Mburucuyá, Asunción" → barrio + city; "Asunción D.C." → Asunción. Same idea as the website's
// lib/ads/core.js listingAreas, which is what actually decides where an ad shows.
const CAPITAL_PROVINCES = new Map([['asuncion', 'Asunción'], ['montevideo', 'Montevideo']]);
export function placeOfRow(r = {}) {
  let city = txt(r.city, 80) || ''; let barrio = txt(r.neighborhood ?? r.barrio, 80) || '';
  if (city.includes(',')) { const parts = city.split(',').map((x) => x.trim()).filter(Boolean); if (!barrio && parts.length > 1) barrio = parts[0]; city = parts[parts.length - 1] || ''; }
  city = city.replace(/\s+d\.?\s*c\.?$/i, '').trim();
  const cap = CAPITAL_PROVINCES.get(norm(txt(r.province, 80) || '').replace(/\s+d\.?\s*c\.?$/, '').trim());
  if (cap && city && norm(city) !== norm(cap)) { if (!barrio) barrio = city; city = cap; }
  else if (cap && !city) city = cap;
  if (barrio && norm(barrio) === norm(city)) barrio = '';
  return { city, barrio };
}
export function areaOptions(rows = []) {
  const m = new Map();
  for (const r of rows) {
    const { city, barrio } = placeOfRow(r);
    if (!city) continue;
    const k = `${norm(city)}|${norm(barrio)}`;
    const o = m.get(k) || { city, barrio: barrio || '', listings: 0 };
    o.listings += 1; m.set(k, o);
  }
  return [...m.values()].sort((a, b) => a.city.localeCompare(b.city) || b.listings - a.listings || a.barrio.localeCompare(b.barrio));
}

// ── Advertiser page (/ads/advertisers/<slug>) ─────────────────────────────────────────────────
// One advertiser = every ad with the same "advertiser" name. Its page is built from the raw
// ad_events rows (visitor IP / location / device / account come with buyer migration 033).
export const advertiserSlug = (name) => norm(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'advertiser';
export const DEVICE_ORDER = ['iPhone', 'Android', 'iPad', 'Windows', 'Mac', 'Linux', 'Other'];
export const COUNTRY_LABEL = { PY: 'Paraguay', BO: 'Bolivia', UY: 'Uruguay', VE: 'Venezuela', SV: 'El Salvador', AR: 'Argentina', BR: 'Brazil', US: 'United States', ES: 'Spain', CL: 'Chile', CO: 'Colombia', PE: 'Peru', MX: 'Mexico', DE: 'Germany', FR: 'France', IT: 'Italy', GB: 'United Kingdom', CA: 'Canada', PK: 'Pakistan' };

// Parts of the day (local time) for "when do people come".
const span = (a, b) => Array.from({ length: (b - a + 24) % 24 }, (_, i) => (a + i) % 24);
export const DAYPARTS = [
  { key: 'early', label: 'Early morning', range: '05–09', hours: span(5, 9) },
  { key: 'morning', label: 'Morning', range: '09–12', hours: span(9, 12) },
  { key: 'afternoon', label: 'Afternoon', range: '12–18', hours: span(12, 18) },
  { key: 'evening', label: 'Evening', range: '18–22', hours: span(18, 22) },
  { key: 'night', label: 'Night', range: '22–05', hours: span(22, 5) },
];

// [{ ...counts }] helper: views / WhatsApp / website per bucket
const tally = () => ({ views: 0, wa: 0, site: 0, clicks: 0, people: new Set(), clickers: new Set() });
function bump(o, e, who) {
  if (e.kind === 'click') {
    o.clicks += 1; o.clickers.add(who);
    if (e.target === 'whatsapp') o.wa += 1; else if (e.target === 'site') o.site += 1;
  } else { o.views += 1; }
  o.people.add(who);
}
const done = ({ people, clickers, ...o }) => ({ ...o, people: people.size, clickers: clickers.size, ctr: o.views ? o.clicks / o.views : 0 });
const byClicks = (a, b) => b.clicks - a.clicks || b.views - a.views;

// events: ad_events rows · ads: ad_campaigns rows · props: [{ id, title, city, neighborhood }]
// users: [{ id, full_name, email, phone }] · since: 'YYYY-MM-DD' or null · now / tz for local days + hours
export function summarizeAdvertiser(events = [], { ads = [], props = [], users = [], since = null, now = Date.now(), tz = COUNTRY_TZ.py, logLimit = 2000 } = {}) {
  const propById = new Map(props.map((p) => [p.id, p]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const adById = new Map(ads.map((a) => [a.id, a]));
  const hourCache = new Map();   // these countries have whole-hour offsets: one Intl call per UTC hour
  const local = (iso) => {
    const ms = Date.parse(iso); const k = Math.floor(ms / 3600e3);
    if (!hourCache.has(k)) hourCache.set(k, localParts(k * 3600e3, tz));
    return hourCache.get(k);
  };
  const userOf = (id) => { const u = id && userById.get(id); return u ? { id: u.id, name: u.full_name || null, email: u.email || null, phone: u.phone || null } : null; };

  const totals = tally(); const signedIn = new Set(); const waWho = new Set(); const siteWho = new Set(); let withIp = 0;
  const days = new Map(); const hours = Array.from({ length: 24 }, () => ({ views: 0, wa: 0, site: 0 }));
  const weekdays = Array.from({ length: 7 }, () => ({ views: 0, clicks: 0 }));
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ views: 0, clicks: 0, who: new Set() })));
  const listings = new Map(); const areas = new Map(); const cities = new Map();
  const vPlaces = new Map(); const vCountries = new Map(); const devices = new Map(); const placements = new Map();
  const ips = new Map(); const accounts = new Map(); const perAd = new Map(); const log = [];

  for (const e of events) {
    const who = e.user_id ? `u:${e.user_id}` : e.ip ? `ip:${e.ip}|${e.device || ''}` : `h:${e.visitor_hash || e.id}`;
    const t = local(e.created_at);
    bump(totals, e, who);
    if (e.ip) withIp += 1;
    if (e.user_id && e.kind === 'click') signedIn.add(e.user_id);
    if (e.kind === 'click') (e.target === 'whatsapp' ? waWho : siteWho).add(who);
    const d = days.get(t.date) || { views: 0, wa: 0, site: 0, webViews: 0, appViews: 0, emailViews: 0, webClicks: 0, appClicks: 0, emailClicks: 0 };
    const src = sourceOf(e);
    if (e.kind === 'click') { if (e.target === 'whatsapp') d.wa += 1; else d.site += 1; d[`${src}Clicks`] += 1; } else { d.views += 1; d[`${src}Views`] += 1; }
    days.set(t.date, d);
    const h = hours[t.hour];
    if (e.kind === 'click') { if (e.target === 'whatsapp') h.wa += 1; else h.site += 1; weekdays[t.weekday].clicks += 1; } else { h.views += 1; weekdays[t.weekday].views += 1; }
    const cell = heat[t.weekday][t.hour];
    if (e.kind === 'click') cell.clicks += 1; else cell.views += 1;
    cell.who.add(who);

    const p = e.property_id ? propById.get(e.property_id) : null;
    const city = e.city || p?.city || ''; const barrio = e.barrio || p?.neighborhood || '';
    if (e.property_id) {
      const l = listings.get(e.property_id) || { ...tally(), id: e.property_id, title: p?.title || null, city, barrio };
      bump(l, e, who); listings.set(e.property_id, l);
    }
    const ak = `${norm(city)}|${norm(barrio)}`;
    const a = areas.get(ak) || { ...tally(), city, barrio }; bump(a, e, who); areas.set(ak, a);
    const ck = norm(city); const c = cities.get(ck) || { ...tally(), city }; bump(c, e, who); cities.set(ck, c);

    const vk = e.visitor_city || e.visitor_region ? `${e.visitor_country || ''}|${norm(e.visitor_city || e.visitor_region)}` : `${e.visitor_country || ''}|`;
    const vp = vPlaces.get(vk) || { ...tally(), country: e.visitor_country || null, city: e.visitor_city || e.visitor_region || null, region: e.visitor_region || null };
    bump(vp, e, who); vPlaces.set(vk, vp);
    const vc = vCountries.get(e.visitor_country || '') || { ...tally(), country: e.visitor_country || null }; bump(vc, e, who); vCountries.set(e.visitor_country || '', vc);
    const dv = devices.get(e.device || '') || { ...tally(), device: e.device || null }; bump(dv, e, who); devices.set(e.device || '', dv);
    const pl = placements.get(e.placement || '') || { ...tally(), placement: e.placement || null }; bump(pl, e, who); placements.set(e.placement || '', pl);
    const ad = perAd.get(e.ad_id) || { ...tally(), id: e.ad_id }; bump(ad, e, who); perAd.set(e.ad_id, ad);

    if (e.ip) {
      const ip = ips.get(e.ip) || { ...tally(), ip: e.ip, country: e.visitor_country || null, city: e.visitor_city || null, device: e.device || null, users: new Set(), last: '' };
      bump(ip, e, who); if (e.user_id) ip.users.add(e.user_id); if (e.created_at > ip.last) ip.last = e.created_at; ips.set(e.ip, ip);
    }
    if (e.user_id) {
      const u = accounts.get(e.user_id) || { ...tally(), userId: e.user_id, last: '', ips: new Set() };
      bump(u, e, who); if (e.ip) u.ips.add(e.ip); if (e.created_at > u.last) u.last = e.created_at; accounts.set(e.user_id, u);
    }
    if (e.kind === 'click' && log.length < logLimit) {
      log.push({
        at: e.created_at, target: e.target || null, placement: e.placement || null, source: sourceOf(e), device: e.device || null,
        ip: e.ip || null, country: e.visitor_country || null, region: e.visitor_region || null, city: e.visitor_city || null,
        user: userOf(e.user_id), listing: e.property_id ? { id: e.property_id, title: p?.title || null, city, barrio } : null,
        ad: adById.get(e.ad_id)?.name || null,
      });
    }
  }

  // every day of the range, even the quiet ones (local dates)
  const today = localParts(now, tz).date;
  const first = since || [...days.keys()].sort()[0] || today;
  const series = [];
  for (let d = first, i = 0; d <= today && i < 800; i += 1) {
    series.push({ day: d, ...(days.get(d) || { views: 0, wa: 0, site: 0, webViews: 0, appViews: 0, emailViews: 0, webClicks: 0, appClicks: 0, emailClicks: 0 }) });
    d = new Date(Date.parse(`${d}T12:00:00Z`) + 86400e3).toISOString().slice(0, 10);
  }
  const t = done(totals);
  return {
    totals: { ...t, waPeople: waWho.size, sitePeople: siteWho.size, signedIn: signedIn.size, withIp, events: events.length },
    days: series,
    hours: hours.map((h, hour) => ({ hour, ...h, clicks: h.wa + h.site })),
    weekdays: weekdays.map((w, weekday) => ({ weekday, ...w })),
    heat: heat.map((row) => row.map(({ who: w, ...c }) => ({ ...c, people: w.size }))),
    dayparts: DAYPARTS.map((d) => {
      const hs = d.hours; const o = { key: d.key, label: d.label, range: d.range, views: 0, wa: 0, site: 0 };
      for (const hr of hs) { o.views += hours[hr].views; o.wa += hours[hr].wa; o.site += hours[hr].site; }
      return { ...o, clicks: o.wa + o.site };
    }),
    listings: [...listings.values()].map(done).sort(byClicks).slice(0, 200),
    areas: [...areas.values()].map(done).sort(byClicks).slice(0, 60),
    cities: [...cities.values()].map(done).sort(byClicks).slice(0, 40),
    visitorPlaces: [...vPlaces.values()].map(done).sort((a, b) => b.people - a.people || byClicks(a, b)).slice(0, 40),
    visitorCountries: [...vCountries.values()].map(done).sort((a, b) => b.people - a.people || byClicks(a, b)),
    devices: [...devices.values()].map(done).sort((a, b) => b.people - a.people),
    placements: [...placements.values()].map(done).sort((a, b) => b.views - a.views),
    perAd: [...perAd.values()].map(done).map((a) => ({ ...a, name: adById.get(a.id)?.name || '(deleted placement)', status: adById.get(a.id)?.status || 'deleted' })).sort(byClicks),
    ips: [...ips.values()].map(({ users: us, ...o }) => ({ ...done(o), users: [...us].map(userOf).filter(Boolean) })).sort(byClicks).slice(0, 300),
    accounts: [...accounts.values()].map(({ ips: is, userId, ...o }) => ({ ...done(o), user: userOf(userId) || { id: userId }, ips: [...is] })).sort(byClicks).slice(0, 500),
    log,
  };
}

// Website vs mobile app: placement 'app' = the app's card; 'sidebar' / 'mobile' (and older rows) = website.
// 'email' = the advertiser's link in one of our email campaigns (buyer /e/<campaign>/<link>): clicks only.
export const SOURCES = { web: 'Website', app: 'Mobile app', email: 'Email campaign' };
export const sourceOf = (e) => (e?.placement === 'app' ? 'app' : e?.placement === 'email' ? 'email' : 'web');
export function sourceSplit(events = []) {
  const out = {};
  for (const k of Object.keys(SOURCES)) out[k] = { source: k, label: SOURCES[k], views: 0, wa: 0, site: 0, clicks: 0, people: new Set(), waPeople: new Set(), sitePeople: new Set(), signedIn: new Set() };
  for (const e of events) {
    const o = out[sourceOf(e)];
    const who = e.user_id ? `u:${e.user_id}` : e.ip ? `ip:${e.ip}|${e.device || ''}` : `h:${e.visitor_hash || e.id}`;
    o.people.add(who);
    if (e.kind !== 'click') { o.views += 1; continue; }
    o.clicks += 1;
    if (e.user_id) o.signedIn.add(e.user_id);
    if (e.target === 'whatsapp') { o.wa += 1; o.waPeople.add(who); } else if (e.target === 'site') { o.site += 1; o.sitePeople.add(who); }
  }
  const fin = (o) => ({ ...o, people: o.people.size, waPeople: o.waPeople.size, sitePeople: o.sitePeople.size, signedIn: o.signedIn.size, ctr: o.views ? o.clicks / o.views : 0 });
  return { web: fin(out.web), app: fin(out.app), email: fin(out.email) };
}

// Click log → CSV text (for "Download CSV" on the advertiser page).
export function clickLogCsv(log = []) {
  const q = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['time_utc', 'button', 'source', 'where', 'device', 'ip', 'visitor_country', 'visitor_region', 'visitor_city', 'name', 'email', 'phone', 'listing_id', 'listing', 'listing_city', 'listing_neighbourhood', 'ad'];
  const rows = log.map((r) => [r.at, r.target === 'whatsapp' ? 'WhatsApp' : r.target === 'site' ? 'Website' : 'click', SOURCES[r.source] || '', PLACEMENT_SHORT[r.placement] || r.placement || '', r.device, r.ip, r.country, r.region, r.city,
    r.user?.name, r.user?.email, r.user?.phone, r.listing?.id, r.listing?.title, r.listing?.city, r.listing?.barrio, r.ad]);
  return [head, ...rows].map((r) => r.map(q).join(',')).join('\n');
}
