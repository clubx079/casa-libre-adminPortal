// Bolivia WordPress real-estate sites with the site's own public WP REST (bo batch, 2026-12-01):
// Houzez (terramax, RE/MAX Fortaleza = agenteinmobiliario.com.bo, inmobiliariacochabamba, inmobiliarialeigue)
// and RealHomes (danielbienesraices). /wp-json/wp/v2/properties exposes property_meta (price, rooms, areas,
// map pin, gallery ids). Index = ids ordered by id desc (stable); the window's records are fetched with
// ?include=…&_embed, photos resolved via /wp/v2/media?include=… (Houzez) or the meta's own image objects
// (RealHomes), and the WhatsApp/agent phone read from each listing's own page (the agent box).
// Config: { cc:'bo', base_url, theme: 'houzez'|'realhomes', rest_base? ('properties'),
//   dollar: 'usd' (a bare "$" means US$) | 'bo_split' (bare "$": rent < 1500 → US$, rent ≥ 1500 → Bs, sale → US$),
//   default_currency?, contact_phone, contact_name, default_city }
import { siteRow, stripHtml, decodeEntities, deburr, num, UA, fetchText, pool, normalizePhone, parseMoney, countryOf } from './kit.js';

const idxCache = new Map();
const base = (config) => String(config.base_url || '').replace(/\/$/, '');
const wpUrl = (config, route, params = {}) => {
  const q = new URLSearchParams(params).toString();
  return `${base(config)}/wp-json/${route}${q ? '?' + q : ''}`;
};

async function getJsonH(url) {
  let last;
  for (let a = 0; a < 3; a++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status} @ ${url}`);
      if (!res.ok) { const e = new Error(`HTTP ${res.status} @ ${url}`); e.status = res.status; throw e; }
      return { json: await res.json(), headers: res.headers };
    } catch (e) {
      last = e;
      if (e.status) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (a + 1)));
    }
  }
  throw last;
}

async function getIndex(config) {
  const key = base(config);
  const c = idxCache.get(key);
  if (c && Date.now() - c.t < 180000) return c.ids;
  const rb = config.rest_base || 'properties';
  const ids = [];
  for (let page = 1; page <= 100; page++) {
    const { json, headers } = await getJsonH(wpUrl(config, `wp/v2/${rb}`, { per_page: 100, page, orderby: 'id', order: 'desc', _fields: 'id,excerpt' }));
    if (!Array.isArray(json) || !json.length) break;
    // theme demo content left published (Lorem ipsum listings in Los Angeles) is not a real listing
    ids.push(...json.filter((x) => !/lorem ipsum/i.test(x?.excerpt?.rendered || '')).map((x) => x.id));
    if (page >= (Number(headers.get('x-wp-totalpages')) || 1)) break;
  }
  idxCache.set(key, { t: Date.now(), ids });
  return ids;
}

const m1 = (p, k) => { const v = p?.property_meta?.[k]; return Array.isArray(v) ? (v.length ? v[0] : null) : (v ?? null); };
const mAll = (p, k) => { const v = p?.property_meta?.[k]; return v == null ? [] : [].concat(v); };

function termsByTax(p) {
  const by = {};
  for (const g of p?._embedded?.['wp:term'] || []) for (const t of g || []) if (t?.taxonomy) (by[t.taxonomy] = by[t.taxonomy] || []).push(decodeEntities(t.name));
  return by;
}

// The agent / WhatsApp number on the listing page: the most repeated wa.me / send?phone= number
// (the agent box repeats it; the site footer shows its own once), else the most repeated tel: link.
export function pagePhone(html, prefix) {
  const count = (re) => {
    const c = new Map();
    for (const m of String(html || '').matchAll(re)) { const n = normalizePhone(decodeURIComponent(m[1]), prefix); if (n) c.set(n, (c.get(n) || 0) + 1); }
    return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  return count(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp\.com\/send\?phone=)\+?(\d{7,15})/gi)
    || count(/href=["']tel:(?:\/\/)?([^"']{7,30})["']/gi);
}

async function fetchPage(config, filters, skip, top) {
  const ids = await getIndex(config);
  const win = ids.slice(skip, skip + top);
  if (!win.length) return { total: ids.length, items: [] };
  const rb = config.rest_base || 'properties';
  const props = [];
  for (let i = 0; i < win.length; i += 50) {
    const chunk = win.slice(i, i + 50);
    const { json } = await getJsonH(wpUrl(config, `wp/v2/${rb}`, { include: chunk.join(','), per_page: 100, orderby: 'include', _embed: 1 }));
    props.push(...(Array.isArray(json) ? json : []));
  }
  const media = new Map();
  if ((config.theme || 'houzez') === 'houzez') {
    const mediaIds = [...new Set(props.flatMap((p) => [...mAll(p, 'fave_property_images'), m1(p, '_thumbnail_id')]).filter((x) => /^\d+$/.test(String(x || ''))))];
    for (let i = 0; i < mediaIds.length; i += 100) {
      try {
        const { json } = await getJsonH(wpUrl(config, 'wp/v2/media', { include: mediaIds.slice(i, i + 100).join(','), per_page: 100, _fields: 'id,source_url' }));
        for (const x of json || []) media.set(String(x.id), x.source_url);
      } catch { /* media blocked: featured image only */ }
    }
  }
  const prefix = countryOf(config).prefix;
  const byId = new Map(props.map((p) => [p.id, p]));
  const list = win.map((id) => byId.get(id)).filter(Boolean);
  const phones = await pool(list, 3, async (p) => (p.link ? pagePhone(await fetchText(p.link, { timeoutMs: 40000 }), prefix) : null));
  const items = list.map((p, i) => {
    let images;
    if ((config.theme || 'houzez') === 'realhomes') {
      images = mAll(p, 'REAL_HOMES_property_images').map((x) => (x && typeof x === 'object'
        ? (x.full_url || (x.file ? `${base(config)}/wp-content/uploads/${x.file}` : null))
        : null)).filter(Boolean);
    } else {
      images = mAll(p, 'fave_property_images').map((x) => media.get(String(x))).filter(Boolean);
    }
    const feat = p?._embedded?.['wp:featuredmedia']?.[0]?.source_url || media.get(String(m1(p, '_thumbnail_id'))) || null;
    if (!images.length && feat) images = [feat];
    return { p, tax: termsByTax(p), images, phone: phones[i] || null };
  });
  return { total: ids.length, items };
}

// class_list fallback: "property_city-santa-cruz" / "property-city-santa-cruz-de-la-sierra" → "santa cruz de la sierra"
function fromClass(p, re) {
  const c = (p.class_list || []).find((x) => re.test(x));
  if (!c) return null;
  const s = c.replace(re, '').replace(/-/g, ' ').trim();
  return s ? s.replace(/\b\w/g, (m) => m.toUpperCase()) : null;
}

// Bolivia bounding box: a pin outside it is theme demo data, not the property
const inBo = (lat, lng) => { const a = num(lat), b = num(lng); return a != null && b != null && a < -9 && a > -23.5 && b < -57 && b > -70; };

// The price as the listing text states it ("Bs.770.000", "$us. 46.000") → that currency
function currencyInText(text, price) {
  for (const m of String(text || '').matchAll(/(\$us\.?|us\$|u\$s|usd|d[oó]lares|bs\.?|bolivianos)\s*(\d[\d.,]*)/gi)) {
    const n = Number(String(m[2]).replace(/[.,]$/, '').replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, ''));
    if (n === price) return /bs|boliv/i.test(m[1]) ? 'BOB' : 'USD';
  }
  return null;
}

function currencyFor(sym, price, rent, config) {
  const s = String(sym || '').trim().toUpperCase();
  if (/U\$S|USD|US\$|U\$D|\$US|DOLAR|DÓLAR/.test(s)) return 'USD';
  if (/^BS|BOB|BOLIVIANO|^BO$/.test(s)) return 'BOB';
  if (config.dollar === 'bo_split') return rent && price >= 1500 ? 'BOB' : 'USD';
  return config.default_currency || 'USD';
}

function mapListing(it, { source, config, pygPerUsd }) {
  const { p, tax } = it;
  const realhomes = config.theme === 'realhomes';
  const title = stripHtml(p.title?.rendered) || null;
  const statusTxt = [...(tax.property_status || []), ...(tax['property-status'] || []), ...(p.class_list || []).filter((c) => /status/.test(c))].join(' ');
  const rent = /alquil|rent|arriendo|anticr/i.test(statusTxt) || (!/venta|sale/i.test(statusTxt) && /alquiler|anticr/i.test(`${title} ${p.slug}`));
  let price, currency;
  if (realhomes) {
    price = num(m1(p, 'REAL_HOMES_property_price'));
    currency = price ? currencyFor(`${m1(p, 'REAL_HOMES_property_price_prefix') || ''}${m1(p, 'REAL_HOMES_property_price_postfix') || ''}`, price, rent, config) : null;
  } else {
    const ph = String(m1(p, 'fave_show_price_placeholder')) === '1' ? m1(p, 'fave_property_price_placeholder') : null;
    if (ph && /\d/.test(ph)) {
      const pm = parseMoney(ph, 'BOB');
      price = pm.price; currency = pm.price ? (pm.currency || currencyFor('', pm.price, rent, config)) : null;
    } else {
      price = num(m1(p, 'fave_property_price'));
      currency = price ? currencyFor(m1(p, 'fave_currency') || m1(p, 'fave_property_price_prefix') || '', price, rent, config) : null;
    }
  }
  if (price && !(realhomes ? false : String(m1(p, 'fave_show_price_placeholder')) === '1' && m1(p, 'fave_property_price_placeholder'))) {
    const t = currencyInText(`${title || ''} ${stripHtml(p.content?.rendered) || ''}`, price);
    if (t && !(m1(p, 'fave_currency') || realhomes && m1(p, 'REAL_HOMES_property_price_prefix'))) currency = t;
  }
  const sold = String(m1(p, 'fave_property_sold')) === 'true';
  let ptype = (tax.property_type || tax['property-type'] || []).slice(-1)[0] || fromClass(p, /^property[-_]type-/) || null;
  let city = (tax.property_city || tax['property-city'] || [])[0] || fromClass(p, /^property[-_]city-/) || null;
  const area = (tax.property_area || [])[0] || null;
  const state = (tax.property_state || [])[0] || null;
  if (city) city = city.replace(/^\d+\s+/, '').trim();               // "01 La Paz" → "La Paz"
  if (city && /^(otras?|otros?)$/i.test(city)) city = null;
  const loc = realhomes ? (m1(p, 'REAL_HOMES_property_location') || {}) : {};
  let lat = realhomes ? loc.latitude : m1(p, 'houzez_geolocation_lat');
  let lng = realhomes ? loc.longitude : m1(p, 'houzez_geolocation_long');
  if (!inBo(lat, lng)) { lat = null; lng = null; }
  const g = (h, r) => num(m1(p, realhomes ? r : h));
  let covered = g('fave_property_size', 'REAL_HOMES_property_size') || null;
  let land = g('fave_property_land', 'REAL_HOMES_property_lot_size') || null;
  const sizeUnit = String(m1(p, realhomes ? 'REAL_HOMES_property_size_postfix' : 'fave_property_size_prefix') || '');
  if (/^\s*(ha|hect)/i.test(sizeUnit) || /hect[aá]rea/i.test(title || '')) {
    // farmland given in hectares: the area is land, in m²
    if (/^\s*(ha|hect)/i.test(sizeUnit) && covered) covered *= 10000;
    land = land || covered; covered = null;
    if (!ptype) ptype = 'campo';
  }
  return siteRow({
    id: p.id,
    url: p.link,
    title,
    description: stripHtml(p.content?.rendered),
    price: sold ? null : price,
    currency,
    listingType: rent ? 'rent' : 'sale',
    propertyType: ptype || title,
    bedrooms: g('fave_property_bedrooms', 'REAL_HOMES_property_bedrooms'),
    bathrooms: g('fave_property_bathrooms', 'REAL_HOMES_property_bathrooms'),
    parking: g('fave_property_garage', 'REAL_HOMES_property_garage'),
    coveredArea: covered,
    landArea: land,
    city: city || state || null,
    neighborhood: area && deburr(area) !== deburr(city) ? area : null,
    province: state,
    address: realhomes ? m1(p, 'REAL_HOMES_property_address') : (m1(p, 'fave_property_address') || m1(p, 'fave_property_map_address') || null),
    lat, lng,
    phone: it.phone || null,
    images: it.images,
    extra: { ref: m1(p, realhomes ? 'REAL_HOMES_property_id' : 'fave_property_id'), status: statusTxt.slice(0, 120) },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
