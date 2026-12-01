// Adapter: any Wasi.co agency site, any country (wasi_html) — e.g. the RE/MAX Venezuela
// offices' own Wasi sites (remaxvipchacao.inmo.co, remaxhabitat.com…), used instead of
// remax.com.ve, which refuses automated access (2026-12-01), and the Wasi agencies of
// Paraguay, Bolivia, Uruguay, Venezuela and El Salvador found on Dec 1 2026.
// Same site engine as Habitamia (lib/adapters/habitamia.js, Paraguay): each SSR detail page
// carries the data. What differs per country comes from scrape_sources.config:
//   base_url        the agency's Wasi site
//   country         'Venezuela' / 'Paraguay' / 'Bolivia' / 'Uruguay' / 'El Salvador' (stored on the listing)
//   phone_prefix    '58' / '595' / '591' / '598' / '503' — WhatsApp / phone numbers normalized to it
//   local_currency  'VES' / 'PYG' / 'BOB' / 'UYU' / 'USD' — a price shown in the local money
//   contact_name    fallback when the page shows no agent name
//   contact_phone   fallback when the page shows no phone
//   index           'sitemap' | 'search' | (default) auto — see below
// Listing index: the site's sitemap.xml (one request). Wasi caps the sitemap at 500 properties, so
// a site whose sitemap is full is indexed with its own all-properties search instead
// (/search?order_by=created_at&order=asc&take=100&page=N, oldest first = a stable order where new
// listings land at the end); only the result pages that cover the requested window are fetched.
// Also takes the agency's own map pin (the page's "latitude"/"longitude") when it has one.
import {
  parseDetail, canonType, parseSlug, titleZone, num, deburr, decodeEntities,
} from './habitamia';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const PAGE = 100;            // search cards per page (take=100)
const SITEMAP_CAP = 490;     // a sitemap with this many properties is (probably) Wasi's 500 cap
const SEARCH_QS = 'order_by=created_at&order=asc&take=100&for_sale=0&for_rent=0&for_temporary_rent=0&for_transfer=0&lax_business_type=1';
const indexCache = new Map(); // base -> { t, list, mode }
const pageCache = new Map();  // base|page -> { t, cards }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GET a Wasi page. Wasi answers 429 / 502 / 504, or a short "muchas conexiones" page (sometimes
// with status 404), when hit fast: those are waited out and retried; a real 404 is not.
async function wasiGet(url, { tries = 4, timeoutMs = 30000 } = {}) {
  let last;
  for (let a = 0; a < tries; a++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'es,en;q=0.8' },
        redirect: 'follow', signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      const busy = res.status === 429 || res.status >= 500 || (text.length < 5000 && /muchas conexiones/i.test(text));
      if (!busy) {
        if (!res.ok) { const e = new Error(`Wasi ${res.status} @ ${url}`); e.status = res.status; throw e; }
        return { text, url: res.url || url };
      }
      last = new Error(`Wasi busy ${res.status} @ ${url}`);
    } catch (e) {
      if (e.status) throw e;
      last = e;
    }
    if (a < tries - 1) await sleep(2000 * 2 ** a);
  }
  throw last;
}

// bounded-concurrency map (keeps order; fn handles its own errors)
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

const SKIP_SLUG = /^(blog|asesor|asesores|agente|agentes|main|s|search|get-pdf)$/i;
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

// sitemap.xml → [{ id, url, slug }] (every /<slug>/<6-9 digit id> loc, sitemap order)
export function parseWasiSitemap(xml, base) {
  const out = []; const seen = new Set();
  for (const m of String(xml || '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    const u = m[1].match(/^https?:\/\/[^/]+\/([a-z0-9][a-z0-9-]*)\/(\d{6,9})\/?$/i);
    if (!u || SKIP_SLUG.test(u[1]) || seen.has(u[2])) continue;
    seen.add(u[2]);
    out.push({ id: u[2], url: `${base}/${u[1]}/${u[2]}`, slug: u[1] });
  }
  return out;
}

// a search result page → its property cards in page order [{ id, url, slug }]
export function parseSearchCards(html, base) {
  const host = hostOf(base);
  const out = []; const seen = new Set();
  for (const m of String(html || '').matchAll(/href=["'](https?:\/\/[^/"']+)?\/([a-z0-9][a-z0-9-]*)\/(\d{6,9})\/?["']/gi)) {
    if (m[1] && hostOf(m[1]) !== host) continue;
    if (SKIP_SLUG.test(m[2]) || seen.has(m[3])) continue;
    seen.add(m[3]);
    out.push({ id: m[3], url: `${base}/${m[2]}/${m[3]}`, slug: m[2] });
  }
  return out;
}

const baseOf = (config) => {
  const base = String(config.base_url || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('wasi_html: config.base_url is required');
  return base;
};

async function getIndex(config) {
  const base = baseOf(config);
  const cached = indexCache.get(base);
  if (cached && Date.now() - cached.t < 600000) return cached;
  let list = [];
  try { list = parseWasiSitemap((await wasiGet(config.sitemap || `${base}/sitemap.xml`)).text, base); } catch (e) {
    if (config.index === 'sitemap') throw e;
  }
  const mode = config.index === 'search' || config.index === 'sitemap' ? config.index : (list.length >= SITEMAP_CAP || !list.length ? 'search' : 'sitemap');
  const idx = { t: Date.now(), base, list, mode };
  indexCache.set(base, idx);
  return idx;
}

async function searchPage(base, p) {
  const key = `${base}|${p}`;
  const c = pageCache.get(key);
  if (c && Date.now() - c.t < 900000) return c.cards;
  const url = `${base}/search?${SEARCH_QS.replace('&for_sale', `&page=${p}&for_sale`)}`;
  let cards = parseSearchCards((await wasiGet(url, { tries: 3, timeoutMs: 90000 })).text, base);
  if (!cards.length) { await sleep(5000); cards = parseSearchCards((await wasiGet(url, { tries: 3, timeoutMs: 90000 })).text, base); }
  if (cards.length) pageCache.set(key, { t: Date.now(), cards });   // an empty page may be a throttle page: not cached
  return cards;
}

// The window [skip, skip+top) of the site's catalogue + the catalogue size (exact once the last
// search page has been seen; until then "at least one more page").
async function windowOf(config, skip, top) {
  const idx = await getIndex(config);
  if (idx.mode === 'sitemap') return { total: idx.list.length, cards: idx.list.slice(skip, skip + top) };
  const first = Math.floor(skip / PAGE) + 1;
  const last = Math.floor((skip + top - 1) / PAGE) + 1;
  const cards = []; let end = null;
  try {
    for (let p = first; p <= last; p++) {
      const pc = await searchPage(idx.base, p);
      cards.push(...pc);
      if (pc.length < PAGE) { end = (p - 1) * PAGE + pc.length; break; }
    }
  } catch (e) {
    if (idx.list.length && first === 1 && !cards.length) {   // search broken: the (capped) sitemap still works
      return { total: idx.list.length, cards: idx.list.slice(skip, skip + top) };
    }
    throw e;
  }
  if (first === 1 && !cards.length && idx.list.length) {   // page 1 empty (throttled?) while the sitemap lists properties
    return { total: idx.list.length, cards: idx.list.slice(skip, skip + top) };
  }
  const off = skip - (first - 1) * PAGE;
  return { total: end ?? Math.max(idx.list.length, last * PAGE + PAGE), cards: cards.slice(off, off + top) };
}

// another country's number: international form ("+1 407…", "001…") or too long for a local one
const isForeign = (raw, d, p) => !d.startsWith(p) && !d.startsWith('0') && (/^\s*(\+|00)/.test(String(raw ?? '')) || d.length >= 11);

// "58 0424 1727210" / "04241727210" / "4241727210" → "584241727210" (prefix = country code)
export function normalizePhone(raw, prefix) {
  let d = String(raw ?? '').replace(/\D/g, '');
  const p = String(prefix || '').replace(/\D/g, '');
  if (!d || !p) return d || null;
  if (d.startsWith('00')) d = d.slice(2);
  if (isForeign(raw, d, p)) return null;                           // +1 407… on a Venezuelan site: not this country's
  if (d.startsWith('00' + p)) d = d.slice(2);
  if (d.startsWith(p + '0')) d = p + d.slice(p.length + 1);      // 58 0424… → 58 424…
  else if (d.startsWith('0')) d = p + d.slice(1);                  // 0424… → 58 424…
  else if (!d.startsWith(p)) d = p + d;
  return d.length >= p.length + 7 && d.length <= p.length + 11 ? d : null;
}

// Mobile (WhatsApp-able) numbers per country code, after the code.
const MOBILE = { 58: /^4/, 595: /^9/, 591: /^[67]/, 598: /^9/, 503: /^[67]/ };
const isMobile = (d, prefix) => !!(prefix && MOBILE[prefix] && d.startsWith(prefix) && MOBILE[prefix].test(d.slice(prefix.length)));

// The detail list in page order: [[label, value], …] (labels can repeat, e.g. two "Municipio")
function detailPairs(html) {
  return [...String(html).matchAll(/<li[^>]*><strong>\s*([^<:]+?)\s*:?\s*<\/strong>\s*([^<]*)<\/li>/gi)]
    .map((m) => [deburr(m[1]), decodeEntities(m[2].trim())]);
}

// "123 m²" / "1.500 m2" / "3 Hectáreas" / "183000 Varas" → m² (an unknown unit → null)
export function areaOf(v) {
  if (v == null || v === '') return null;
  const t = deburr(decodeEntities(String(v)));
  const m = t.match(/\d[\d.,]*/);
  if (!m) return null;
  let x = m[0].replace(/[.,]$/, '');
  const dec = Math.max(x.lastIndexOf('.'), x.lastIndexOf(','));   // the last separator is the decimal one…
  if (/^\d{1,3}([.,]\d{3})+$/.test(x)) x = x.replace(/[.,]/g, '');  // …unless it is a thousands one
  else if (dec >= 0) x = `${x.slice(0, dec).replace(/[.,]/g, '')}.${x.slice(dec + 1)}`;
  const n = Number(x);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = t.slice(m.index + m[0].length);
  if (/hect|ha/.test(unit)) return Math.round(n * 10000);
  if (/vara/.test(unit)) return Math.round(n * 0.6987);
  if (/acre/.test(unit)) return Math.round(n * 4046.86);
  if (!unit.trim() || /m2|m²|mts|metro|m/.test(unit)) return Math.round(n * 100) / 100;
  return null;
}

// "140,000" / "1.250.000,00" / "1,250,000.50" / "26000" → number (cents dropped)
function amountOf(s) {
  let x = String(s || '').trim();
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(x)) x = x.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(x)) x = x.replace(',', '.');
  else x = x.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Math.round(Number(x));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// The money a price block is in: the words Wasi writes after the amount first ("Dólares Americanos",
// "Pesos Uruguayos", "Bolivianos", "Guaraníes", "Bolívares"), then the symbol.
function currencyOf(text, sym, localCurrency) {
  if (/bolivianos?/i.test(text)) return 'BOB';
  if (/d[oó]lar|US\$|U\$S|U\$D|\bUSD\b/i.test(text)) return 'USD';
  if (/pesos? uruguayos?|\$U\b|\bUYU\b/i.test(text)) return 'UYU';
  if (/guaran[ií]|\bPYG\b|₲/i.test(text)) return 'PYG';
  if (/bol[ií]var|\bVES\b|\bVEF\b/i.test(text)) return 'VES';
  if (/euros?|€/i.test(text)) return 'EUR';
  const s = String(sym || '').toLowerCase();
  if (/^bs/.test(s)) return localCurrency === 'BOB' ? 'BOB' : 'VES';
  if (/^g/.test(s)) return 'PYG';
  if (s === '$') return localCurrency === 'UYU' ? 'UYU' : 'USD';
  return localCurrency || null;
}

// US$140,000 / US$ 140.000,00 / Bs 1.250.000 / $26,000 Pesos Uruguayos / Gs. 850.000.000 → { price, currency }
export function parseWasiPrice(html, localCurrency = null) {
  const blocks = [...String(html).matchAll(/(?:blq_precio|areaPrecio)[^>]*>([\s\S]*?)<\/div>/gi)]   // areaPrecio: some themes
    .map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
  for (const text of blocks) {
    const m = text.match(/(US\$|U\$S|U\$D|USD|\$U|UYU|Bs\.?S?\.?|Gs\.?|G|₲|€|\$)?\s*(\d[\d.,]*\d|\d)/i);
    if (!m) continue;
    if (/a\s*consultar|convenir/i.test(text.slice(0, m.index))) continue;
    const price = amountOf(m[2]);
    if (!price) continue;
    return { price, currency: currencyOf(text, m[1], localCurrency) };
  }
  return { price: null, currency: null };
}

export function parseWasiDetail(html, config = {}) {
  const base = parseDetail(html);   // Habitamia's parser: type, operation, areas, description, images, name…
  const pairs = detailPairs(html);
  const first = (...ks) => { for (const k of ks) { const v = (pairs.find(([l]) => l === k) || [])[1]; if (v) return v; } return null; };
  const all = (k) => pairs.filter(([l]) => l === k).map(([, v]) => v).filter(Boolean);
  const prefix = String(config.phone_prefix || '').replace(/\D/g, '') || null;

  // Venezuelan Wasi labels: Habitaciones / Estacionamiento / Urbanización / Municipio (state, then city);
  // Uruguay: "Estado / Departamento" + Barrio (no Ciudad) ; Bolivia/Paraguay: Departamento + Ciudad + Zona.
  const municipios = all('municipio');
  const estadoDepto = first('estado / departamento', 'estado/departamento');
  // Labels are renamed per site ("Ciudad / Municipio", "No aplica", "Urbannización"…), but the order is
  // fixed: País, region, city, zone(s), Código — the fallback when no known label names the city.
  const iP = pairs.findIndex(([l]) => l === 'pais' || l === 'country');
  const iC = pairs.findIndex(([l]) => l === 'codigo' || l === 'code');
  const loc = iP >= 0 && iC > iP ? pairs.slice(iP + 1, iC).map(([, v]) => v).filter(Boolean) : [];
  const cityLabel = first('ciudad', 'ciudad / municipio', 'ciudad - municipio', 'ciudad/municipio', 'localidad', 'city');
  const lat = Number((String(html).match(/"latitude"\s*:\s*"?(-?\d{1,2}\.\d{3,})/) || [])[1]);
  const lng = Number((String(html).match(/"longitude"\s*:\s*"?(-?\d{1,3}\.\d{3,})/) || [])[1]);
  const okPin = Number.isFinite(lat) && Number.isFinite(lng) && !(Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01);

  // WhatsApp button first (buyers contact by WhatsApp), then the JSON "telephone" list — a mobile first
  // (then the page's tel: links); another country's number only when there is nothing local.
  const wa = (String(html).match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\+?\d{9,15})/) || [])[1];
  const tels = ((String(html).match(/"telephone"\s*:\s*"([^"]+)"/) || [])[1] || '').split(/\s+/).filter(Boolean);
  const telLinks = [...String(html).matchAll(/href="tel:([+\d][\d\s().+-]{6,20})"/g)].map((m) => m[1]);
  const raws = [wa, ...tels, ...telLinks].filter(Boolean);
  const phones = raws.map((x) => normalizePhone(x, prefix)).filter(Boolean);
  const mobile = phones.find((x) => isMobile(x, prefix)) || null;
  const foreign = prefix ? raws.map((x) => String(x).replace(/\D/g, '').replace(/^00/, '')).find((d) => d.length >= 10 && d.length <= 15) : null;

  const { price, currency } = parseWasiPrice(html, config.local_currency || null);
  // Some Wasi sites are served in English ("City", "Business type", "Price of rent")
  const negocio = deburr(first('tipo de negocio', 'business type') || '');
  const isRent = negocio ? (/alquiler|arriendo|rent/.test(negocio) && !/venta|sale/.test(negocio))
    : (/Precio de alquiler|Price of rent/i.test(String(html)) || !!base.isRent);
  const areaC = areaOf(first('area construida', 'area built', 'built area', 'area privada', 'area private'));
  const areaT = areaOf(first('area terreno', 'area de terreno', 'area lote', 'area ground', 'land area', 'lot area'));
  return {
    ...base,
    price, currency, isRent,
    typeLabel: base.typeLabel || first('property type'),
    areaConstruida: areaC ?? base.areaConstruida,
    areaTerreno: areaT ?? base.areaTerreno,
    bedrooms: num(first('habitaciones', 'dormitorios', 'alcobas', 'recamaras', 'bedrooms')) ?? base.bedrooms,
    bathrooms: num(first('banos', 'bano', 'bathrooms', 'bathroom')) ?? base.bathrooms,
    parking: num(first('estacionamiento', 'estacionamientos', 'garaje', 'garajes', 'cocheras', 'parqueaderos', 'garage', 'parking')) ?? base.parking,
    neighborhood: first('zona', 'urbanizacion', 'urbannizacion', 'barrio', 'sector', 'zone', 'neighborhood', 'no aplica') || base.neighborhood,
    city: cityLabel || (municipios.length > 1 ? municipios[municipios.length - 1] : null) || municipios[0] || estadoDepto || loc[1] || base.city,
    province: first('departamento') || (municipios.length > 1 || (cityLabel && municipios.length) ? municipios[0] : null) || estadoDepto || first('state / region')
      || (loc.length >= 2 ? loc[0] : null) || base.province,
    country: first('pais', 'country') || base.country,
    latitude: okPin ? lat : null,
    longitude: okPin ? lng : null,
    contactPhone: (wa ? normalizePhone(wa, prefix) : null) || mobile || phones[0] || foreign || null,
  };
}

// Orchestrator contract: return { total, items } for the window [skip, skip+top).
async function fetchPage(config, filters, skip, top) {
  const { total, cards } = await windowOf(config, skip, top);
  const items = await pool(cards, 2, async (card) => {
    try {
      const r = await wasiGet(card.url);
      // a removed property redirects to the home / search page
      if (!/\/\d{6,9}\/?$/.test(new URL(r.url).pathname)) throw new Error('gone');
      return { ...card, ...parseWasiDetail(r.text, config) };
    } catch {
      const { op, type, zoneTokens } = parseSlug(card.slug);
      return { ...card, isRent: op === 'rent', typeLabel: type, images: [], _fallback: true, _zoneTokens: zoneTokens };
    }
  });
  return { total, items };
}

// Property type: Habitamia's canon, plus the labels it does not know (English-language Wasi sites,
// apartaestudio, finca, monte, quinta…).
const CANON = new Set(['terreno', 'dúplex', 'departamento', 'depósito', 'oficina', 'local comercial', 'edificio', 'campo', 'casa']);
const MORE_TYPES = [
  [/apartaestudio|apartment|studio|loft|\bflat\b|penthouse|townhouse apart/, 'departamento'],
  [/farm|ranch|field|finca|hacienda|monte|granja|quinta rural|parcela/, 'campo'],
  [/warehouse|industrial|galpon|bodega|nave/, 'deposito'],
  [/office|consultorio/, 'oficina'],
  [/commercial|store|shop|premises|negocio/, 'local'],
  [/building/, 'edificio'],
  [/\bland\b|\blots?\b|plot|solar/, 'terreno'],
  [/house|home|villa|quinta|townhouse|chalet|cabana/, 'casa'],
];
export function wasiType(label) {
  const a = canonType(label);
  if (!a || CANON.has(a)) return a;
  const t = deburr(label);
  const hit = MORE_TYPES.find(([re]) => re.test(t));
  return hit ? canonType(hit[1]) : a;
}

function mapListing(it, { source, config, pygPerUsd }) {
  const id = String(it.id);
  const base = String(config.base_url || '').replace(/\/$/, '');
  const { op, zoneTokens } = parseSlug(it.slug);
  const currency = it.currency || null;
  const price = it.price ?? null;
  // pygPerUsd = this country's local-currency-per-US$ rate (scrape.js passes the country's FX);
  // a price in another money (e.g. euros) gets no US$ value rather than a wrong one
  const local = config.local_currency || null;
  const priceUsd = currency === 'USD' ? price
    : (price != null && currency && pygPerUsd && (!local || currency === local) ? Math.round(price / pygPerUsd) : null);
  const listingType = it.isRent != null ? (it.isRent ? 'rent' : 'sale') : (op === 'rent' ? 'rent' : 'sale');
  const ptype = wasiType(it.typeLabel) || wasiType(parseSlug(it.slug).type);
  const isLand = ptype === 'terreno' || ptype === 'campo';
  const areaC = num(it.areaConstruida);
  const areaT = num(it.areaTerreno);
  const zt = it._fallback ? (it._zoneTokens || zoneTokens) : null;
  const city = it.city || (zt && zt.length ? titleZone(zt[zt.length - 1]) : null);
  const neighborhood = it.neighborhood || (zt && zt.length > 1 ? titleZone(zt.slice(0, -1).join(' ')) : null);
  const fallbackPhone = config.contact_phone ? normalizePhone(config.contact_phone, config.phone_prefix) : null;

  const row = {
    source_id: source.id,
    external_id: id,
    external_url: it.url || `${base}/${it.slug}/${id}`,
    origin: 'scraped',
    slug: `${source.key}-${id}`.replace(/_/g, '-'),
    address: [neighborhood, city].filter(Boolean).join(', ') || it.seoTitle || 'Sin dirección',
    seo_title: it.seoTitle || null,
    latitude: it.latitude ?? null,
    longitude: it.longitude ?? null,
    price,
    currency,
    price_usd: priceUsd,
    listing_type: listingType,
    price_period: listingType === 'rent' ? 'month' : null,
    bedrooms: num(it.bedrooms),
    bathrooms: num(it.bathrooms),
    floor_area: isLand ? null : areaC,
    covered_area: isLand ? null : areaC,
    land_area: isLand ? (areaT ?? areaC) : (areaT ?? null),
    city: city || null,
    province: it.province || null,
    country: config.country || it.country || null,
    neighborhood: neighborhood || null,
    property_type: ptype,
    description: it.description || null,
    features: [],
    status: 'published',
    property_status: 'available',
    admin_status: 'active',
    contact_name: it.contactName || config.contact_name || source.name || null,
    contact_phone: it.contactPhone || fallbackPhone || config.contact_phone || null,
    // one Wasi property id = one listing, whichever office's site shows it (lib/ingest.isSameListing)
    raw_data: { ...it, platform: 'wasi', same_as: `wasi:${id}` },
  };
  const imgs = (it.images || []).map((u, i) => ({ source_url: u, position: i, is_feature: i === 0 }));
  const hashInput = JSON.stringify({
    price, currency, listingType, beds: row.bedrooms, baths: row.bathrooms, area: areaC ?? areaT,
    title: it.seoTitle, pin: [row.latitude, row.longitude], phone: row.contact_phone, imgs: imgs.map((x) => x.source_url),
  });
  return { external_id: id, row, images: imgs, hashInput };
}

export default { fetchPage, mapListing };
