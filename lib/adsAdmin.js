// Ads (admin → Ads → Settings / Performance) — pure helpers: form → ad_campaigns row + errors,
// plain-English "where / when / showing now" lines, and the Performance page totals.
// The website's rules live in the buyer portal's lib/ads/core.js (copied here as lib/adsCore.js).
import { PLACEMENTS, COUNTRY_TZ, localParts, inDates, onDay, inHours, norm, waHref, adHref } from './adsCore.js';

export { adHref, waHref };

export { PLACEMENTS, COUNTRY_TZ };
export const COUNTRY_NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
export const PLACEMENT_LABEL = { sidebar: 'Desktop — right column, under the contact card and its links', mobile: 'Phones — under the photos' };
export const PLACEMENT_SHORT = { sidebar: 'Desktop', mobile: 'Phones' };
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
    status: b.status === 'active' ? 'active' : 'paused',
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
  if (ad.status !== 'active') return { tone: 'neutral', label: 'Paused' };
  const t = localParts(now, tz);
  if (ad.starts_on && t.date < String(ad.starts_on).slice(0, 10)) return { tone: 'info', label: `Starts ${fmtDay(String(ad.starts_on).slice(0, 10))}` };
  if (!inDates(ad.starts_on, ad.ends_on, t.date)) return { tone: 'neutral', label: 'Ended' };
  if (!onDay(ad.days_of_week, t.weekday)) return { tone: 'warning', label: `Not on ${DAY_NAME[t.weekday]}` };
  if (!inHours(ad.hour_from, ad.hour_to, t.hour)) return { tone: 'warning', label: `Outside hours (${hh(ad.hour_from)}–${hh(ad.hour_to ?? 24)})` };
  return { tone: 'success', label: 'Showing now' };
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
      const a = byId.get(id) || { id, name: '(deleted ad)', advertiser: '', status: 'deleted' };
      return { id, name: a.name, advertiser: a.advertiser, status: a.status, ...ctr(perAd.get(id) || { ...blank(), lastDay: '' }) };
    }).sort((x, y) => y.views - x.views || String(x.name).localeCompare(String(y.name))),
    days: [...days.entries()].map(([day, o]) => ({ day, ...ctr(o) })).sort((a, b) => a.day.localeCompare(b.day)),
    areas: [...areas.values()].map(ctr).sort((a, b) => b.views - a.views).slice(0, 50),
    placements: [...places.entries()].map(([placement, o]) => ({ placement, ...ctr(o) })).sort((a, b) => b.views - a.views),
    advertisers: [...new Set(ads.map((a) => a.advertiser).filter(Boolean))].sort(),
  };
}

// Listings' city + neighbourhood → [{ city, barrio, listings }] for the area picker.
export function areaOptions(rows = []) {
  const m = new Map();
  for (const r of rows) {
    const city = txt(r.city, 80); const barrio = txt(r.neighborhood ?? r.barrio, 80);
    if (!city) continue;
    const k = `${norm(city)}|${norm(barrio)}`;
    const o = m.get(k) || { city, barrio: barrio || '', listings: 0 };
    o.listings += 1; m.set(k, o);
  }
  return [...m.values()].sort((a, b) => a.city.localeCompare(b.city) || b.listings - a.listings || a.barrio.localeCompare(b.barrio));
}
