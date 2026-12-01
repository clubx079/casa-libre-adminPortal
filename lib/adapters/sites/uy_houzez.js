// Uruguay WordPress + Houzez agency sites (houseland, concreto, enjoy, ricardogorga, negociosinmobiliarios,
// pgnegociosinmobiliarios, somospiso360, wilmanrossoinmobiliaria…), 2026-12-01.
// The site's own public WP REST: /wp-json/wp/v2/properties (property_meta carries price, currency, rooms,
// areas, map pin, agent phone). Index = ids ordered by id desc (stable); the window's records are then
// fetched with ?include=…&_embed (taxonomy names) and their photos resolved via /wp/v2/media?include=.
// Config: { cc:'uy', base_url, rest_root? (default <base>/wp-json/), rest_base? ('properties'), contact_phone, contact_name, default_city }
// In Uruguay a bare "$" is pesos (UYU); "U$S"/"USD"/"US$" is dollars.
import { siteRow, stripHtml, decodeEntities, deburr, num, UA } from './kit.js';

const idxCache = new Map();

function root(config) {
  if (config.rest_root) return config.rest_root;
  return `${String(config.base_url || '').replace(/\/$/, '')}/wp-json/`;
}
function wpUrl(config, route, params = {}) {
  const r = root(config);
  const q = new URLSearchParams(params).toString();
  if (/[?&]rest_route=/.test(r)) return `${r}${route}${q ? '&' + q : ''}`;
  return `${r.replace(/\/?$/, '/')}${route}${q ? '?' + q : ''}`;
}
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
  const key = root(config);
  const c = idxCache.get(key);
  if (c && Date.now() - c.t < 180000) return c.ids;
  const rb = config.rest_base || 'properties';
  const ids = [];
  for (let page = 1; page <= 100; page++) {
    const { json, headers } = await getJsonH(wpUrl(config, `wp/v2/${rb}`, { per_page: 100, page, orderby: 'id', order: 'desc', _fields: 'id' }));
    if (!Array.isArray(json) || !json.length) break;
    ids.push(...json.map((x) => x.id));
    const tp = Number(headers.get('x-wp-totalpages')) || 1;
    if (page >= tp) break;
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
  // photos: gallery ids → media urls
  const mediaIds = [...new Set(props.flatMap((p) => [...mAll(p, 'fave_property_images'), m1(p, '_thumbnail_id')]).filter((x) => /^\d+$/.test(String(x || ''))))];
  const media = new Map();
  for (let i = 0; i < mediaIds.length; i += 100) {
    try {
      const { json } = await getJsonH(wpUrl(config, 'wp/v2/media', { include: mediaIds.slice(i, i + 100).join(','), per_page: 100, _fields: 'id,source_url' }));
      for (const x of json || []) media.set(String(x.id), x.source_url);
    } catch { /* media blocked: featured image only */ }
  }
  const byId = new Map(props.map((p) => [p.id, p]));
  const items = win.map((id) => byId.get(id)).filter(Boolean).map((p) => {
    const gal = mAll(p, 'fave_property_images').map((x) => media.get(String(x))).filter(Boolean);
    const feat = p?._embedded?.['wp:featuredmedia']?.[0]?.source_url || media.get(String(m1(p, '_thumbnail_id'))) || null;
    return { p, tax: termsByTax(p), images: gal.length ? gal : (feat ? [feat] : []) };
  });
  return { total: ids.length, items };
}

function currencyOf(sym, config) {
  const s = String(sym || '').trim().toUpperCase();
  if (/U\$S|USD|US\$|U\$D|DOLAR/.test(s)) return 'USD';
  if (s === '$' || /UYU|\$U|UY\$|PESO/.test(s)) return 'UYU';
  return config.default_currency || null;
}

// Uruguay bounding box: a Houzez default pin (Miami 25.68,-80.43) or a typo is dropped, never kept.
const inUy = (lat, lng) => { const a = num(lat), o = num(lng); return a != null && o != null && a < -30 && a > -35.2 && o < -53 && o > -58.6 && !(o < -57.3 && a < -34.5) && !(o < -56.8 && a < -34.75); };
function currencyCode(p) {
  const info = String(m1(p, 'fave_currency_info') || '');
  const m = info.match(/currency_code";s:\d+:"([^"]*)"/);
  return m ? m[1] : null;
}

function mapListing(it, { source, config, pygPerUsd }) {
  const { p, tax } = it;
  const title = stripHtml(p.title?.rendered) || null;
  const status = (tax.property_status || []).join(' ');
  const cls = (p.class_list || []).join(' ');
  const rent = /alquil|rent|arriendo/i.test(status) || (!status && /alquil/i.test(`${title} ${p.link}`));
  let price = num(m1(p, 'fave_property_price'));
  if (price && /^(1{5,}|9{6,})$/.test(String(Math.round(price)))) price = null;   // 1111111 / 99999999 = "consultar" placeholders
  const currency = price ? currencyOf(m1(p, 'fave_currency') || currencyCode(p) || m1(p, 'fave_property_price_prefix') || m1(p, 'fave_property_price_postfix'), config) : null;
  const sold = String(m1(p, 'fave_property_sold')) === 'true';
  const ptype = (tax.property_type || [])[0] || null;
  let city = (tax.property_city || [])[0] || null;
  let area = (tax.property_area || [])[0] || null;
  const state = (tax.property_state || [])[0] || null;
  if (city && /^(otras?|otros?)$/i.test(city.trim())) city = null;
  // Montevideo's "cities" are its barrios: city = Montevideo, neighborhood = the barrio
  if (state && /^montevideo$/i.test(state.trim()) && city && !/^montevideo$/i.test(city.trim())) { area = city; city = state; }
  const size = num(m1(p, 'fave_property_size'));
  const land = num(m1(p, 'fave_property_land'));
  const ref = m1(p, 'fave_property_id');
  return siteRow({
    id: p.id,
    url: p.link,
    title,
    description: stripHtml(p.content?.rendered),
    price: sold ? null : price,
    currency,
    listingType: rent ? 'rent' : 'sale',
    propertyType: ptype || title,
    bedrooms: num(m1(p, 'fave_property_bedrooms')) || (/monoambiente/i.test(title || '') ? 0 : null),
    bathrooms: num(m1(p, 'fave_property_bathrooms')) || null,
    parking: num(m1(p, 'fave_property_garage')),
    coveredArea: size || null,
    landArea: land || null,
    city: city || state || null,
    neighborhood: area && deburr(area) !== deburr(city) ? area : null,
    province: state,
    address: m1(p, 'fave_property_address') || m1(p, 'fave_property_map_address') || null,
    lat: inUy(m1(p, 'houzez_geolocation_lat'), m1(p, 'houzez_geolocation_long')) ? m1(p, 'houzez_geolocation_lat') : null,
    lng: inUy(m1(p, 'houzez_geolocation_lat'), m1(p, 'houzez_geolocation_long')) ? m1(p, 'houzez_geolocation_long') : null,
    phone: m1(p, 'agent_phone') || m1(p, 'fave_agent_phone') || null,
    contactName: config.contact_name || null,
    images: it.images,
    extra: { ref, status, agent: m1(p, 'agent_name') || null, cls: cls.slice(0, 200) },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
