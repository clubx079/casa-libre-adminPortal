// COPY of the buyer portal's lib/ads/core.js (keep the two in sync). The admin uses it to show
// whether an ad is showing right now and to preview the rules; the website is what actually serves ads.
// Property-page ads — pure rules shared by the website (/api/ads) and the tests.
// An ad (ad_campaigns row, migration 031) is shown on a listing when ALL of these hold:
//   status 'active' · the placement is on (sidebar = desktop under the contact card, mobile = phones
//   under the property details) · today is between starts_on and ends_on (either may be empty = no limit) ·
//   today's weekday is in days_of_week (empty = every day) · the hour is inside hour_from–hour_to
//   (both empty = all day; from > to runs past midnight) · target_mode 'all', or one of target_areas
//   ({ city, barrio }; barrio empty = the whole city) matches the listing.
// Dates, weekdays and hours are the country's local time. Several matches → highest priority wins;
// equal priorities rotate (stable per listing + hour, so a page doesn't flicker).

import { CITY_BOUNDS } from './cityBounds.js';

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

// Where a listing really is — the feed's place fields are messy (2026-12-05: CasaLimpia's ad
// was missing on ~960 Asunción listings because of this):
//  • in Asunción most listings carry the BARRIO in `city` and "Asunción" in `province`
//    (city "Recoleta", province "Asunción") → the province counts as the city too;
//  • "Las Mercedes, Asunción" in `city` → barrio "Las Mercedes", city "Asunción";
//  • "Asunción D.C." → "Asunción";
//  • no city at all → the parts of the address ("…, Luque, Paraguay");
//  • other spellings: province "CAPITAL" / "Distrito Capital" = Asunción, "Lúke" = Luque;
//  • the MAP PIN: a pin inside a city boundary (lib/ads/cityBounds.js) always counts as that city,
//    whatever the typed city says (owner 2026-12-06: "if the pin is in the area, always show") —
//    the listing is shown there on the map, so it gets that city's ads;
//  • no city, no province and no usable pin → a city named in the barrio/address text
//    ("Amplio terreno en Tarumandy Luque") — see areaMatches.
const CITY_ALIASES = { capital: 'asuncion', 'distrito capital': 'asuncion', luke: 'luque', 'colonia mariano roque alonso': 'mariano roque alonso' };
const fixCity = (c) => { const x = c.replace(/\s+d\.?\s*c\.?$/, '').trim(); return CITY_ALIASES[x] || x; };   // "asuncion d.c." → "asuncion"

// Point in polygon (ray casting). rings[0] = outline, the rest = holes. GeoJSON order [lng, lat].
function inRing(x, y, ring) {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
const inPolygon = (x, y, rings) => inRing(x, y, rings[0]) && !rings.slice(1).some((h) => inRing(x, y, h));

// A usable map pin: real numbers, not 0/0, roughly in South America.
export function pinOf(listing = {}) {
  const lat = Number(listing?.latitude ?? listing?.lat); const lng = Number(listing?.longitude ?? listing?.lng);
  if (listing?.latitude == null && listing?.lat == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0) || Math.abs(lat) > 60 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

// The (normalised) city whose boundary contains the pin, or null. Only cities in CITY_BOUNDS.
export function cityAtPoint(pin, bounds = CITY_BOUNDS) {
  if (!pin) return null;
  for (const [city, polys] of Object.entries(bounds)) if (polys.some((rings) => inPolygon(pin.lng, pin.lat, rings))) return city;
  return null;
}

export function listingAreas(listing = {}) {
  const parts = String(listing?.city ?? '').split(',').map(norm).filter(Boolean);
  const cities = new Set(); const barrios = new Set([norm(listing?.barrio ?? listing?.neighborhood)].filter(Boolean));
  if (parts.length > 1) { cities.add(fixCity(parts[parts.length - 1])); barrios.add(parts[0]); }
  else if (parts[0]) cities.add(fixCity(parts[0]));
  const prov = fixCity(norm(listing?.province));
  if (prov) { cities.add(prov); if (parts.length === 1 && fixCity(parts[0]) !== prov) barrios.add(parts[0]); }
  if (!parts.length) for (const a of String(listing?.address ?? '').split(',').map(norm).filter(Boolean)) cities.add(fixCity(a));
  // The pin's city counts too, always (it is where the listing shows on the map).
  const noPlace = !parts.length && !prov;
  const pin = pinOf(listing);
  const pinCity = cityAtPoint(pin);
  if (pinCity) cities.add(pinCity);
  cities.delete(''); barrios.delete('');
  return { cities, barrios, noPlace, pin, pinCity, text: noPlace ? norm(`${listing?.barrio ?? listing?.neighborhood ?? ''} ${listing?.address ?? ''}`) : '' };
}

const wordIn = (text, word) => !!word && new RegExp(String.raw`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`).replace(/ /g, String.raw`\s+`)}($|[^a-z0-9])`).test(text);

export function areaMatches(areas, listing) {
  const { cities, barrios, noPlace, pin, text } = listingAreas(listing);
  return (Array.isArray(areas) ? areas : []).some((a) => {
    const ac = norm(a?.city); const ab = norm(a?.barrio);
    if (!ac && !ab) return false;
    if (ac && !cities.has(ac)) {
      // No city/province: the city named in the barrio/address text — unless the pin is usable and
      // we have that city's boundary (then the pin already decided: it is outside it).
      if (!(noPlace && !(pin && CITY_BOUNDS[ac]) && wordIn(text, ac))) return false;
    }
    return !ab || barrios.has(ab) || (noPlace && wordIn(text, ab));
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

// Link with our UTM tags — always: utm_source=casa-libre and utm_medium=property_ad are forced
// (even if the admin typed other ones); utm_campaign (advertiser) and utm_content (placement) are
// added unless the admin set their own.
export function adHref(ad, placement) {
  const raw = String(ad.link_url || '').trim();
  if (!raw) return null;
  const internal = raw.startsWith('/');
  let u;
  try { u = new URL(raw, 'https://x.invalid'); } catch { return null; }
  if (!internal && !/^https?:$/.test(u.protocol)) return null;
  const set = (k, v) => { if (!u.searchParams.has(k)) u.searchParams.set(k, v); };
  u.searchParams.set('utm_source', 'casa-libre'); u.searchParams.set('utm_medium', 'property_ad');
  set('utm_campaign', String(ad.advertiser || ad.name || 'ad').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'ad');
  set('utm_content', placement);
  return internal ? `${u.pathname}${u.search}${u.hash}` : u.toString();
}

// WhatsApp button link (migration 032 whatsapp_url): only wa.me / api.whatsapp.com addresses.
export function waHref(ad) {
  const raw = String(ad?.whatsapp_url || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && /^(wa\.me|api\.whatsapp\.com)$/i.test(u.hostname) ? u.toString() : null;
  } catch { return null; }
}

// The button links the browser uses: our counting redirect (/api/ads/go), which sends the person on
// to WhatsApp / the website. The listing (ref, city, barrio) is added by the card.
export function goHref(ad, placement, to) {
  return `/api/ads/go?${new URLSearchParams({ ad: String(ad.id), to, p: placement })}`;
}

// What the browser gets (no targeting rules, no internal name). Two buttons: WhatsApp (wa) and
// the advertiser's site (href); an ad needs at least one of them.
export function publicAd(ad, placement) {
  if (!ad) return null;
  const href = adHref(ad, placement);
  const wa = waHref(ad);
  if ((!href && !wa) || !ad.title) return null;
  return {
    id: ad.id, advertiser: ad.advertiser || '', placement, href, wa, external: !String(ad.link_url || '').startsWith('/'),
    go: { wa: wa ? goHref(ad, placement, 'wa') : null, site: href ? goHref(ad, placement, 'site') : null },
    image: ad.image_url || null, logo: ad.logo_url || null,
    es: { label: ad.label || '', title: ad.title, body: ad.body || '', cta: ad.cta_label || 'Visitar sitio' },
    en: { label: ad.label_en || ad.label || '', title: ad.title_en || ad.title, body: ad.body_en || ad.body || '', cta: ad.cta_label_en || 'Visit website' },
  };
}

// The ad for each placement on one listing, right now: { sidebar, mobile } (public shape).
// Used by GET /api/ads and by the property page's server render (so the card — and its
// website link — is in the page HTML, where search engines can follow it).
export function adsForListing(ads, listing = {}, { now = Date.now(), tz = 'America/Asuncion' } = {}) {
  return Object.fromEntries(PLACEMENTS.map((placement) => [placement, publicAd(pickAd(ads || [], { placement, listing, now, tz }), placement)]));
}

// CasaLimpia's service area (their request, 2026-12-03): whole cities, every neighbourhood.
export const CASA_LIMPIA_CITIES = ['Asunción', 'Fernando de la Mora', 'Lambaré', 'Limpio', 'Luque', 'Mariano Roque Alonso', 'San Lorenzo'];
export const CASA_LIMPIA_WA = 'https://wa.me/595972993999?text=Hola%20Casa%20Limpia%2C%20los%20encontr%C3%A9%20en%20Casa-Libre%20y%20quiero%20consultar%20por%20una%20limpieza';

// Before migration 031 (no ad_campaigns table): Paraguay keeps the CasaLimpia card built in (same as the 032 row).
export const FALLBACK_ADS = {
  py: [{
    id: 'builtin-casa-limpia', name: 'CasaLimpia (built in)', advertiser: 'CasaLimpia', status: 'active', priority: 0,
    placements: ['sidebar', 'mobile'], target_mode: 'areas', target_areas: CASA_LIMPIA_CITIES.map((city) => ({ city, barrio: '' })),
    days_of_week: [], hour_from: null, hour_to: null,
    label: 'Limpieza', title: 'CasaLimpia',
    body: 'Un solo proveedor para dejar el depto listo entre un inquilino y otro.', cta_label: 'Visitar sitio',
    label_en: 'Cleaning', title_en: 'CasaLimpia',
    body_en: 'One provider to get the apartment ready between tenants.', cta_label_en: 'Visit website',
    link_url: 'https://casa-limpia.com.py', whatsapp_url: CASA_LIMPIA_WA, image_url: null, logo_url: '/casa-limpia/logo-full.svg',
  }],
};

export const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
