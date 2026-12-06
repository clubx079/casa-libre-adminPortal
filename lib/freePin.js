// Map pin for a scraped listing whose source gives no map point (owner 2026-12-06: "use the free
// tools to fix the locations, no paid API"; shown as a normal pin, never labelled approximate).
// Free OpenStreetMap Nominatim only: at most 1 request per second, answers kept in memory, and
// any failure simply leaves the listing without a pin (the scrape never waits on it for long).
// Neighbourhood first (pin spread inside it), else the town (pin spread inside it). Each pin is
// stable per listing, so a re-scrape gives the same point and pins never stack on one spot.
import crypto from 'crypto';

const COUNTRY = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
// El Salvador's towns come back as 'district' (its 2024 municipal reform)
const TOWN = new Set(['city', 'town', 'village', 'hamlet', 'municipality', 'suburb', 'locality', 'district']);
const AREA = new Set(['suburb', 'neighbourhood', 'quarter', 'city_district', 'hamlet', 'village', 'residential', 'borough', 'locality', 'isolated_dwelling', 'allotments', 'town']);
const ALIAS = { santani: 'San Estanislao', 'j. augusto saldivar': 'Julián Augusto Saldívar', 'j. a. saldivar': 'Julián Augusto Saldívar', cde: 'Ciudad del Este', 'campo 9': 'Doctor Juan Eulogio Estigarribia', 'asuncion d.c': 'Asunción', cochabamba: 'Ciudad Cochabamba' };
const ABBR = [[/\bcnel\.?\s*/gi, 'Coronel '], [/\bcapt[aá]n\.?\s*|\bcpt[aá]n\.?\s*|\bcap\.\s*/gi, 'Capitán '], [/\bmcal\.?\s*/gi, 'Mariscal '], [/\bgral\.?\s*/gi, 'General '], [/\bpdte\.?\s*|\bpte\.\s*/gi, 'Presidente '], [/\bsta\.\s*/gi, 'Santa '], [/\bsto\.\s*/gi, 'Santo '], [/\bdr\.\s*/gi, 'Doctor ']];

export const clean = (s) => ABBR.reduce((t, [re, w]) => t.replace(re, w), String(s || '')).replace(/\s+/g, ' ').trim();
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const km = (a, b) => { const R = 6371, t = Math.PI / 180; const x = (b.lng - a.lng) * t * Math.cos(((a.lat + b.lat) / 2) * t), y = (b.lat - a.lat) * t; return R * Math.hypot(x, y); };

// stable point up to maxKm from the centre, kept inside the area's box
export function spread(id, c, bbox, maxKm) {
  const h = crypto.createHash('sha1').update(String(id)).digest();
  const ang = (h[0] / 255) * 2 * Math.PI, rad = Math.sqrt(h[1] / 255) * maxKm;
  let lat = c.lat + (rad / 111) * Math.sin(ang);
  let lng = c.lng + (rad / (111 * Math.cos((c.lat * Math.PI) / 180))) * Math.cos(ang);
  if (bbox) { const [s, n, w, e] = bbox; lat = Math.min(n, Math.max(s, lat)); lng = Math.min(e, Math.max(w, lng)); }
  return { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
}

// the result's own name must be the listing's town ("Asunción" once gave "Nueva Asunción", Luque)
export function namedAs(hitName, cityName) {
  const first = fold(String(hitName).split(',')[0]), want = fold(cityName);
  const words = want.split(/[^a-z]+/).filter((w) => w.length >= 5);
  return first.includes(want) || want.includes(first) || words.some((w) => first.includes(w));
}

const cache = new Map();
let chain = Promise.resolve();
let last = 0;
async function lookup(cc, q, extra = '', fetchImpl = fetch) {
  const key = `${cc}|${q}|${extra}`;
  if (cache.has(key)) return cache.get(key);
  const run = chain.then(async () => {
    const wait = 1100 - (Date.now() - last); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=${cc}&q=${encodeURIComponent(q)}${extra}`;
    const r = await fetchImpl(url, { headers: { 'User-Agent': 'casa-libre-geocoder/1.0', 'Accept-Language': 'es' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`nominatim ${r.status}`);
    const j = await r.json();
    return j[0] ? { lat: +j[0].lat, lng: +j[0].lon, bbox: j[0].boundingbox.map(Number), kind: j[0].addresstype || j[0].type, name: j[0].display_name } : null;
  });
  chain = run.catch(() => {});
  const hit = await run;           // a failed call is not cached: the next listing tries again
  if (cache.size > 5000) cache.clear();
  cache.set(key, hit);
  return hit;
}

/** { latitude, longitude } for a listing without a map point, or null. Never throws. */
export async function freePin({ id, city, neighborhood, country, fetchImpl = fetch }) {
  try {
    const cc = String(country || '').toLowerCase(), name = COUNTRY[cc];
    const c = clean(city), b = clean(neighborhood);
    if (!name || !c || !id) return null;
    const cityName = ALIAS[fold(c)] || c;
    const town = (h) => (h && TOWN.has(h.kind) && namedAs(h.name, cityName) ? h : null);
    const hit = town(await lookup(cc, `${cityName}, ${name}`, '&featureType=settlement', fetchImpl))
      || town(await lookup(cc, cityName, '&featureType=city', fetchImpl));
    if (!hit) return null;
    if (b && fold(b) !== fold(c) && fold(b) !== 'centro') {
      const h = await lookup(cc, `${b}, ${c}, ${name}`, '', fetchImpl);
      if (h && AREA.has(h.kind) && km(h, hit) < 5 && km(h, hit) > 0.05) {
        const p = spread(id, h, h.bbox, 0.45);
        return { latitude: p.lat, longitude: p.lng };
      }
    }
    const diag = km({ lat: hit.bbox[0], lng: hit.bbox[2] }, { lat: hit.bbox[1], lng: hit.bbox[3] });
    const p = spread(id, hit, hit.bbox, Math.min(1.5, Math.max(0.4, diag / 8)));
    return { latitude: p.lat, longitude: p.lng };
  } catch {
    return null;
  }
}

export function _resetFreePinCache() { cache.clear(); last = 0; }
