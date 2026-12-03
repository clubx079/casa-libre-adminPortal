// COPY of the buyer portal's lib/ads/core.js (keep the two in sync). The admin uses it to show
// whether an ad is showing right now and to preview the rules; the website is what actually serves ads.
// Property-page ads — pure rules shared by the website (/api/ads) and the tests.
// An ad (ad_campaigns row, migration 031) is shown on a listing when ALL of these hold:
//   status 'active' · the placement is on (sidebar = desktop under the contact card, mobile = phones
//   under the photos) · today is between starts_on and ends_on (either may be empty = no limit) ·
//   today's weekday is in days_of_week (empty = every day) · the hour is inside hour_from–hour_to
//   (both empty = all day; from > to runs past midnight) · target_mode 'all', or one of target_areas
//   ({ city, barrio }; barrio empty = the whole city) matches the listing.
// Dates, weekdays and hours are the country's local time. Several matches → highest priority wins;
// equal priorities rotate (stable per listing + hour, so a page doesn't flicker).

export const PLACEMENTS = ['sidebar', 'mobile'];
export const COUNTRY_TZ = { py: 'America/Asuncion', bo: 'America/La_Paz', uy: 'America/Montevideo', ve: 'America/Caracas', sv: 'America/El_Salvador' };

// Accent/case/space-insensitive text key: "Asunción" = "asuncion" = " ASUNCION ".
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Local date (YYYY-MM-DD), weekday (0 = Sunday) and hour in a time zone.
export function localParts(now = Date.now(), tz = 'America/Asuncion') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: WD[parts.weekday], hour: Number(parts.hour) % 24 };
}

const asInt = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

export function inHours(from, to, hour) {
  const f = asInt(from); const t = asInt(to);
  if (f === null && t === null) return true;
  const a = f ?? 0; const b = t ?? 24;
  if (a === b) return true;                    // 0–0 / 8–8 = all day
  return a < b ? hour >= a && hour < b : hour >= a || hour < b;
}

export function inDates(startsOn, endsOn, date) {
  const s = startsOn ? String(startsOn).slice(0, 10) : '';
  const e = endsOn ? String(endsOn).slice(0, 10) : '';
  return (!s || date >= s) && (!e || date <= e);
}

export function onDay(days, weekday) {
  return !Array.isArray(days) || days.length === 0 || days.map(Number).includes(weekday);
}

export function areaMatches(areas, listing) {
  const city = norm(listing?.city);
  const barrio = norm(listing?.barrio);
  return (Array.isArray(areas) ? areas : []).some((a) => {
    const ac = norm(a?.city); const ab = norm(a?.barrio);
    if (!ac && !ab) return false;
    if (ac && ac !== city) return false;
    return !ab || ab === barrio;
  });
}

// Why an ad does / doesn't show for this listing + moment (the admin preview uses it too).
export function adCheck(ad, { placement, listing = {}, now = Date.now(), tz = 'America/Asuncion' } = {}) {
  const t = localParts(now, tz);
  const checks = {
    active: ad.status === 'active',
    placement: !placement || (Array.isArray(ad.placements) && ad.placements.length ? ad.placements.includes(placement) : true),
    dates: inDates(ad.starts_on, ad.ends_on, t.date),
    day: onDay(ad.days_of_week, t.weekday),
    hours: inHours(ad.hour_from, ad.hour_to, t.hour),
    area: ad.target_mode !== 'areas' || areaMatches(ad.target_areas, listing),
  };
  return { ok: Object.values(checks).every(Boolean), checks, local: t };
}

function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// The one ad for this placement on this listing, or null.
export function pickAd(ads, { placement, listing = {}, now = Date.now(), tz = 'America/Asuncion' } = {}) {
  const ok = (ads || []).filter((a) => adCheck(a, { placement, listing, now, tz }).ok);
  if (!ok.length) return null;
  const top = Math.max(...ok.map((a) => Number(a.priority) || 0));
  const best = ok.filter((a) => (Number(a.priority) || 0) === top).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const { date, hour } = localParts(now, tz);
  return best[hash(`${listing.id || ''}|${date}|${hour}`) % best.length];
}

// Link with our UTM tags (kept when the admin already put their own).
export function adHref(ad, placement) {
  const raw = String(ad.link_url || '').trim();
  if (!raw) return null;
  const internal = raw.startsWith('/');
  let u;
  try { u = new URL(raw, 'https://x.invalid'); } catch { return null; }
  if (!internal && !/^https?:$/.test(u.protocol)) return null;
  const set = (k, v) => { if (!u.searchParams.has(k)) u.searchParams.set(k, v); };
  set('utm_source', 'casa-libre'); set('utm_medium', 'property_ad');
  set('utm_campaign', String(ad.advertiser || ad.name || 'ad').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'ad');
  set('utm_content', placement);
  return internal ? `${u.pathname}${u.search}${u.hash}` : u.toString();
}

// What the browser gets (no targeting rules, no internal name).
export function publicAd(ad, placement) {
  if (!ad) return null;
  const href = adHref(ad, placement);
  if (!href || !ad.title) return null;
  return {
    id: ad.id, advertiser: ad.advertiser || '', placement, href, external: !String(ad.link_url || '').startsWith('/'),
    image: ad.image_url || null, logo: ad.logo_url || null,
    es: { label: ad.label || 'Publicidad', title: ad.title, body: ad.body || '', cta: ad.cta_label || 'Ver más' },
    en: { label: ad.label_en || 'Sponsored', title: ad.title_en || ad.title, body: ad.body_en || ad.body || '', cta: ad.cta_label_en || ad.cta_label || 'Learn more' },
  };
}

// Before migration 031 (no ad_campaigns table): Paraguay keeps the CasaLimpia card that was built in.
export const FALLBACK_ADS = {
  py: [{
    id: 'builtin-casa-limpia', name: 'CasaLimpia (built in)', advertiser: 'CasaLimpia', status: 'active', priority: 0,
    placements: ['sidebar', 'mobile'], target_mode: 'all', target_areas: [], days_of_week: [], hour_from: null, hour_to: null,
    label: 'Publicidad · Socio de Casa-Libre', title: '¿Te mudás? Dejala impecable',
    body: 'Limpieza de departamentos con precio fijo, desde 209.000 Gs. Productos incluidos y factura legal.', cta_label: 'Ver CasaLimpia',
    label_en: 'Sponsored · Casa-Libre partner', title_en: 'Moving? Get it spotless',
    body_en: 'Apartment cleaning at a fixed price, from Gs 209,000. Supplies included and an official invoice.', cta_label_en: 'See CasaLimpia',
    link_url: '/casa-limpia', image_url: '/casa-limpia/svc-apartments.jpg', logo_url: '/casa-limpia/logo-full.svg',
  }],
};

export const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
