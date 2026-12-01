// Shared kit for the per-agency site adapters (lib/adapters/sites/*.js, 2026-12-01).
// Every site adapter follows the same contract as the other adapters (scrape.js runs them all
// through the same pipeline: validation / quarantine, duplicates, photo check, watermark
// cleaning, stamp, cost limit):
//   fetchPage(config, filters, skip, top) → { total, items }      (the window [skip, skip+top))
//   mapListing(item, { source, config, pygPerUsd }) → { external_id, row, images, hashInput }
// Build the row with siteRow() so every adapter fills the pipeline's fields the same way.
// Plain ESM with .js imports (no 'server-only', no '@/' paths) so it also runs under node/vitest.

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

// Per-country settings (phone country code, local currency, country name stored on listings).
export const COUNTRY = {
  py: { name: 'Paraguay', prefix: '595', currency: 'PYG' },
  bo: { name: 'Bolivia', prefix: '591', currency: 'BOB' },
  uy: { name: 'Uruguay', prefix: '598', currency: 'UYU' },
  ve: { name: 'Venezuela', prefix: '58', currency: 'VES' },
  sv: { name: 'El Salvador', prefix: '503', currency: 'USD' },
};
export const countryOf = (config = {}) => COUNTRY[String(config.cc || '').toLowerCase()] || COUNTRY.py;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GET with a browser user-agent, retries on 429 / 5xx / network errors, timeout.
export async function fetchText(url, { tries = 3, headers = {}, timeoutMs = 25000, method = 'GET', body } = {}) {
  let last;
  for (let a = 0; a < tries; a++) {
    try {
      const res = await fetch(url, { method, body, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'es,en;q=0.8', ...headers } });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status} @ ${url}`);
      if (!res.ok) { const e = new Error(`HTTP ${res.status} @ ${url}`); e.status = res.status; throw e; }
      return await res.text();
    } catch (e) {
      last = e;
      if (e.status && e.status < 500 && e.status !== 429) throw e;   // 4xx other than 429: no retry
      if (a < tries - 1) await sleep(1200 * (a + 1));
    }
  }
  throw last;
}
export const fetchJson = async (url, opts = {}) => JSON.parse(await fetchText(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } }));

// bounded-concurrency map (keeps order)
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch { out[k] = null; } }
  }));
  return out;
}

export const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = Number(String(v).replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', sup2: '²', deg: '°', nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '–', mdash: '—', hellip: '…', ordm: 'º', ordf: 'ª' };
export function decodeEntities(s) {
  if (!s) return s;
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z][a-z0-9]*);/gi, (m, n) => (n in ENT ? ENT[n] : m));
}
export const stripHtml = (h) => (h ? decodeEntities(String(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim() || null : null);
export const deburr = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Phone → digits with the country code (e.g. 0981 123 456 → 595981123456; 58 0424… → 58424…).
export function normalizePhone(raw, prefix) {
  let d = String(raw ?? '').replace(/\D/g, '');
  const p = String(prefix || '').replace(/\D/g, '');
  if (!d) return null;
  if (!p) return d.length >= 7 ? d : null;
  if (d.startsWith('00' + p)) d = d.slice(2);
  if (d.startsWith(p + '0')) d = p + d.slice(p.length + 1);
  else if (d.startsWith('0')) d = p + d.slice(1);
  else if (!d.startsWith(p)) d = p + d;
  return d.length >= p.length + 6 && d.length <= p.length + 11 ? d : null;
}
// First wa.me / api.whatsapp.com number on a page (the WhatsApp button), normalized.
export function whatsappFrom(html, prefix) {
  const m = String(html || '').match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp:\/\/send\?phone=)\+?(\d{7,15})/i);
  return m ? normalizePhone(m[1], prefix) : null;
}

// "US$ 120.000" / "Gs. 850.000.000" / "Bs 450.000" / "$U 12.000" / "Consultar" → { price, currency }
export function parseMoney(text, localCurrency = null) {
  const s = decodeEntities(String(text || '')).replace(/\s+/g, ' ').trim();
  if (!s || /consult|convenir|a tratar|negociable$/i.test(s)) return { price: null, currency: null };
  const m = s.match(/(US\$|U\$S|USD|u\$d|\$U|UYU|Gs\.?|₲|PYG|Bs\.?S?|BOB|VES|\$)?\s*([\d][\d.,\s]*\d|\d)\s*(US\$|USD|u\$d|Gs\.?|PYG|Bs\.?|BOB|UYU)?/i);
  if (!m) return { price: null, currency: null };
  const sym = (m[1] || m[3] || '').toLowerCase();
  let digits = m[2].replace(/\s/g, '');
  digits = digits.replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, '');
  const price = digits ? Number(digits) : null;
  let currency = null;
  if (/us\$|u\$s|usd|u\$d/.test(sym)) currency = 'USD';
  else if (/gs|₲|pyg/.test(sym)) currency = 'PYG';
  else if (/^bs|bob/.test(sym)) currency = localCurrency === 'VES' ? 'VES' : 'BOB';
  else if (/\$u|uyu/.test(sym)) currency = 'UYU';
  else if (sym === '$') currency = localCurrency === 'UYU' || localCurrency === 'USD' ? localCurrency : 'USD';
  else currency = /USD|d[oó]lar/i.test(s) ? 'USD' : localCurrency;
  return { price: Number.isFinite(price) && price > 0 ? price : null, currency: price ? currency : null };
}

// Spanish property-type label → the app's canon (same words as the other adapters).
export function canonType(raw) {
  const t = deburr(raw);
  if (!t) return null;
  if (/loteamiento|fraccionamiento/.test(t)) return 'loteamiento';
  if (/terreno|lote|parcela|solar/.test(t)) return 'terreno';
  if (/duplex/.test(t)) return 'dúplex';
  if (/departamento|apartamento|depto|monoambiente|penthouse|piso|flat|apto/.test(t)) return 'departamento';
  if (/galpon|deposito|tinglado|bodega|nave/.test(t)) return 'depósito';
  if (/oficina|consultorio/.test(t)) return 'oficina';
  if (/local|salon|comercial|tienda/.test(t)) return 'local comercial';
  if (/edificio/.test(t)) return 'edificio';
  if (/campo|estancia|chacra|granja|finca|hacienda|quinta rural|rural/.test(t)) return 'campo';
  if (/condominio|barrio cerrado/.test(t)) return 'condominio';
  if (/casa|chalet|residencia|vivienda|quinta|townhouse/.test(t)) return 'casa';
  return String(raw).trim().toLowerCase();
}
export const isRentText = (s) => /alquiler|arriendo|renta|rent|anticr/i.test(String(s || ''));

// The listing row the pipeline expects, with every field set the same way for all site adapters.
// f = { id, url, title, description, price, currency, listingType: 'sale'|'rent', propertyType,
//       bedrooms, bathrooms, parking, coveredArea, landArea, city, neighborhood, province, address,
//       lat, lng, phone, contactName, images: [url,…], extra }  ·  config = the source's config
export function siteRow(f, { source, config = {}, pygPerUsd } = {}) {
  const C = countryOf(config);
  const id = String(f.id);
  const ptype = canonType(f.propertyType) || canonType(f.title) || null;
  const isLand = ptype === 'terreno' || ptype === 'campo' || ptype === 'loteamiento';
  const price = num(f.price);
  const currency = price ? (f.currency || C.currency) : null;
  const rate = Number(pygPerUsd) || null;   // the country's local currency per US$ (scrape.js passes it)
  const priceUsd = !price ? null : currency === 'USD' ? price : rate ? Math.round(price / rate) : null;
  const listingType = f.listingType === 'rent' || f.listingType === 'sale' ? f.listingType : (isRentText(f.title) ? 'rent' : 'sale');
  const lat = num(f.lat), lng = num(f.lng);
  const pin = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 0.01 && Math.abs(lng) > 0.01 ? [lat, lng] : [null, null];
  const phone = normalizePhone(f.phone, C.prefix) || normalizePhone(config.contact_phone, C.prefix) || null;
  const covered = num(f.coveredArea), land = num(f.landArea);
  const images = [...new Set((f.images || []).filter((u) => /^https?:\/\//i.test(String(u || ''))))].slice(0, Number(config.max_images) || 15)
    .map((u, i) => ({ source_url: u, position: i, is_feature: i === 0 }));
  const row = {
    source_id: source.id,
    external_id: id,
    external_url: f.url || null,
    origin: 'scraped',
    slug: `${String(source.key).replace(/_/g, '-')}-${id}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 120),
    address: f.address || [f.neighborhood, f.city].filter(Boolean).join(', ') || f.title || 'Sin dirección',
    seo_title: f.title || null,
    latitude: pin[0],
    longitude: pin[1],
    price,
    currency,
    price_usd: priceUsd,
    listing_type: listingType,
    price_period: listingType === 'rent' ? 'month' : null,
    bedrooms: num(f.bedrooms),
    bathrooms: num(f.bathrooms),
    parking_spaces: num(f.parking),
    floor_area: isLand ? null : covered,
    covered_area: isLand ? null : covered,
    land_area: isLand ? (land ?? covered) : (land ?? null),
    city: f.city || config.default_city || null,
    province: f.province || null,
    country: C.name,
    neighborhood: f.neighborhood || null,
    property_type: ptype,
    description: f.description ? String(f.description).slice(0, 8000) : null,
    features: [],
    status: 'published',
    property_status: 'available',
    admin_status: 'active',
    contact_name: f.contactName || config.contact_name || source.name || null,
    contact_phone: phone,
    raw_data: { platform: config.platform || 'site', site: config.base_url || null, ...(f.extra || {}) },
  };
  const hashInput = JSON.stringify({ price, currency, listingType, beds: row.bedrooms, baths: row.bathrooms, area: covered ?? land, title: f.title || null, pin, phone, imgs: images.map((x) => x.source_url) });
  return { external_id: id, row, images, hashInput };
}
