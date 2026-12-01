// Adapter: Wasi.co FREE-PLAN agency sites (key site_wasi_cards) — e.g. agentesvip.inmo.co,
// peraigcentralcaracas.inmo.co (Venezuela, 2026-12-01).
// On the free Wasi plan (theme /css/v1/free/) every property detail page /{slug}/{id} answers a
// themed HTTP 404 "No se encontró inmueble", so the detail-page adapter (wasi_html) gets nothing.
// The site's own all-properties search still lists every property as a card, so the listing
// comes from that card: title, Tipo, Para (sale / rent), price + currency, card photo, URL + id.
// The URL slug {type}-{operation}-{zone…}-{city} gives the neighborhood and city.
// Index: GET {base}/search?order_by=created_at&order=asc&take=100&page=N&… (N = 1, 2, … until a
// page adds no new id), sorted by the Wasi property id, so the window [skip, skip+top) is stable.
// Plain HTTP to the site's own public pages only: one request at a time, a pause between pages,
// Wasi's "muchas conexiones" throttle page waited out. No keys, no geocoding (cards carry no pin).
// Port of L:/wasi-scrape/ve/custom/wasi-free-cards.mjs, wasi-cards.mjs, _wasi-search-cards.mjs.
// config: { base_url, cc, contact_name, contact_phone, default_city,
//           ves_usd_max_sale?, ves_usd_max_rent?, page_gap_ms?, max_pages? }
import { siteRow, decodeEntities, deburr, normalizePhone, countryOf, UA } from './kit.js';

const QS = 'order_by=created_at&order=asc&take=100&for_sale=0&for_rent=0&for_temporary_rent=0&for_transfer=0&lax_business_type=1';
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map(); // base -> { t, list, sitePhone }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const txt = (h) => decodeEntities(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const baseOf = (config) => {
  const b = String(config.base_url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(b)) throw new Error('wasi_cards: config.base_url is required');
  return b;
};

// Wasi answers its per-IP connection limit with 429 / 5xx or a short "muchas conexiones" page
// (sometimes with status 200 or 404): wait it out and try again instead of reading it as the end.
async function getPatient(url, tries = 6) {
  let last = null;
  for (let t = 0; t < tries; t++) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60000), headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'es,en;q=0.8' } });
      const text = await res.text();
      const throttled = res.status === 429 || res.status >= 500 || /muchas conexiones/i.test(text) || (res.status === 404 && text.length < 5000);
      if (!throttled) return { status: res.status, ok: res.ok, text };
      last = { status: res.status, ok: false, text };
    } catch (e) { last = { status: 0, ok: false, text: '', error: e }; }
    if (t < tries - 1) await sleep(Math.min(60000, 5000 * (t + 1)));
  }
  return last;
}

// The agency's own phone from the page header/footer: WhatsApp button first, then tel: links;
// a Venezuelan mobile (58 4xx…) before a landline.
export function sitePhoneFrom(html, prefix) {
  const raw = [
    ...[...String(html).matchAll(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp:\/\/send\?phone=)\+?(\d{7,15})/gi)].map((m) => m[1]),
    ...[...String(html).matchAll(/href=["']tel:([^"']+)["']/gi)].map((m) => m[1]),
  ];
  const phones = [...new Set(raw.map((x) => normalizePhone(x, prefix)).filter(Boolean))];
  return phones.find((p) => p.startsWith(`${prefix}4`)) || phones[0] || null;
}

// Card photo → the original upload: image.wasi.co/<base64 {"bucket","key","edits":{resize 480x360}}>
// re-encoded without the edits. Only property photos (key inmuebles/…), never logos (empresas/…).
export function fullImage(u) {
  const m = String(u || '').match(/^https?:\/\/image\.wasi\.co\/([A-Za-z0-9+/=_-]+)$/);
  if (!m) return null;
  try {
    const j = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    if (!j || !j.bucket || !/^inmuebles\//.test(String(j.key || ''))) return null;
    return `https://image.wasi.co/${Buffer.from(JSON.stringify({ bucket: j.bucket, key: j.key })).toString('base64')}`;
  } catch { return null; }
}

// "22,500" / "140.000" / "1.250.000,00" / "22,500.00" → number
export function amount(s) {
  let x = String(s || '').replace(/\s/g, '');
  if (!x) return null;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(x)) x = x.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(x)) x = x.replace(',', '.');
  else x = x.replace(/,/g, '');
  const n = Number(x);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

// One search page → cards
export function parseCards(html, base) {
  const out = [];
  const host = new URL(base).host.replace(/^www\./, '');
  for (const p of String(html).split(/<div class="item">/i).slice(1)) {
    const seg = p.slice(0, 8000);
    const a = seg.match(/href=["'](https?:\/\/([^/"']+))?\/([a-z0-9][a-z0-9-]*)\/(\d{5,9})\/?["']/i);
    if (!a) continue;
    if (a[2] && a[2].replace(/^www\./, '') !== host) continue;
    const slug = a[3].toLowerCase();
    const id = a[4];
    const title = txt((seg.match(/<h2[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i) || [])[1] || '');
    const img = decodeEntities((seg.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || '');
    const country = txt((seg.match(/<p class="ubicacion"[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || '');
    const tipo = txt((seg.match(/<strong>\s*Tipo:\s*<\/strong>([\s\S]*?)<\/p>/i) || [])[1] || '');
    const para = txt((seg.match(/<strong>\s*Para:\s*<\/strong>([\s\S]*?)<\/p>/i) || [])[1] || '');
    const prices = [...seg.matchAll(/<p[^>]*>\s*<strong>\s*([^<]*?)\s*<\/strong>\s*<span>([\s\S]*?)<\/span>\s*<\/p>/gi)]
      .map((m) => ({ label: txt(m[1]), text: txt(m[2].replace(/<small>[\s\S]*?<\/small>/i, '')), code: txt((m[2].match(/<small>([\s\S]*?)<\/small>/i) || [])[1] || '').toUpperCase() }));
    out.push({ id, slug, url: `${base}/${slug}/${id}`, title, image: img, country, tipo, para, prices });
  }
  return out;
}

async function getIndex(config) {
  const base = baseOf(config);
  const hit = cache.get(base);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit;
  const C = countryOf(config);
  const gap = Number(config.page_gap_ms) || 1500;
  const maxPages = Number(config.max_pages) || 100;
  const found = new Map();
  let sitePhone = null;
  for (let p = 1; p <= maxPages; p++) {
    if (p > 1) await sleep(gap);
    const r = await getPatient(`${base}/search?${QS.replace('&for_sale', `&page=${p}&for_sale`)}`);
    if (!r || !r.ok) {
      if (p === 1) throw new Error(`wasi_cards: ${base}/search answered HTTP ${r ? r.status : 0}`);
      break;
    }
    if (p === 1) sitePhone = sitePhoneFrom(r.text, C.prefix);
    let added = 0;
    for (const c of parseCards(r.text, base)) if (!found.has(c.id)) { found.set(c.id, c); added++; }
    if (!added) break;
  }
  // only this country's properties (a few agencies also list abroad: "United States", "Spain"…)
  const list = [...found.values()]
    .filter((c) => !c.country || deburr(c.country) === deburr(C.name))
    .sort((x, y) => Number(x.id) - Number(y.id));
  const entry = { t: Date.now(), list, sitePhone };
  cache.set(base, entry);
  return entry;
}

const OP_TOKENS = new Set(['venta', 'alquiler', 'alquileres', 'arriendo', 'permuta', 'permutar', 'traspaso']);
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'en']);
// slug endings that are one place (Wasi Venezuela city names); value = display name
const MULTI = {
  'valles-del-tuy': 'Valles del Tuy', 'altos-mirandinos': 'Altos Mirandinos', 'costa-mirandina': 'Costa Mirandina',
  'costa-araguena': 'Costa Aragüeña', 'punto-fijo': 'Punto Fijo', 'puerto-cabello': 'Puerto Cabello', 'puerto-la-cruz': 'Puerto La Cruz',
  'puerto-ordaz': 'Puerto Ordaz', 'puerto-ayacucho': 'Puerto Ayacucho', 'la-guaira': 'La Guaira', 'catia-la-mar': 'Catia La Mar',
  'san-carlos': 'San Carlos', 'san-cristobal': 'San Cristóbal', 'san-felix': 'San Félix', 'san-diego': 'San Diego',
  'san-fernando-de-apure': 'San Fernando de Apure', 'san-juan-de-los-morros': 'San Juan de los Morros', 'punta-de-mata': 'Punta de Mata',
  'villa-de-cura': 'Villa de Cura', 'la-victoria': 'La Victoria', 'ciudad-guayana': 'Ciudad Guayana', 'ciudad-bolivar': 'Ciudad Bolívar',
  'ciudad-ojeda': 'Ciudad Ojeda', 'el-tigre': 'El Tigre', 'palo-negro': 'Palo Negro', 'santa-ana': 'Santa Ana', 'santa-rita': 'Santa Rita', 'santa-lucia': 'Santa Lucía', 'santa-cruz': 'Santa Cruz', 'san-antonio-de-los-altos': 'San Antonio de los Altos', 'san-felipe': 'San Felipe', 'san-joaquin': 'San Joaquín', 'los-guayos': 'Los Guayos', 'la-asuncion': 'La Asunción', 'el-hatillo': 'El Hatillo', 'rio-chico': 'Río Chico', 'tacarigua-de-mamporal': 'Tacarigua de Mamporal', 'el-tigrito': 'El Tigrito', 'el-vigia': 'El Vigía', 'el-pao': 'El Pao',
  'los-teques': 'Los Teques', 'los-roques': 'Los Roques', 'archipielago-los-roques': 'Los Roques', 'santa-teresa-del-tuy': 'Santa Teresa del Tuy',
  'margarita-sureste': 'Isla de Margarita', 'margarita-noreste': 'Isla de Margarita', 'margarita-noroeste': 'Isla de Margarita',
  'margarita-suroeste': 'Isla de Margarita', 'parque-nacional-morrocoy': 'Parque Nacional Morrocoy', 'nacional-morrocoy': 'Parque Nacional Morrocoy',
};
const ACCENT = {
  maturin: 'Maturín', merida: 'Mérida', lecheria: 'Lechería', cumana: 'Cumaná', carupano: 'Carúpano', cua: 'Cúa', choroni: 'Choroní',
  tucupita: 'Tucupita', barquismeto: 'Barquisimeto', higuerote: 'Higuerote', tachira: 'Táchira', anzoategui: 'Anzoátegui', falcon: 'Falcón',
  guarico: 'Guárico', bolivar: 'Bolívar', chacao: 'Chacao', catia: 'Catia', mamporal: 'Mamporal', tinaquillo: 'Tinaquillo',
};
const word = (w, i) => (/^(i|ii|iii|iv|vi|vii|viii|ix)$/.test(w) && i > 0 ? w.toUpperCase() : i > 0 && SMALL.has(w) ? w : ACCENT[w] || (w.charAt(0).toUpperCase() + w.slice(1)));
const titled = (tokens) => tokens.map(word).join(' ');

// "casa-venta-los-guaritos-maturin" → { type: 'casa', op: 'sale', zone: 'Los Guaritos', city: 'Maturín' }
export function parseSlug(slug) {
  const t = String(slug || '').toLowerCase().split('-').filter(Boolean);
  const oi = t.findIndex((w) => OP_TOKENS.has(w));
  const type = oi > 0 ? t.slice(0, oi).join(' ') : null;
  const op = oi < 0 ? null : /alquiler|arriendo/.test(t[oi]) ? 'rent' : 'sale';
  let loc = oi < 0 ? [] : t.slice(oi + 1);
  if (loc[0] === 'temporal') loc = loc.slice(1);
  if (loc[0] === 'y' && OP_TOKENS.has(loc[1])) loc = loc.slice(2);
  let city = null, zone = [];
  for (const n of [6, 5, 4, 3, 2]) {
    if (loc.length < n) continue;
    const k = loc.slice(-n).join('-');
    if (MULTI[k]) { city = MULTI[k]; zone = loc.slice(0, -n); break; }
  }
  if (!city && loc.length) {
    const last = loc[loc.length - 1];
    if (last.length >= 3 && !SMALL.has(last) && !/^\d+$/.test(last)) { city = word(last, 0); zone = loc.slice(0, -1); }
  }
  // the zone repeats the city ("maturin-maturin", "guatire-guatire") → no separate neighborhood
  let zoneName = zone.length ? titled(zone) : null;
  if (zoneName && city && deburr(zoneName) === deburr(city)) zoneName = null;
  return { type, op, zone: zoneName, city };
}

const TYPE_FIX = [
  [/apartaestudio|estudio|anexo|^ph$|habitacion/, 'departamento'],
  [/town ?house|cabana|bungalow|chalet/, 'casa'],
  [/hotel|hostal|posada/, 'hotel'],
  [/seleccione/, ''],
];
function typeLabel(raw) {
  const t = deburr(raw).replace(/^[-\s]+/, '');
  for (const [re, v] of TYPE_FIX) if (re.test(t)) return v || null;
  return raw || null;
}

// The price block for the operation; Venezuelan agencies type US$ amounts with the bolívar code
// (VES/VEB "Bs.140.000" for a US$140,000 flat): a bolívar amount below a real bolívar price is US$.
function pickPrice(card, isRent, config) {
  const want = isRent ? /alquiler|arriendo/i : /venta/i;
  const block = card.prices.find((p) => want.test(p.label)) || card.prices[0];
  if (!block || /consultar|convenir|a tratar/i.test(block.text)) return { price: null, currency: null, raw: block || null };
  const m = block.text.match(/(\d[\d.,\s]*\d|\d)/);
  const value = m ? amount(m[1]) : null;
  if (!value) return { price: null, currency: null, raw: block };
  const code = block.code || (/US\$|USD/i.test(block.text) ? 'USD' : /Bs/i.test(block.text) ? 'VES' : /\$/.test(block.text) ? 'USD' : '');
  let currency;
  if (code === 'USD' || code === '$' || code === 'US$') currency = 'USD';
  else if (/^(VES|VEB|VEF|BS)/.test(code)) {
    const max = isRent ? Number(config.ves_usd_max_rent) || 20000 : Number(config.ves_usd_max_sale) || 3000000;
    currency = value < max ? 'USD' : 'VES';
  } else return { price: null, currency: null, raw: block };   // EUR / MXN / unknown: no reliable conversion
  return { price: value, currency, raw: block };
}

async function fetchPage(config, filters = {}, skip = 0, top = 50) {
  const { list, sitePhone } = await getIndex(config);
  const cls = String(filters?.class || 'all').toLowerCase();
  const rentOf = (c) => (/alquiler|arriendo/i.test(c.para) ? true : /venta|permut|traspaso/i.test(c.para) ? false : parseSlug(c.slug).op === 'rent');
  const all = cls === 'rent' ? list.filter(rentOf) : cls === 'sale' ? list.filter((c) => !rentOf(c)) : list;
  const items = all.slice(skip, skip + top).map((c) => ({ ...c, sitePhone }));
  return { total: all.length, items };
}

function mapListing(it, { source, config = {}, pygPerUsd } = {}) {
  const s = parseSlug(it.slug);
  const isRent = /alquiler|arriendo/i.test(it.para) ? true : /venta|permut|traspaso/i.test(it.para) ? false : s.op === 'rent';
  const { price, currency, raw } = pickPrice(it, isRent, config);
  const img = fullImage(it.image);
  return siteRow({
    id: it.id,
    url: it.url,
    title: it.title || null,
    description: null,
    price, currency,
    listingType: isRent ? 'rent' : 'sale',
    propertyType: typeLabel(it.tipo) || (s.type && !/seleccione/.test(s.type) ? s.type : null),
    city: s.city || null,
    neighborhood: s.zone || null,
    phone: config.contact_phone || it.sitePhone || null,
    images: img ? [img] : [],
    extra: { platform: 'wasi', wasi_plan: 'free', same_as: `wasi:${it.id}`, card: { tipo: it.tipo, para: it.para, prices: it.prices, country: it.country }, price_block: raw },
  }, { source, config: { platform: 'wasi', ...config }, pygPerUsd });
}

export default { fetchPage, mapListing };
