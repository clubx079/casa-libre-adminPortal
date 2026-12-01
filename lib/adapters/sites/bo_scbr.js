// Santa Cruz Bienes Raíces (santacruzbienesraices.com, Bolivia), bo batch 2026-12-01.
// A WordPress (RealHomes) site whose home page is a map app that loads ALL its properties in one request from
// its own public feed https://scbr.uplabsai.com/api/ (JSON array of posts: ID, titulo, guid, images[],
// detalle{REAL_HOMES_* meta, agente "Name / phone", url, dn_*}). One request instead of ~4,500 detail pages.
// NOTE: the site is an AGGREGATOR: almost every record is a copy of a Century 21 (c21.com.bo) or RE/MAX (remax.bo)
// listing (detalle.url = the original; detalle.agente = that network's agent). config.include_copies=false keeps
// only the site's own records. raw_data.origin_url / origin keep the original for the duplicate check.
// Index = published records sorted by ID desc (stable). Pin only from the feed's own REAL_HOMES_property_location.
// Config: { cc:'bo', base_url, feed_url?, include_copies (default true), contact_name, contact_phone, default_city }
import { siteRow, fetchText, decodeEntities, stripHtml, num, canonType } from './kit.js';

const cache = new Map();
async function feed(config) {
  const url = config.feed_url || 'https://scbr.uplabsai.com/api/';
  const c = cache.get(url);
  if (c && Date.now() - c.t < 180000) return c.list;
  const data = JSON.parse(await fetchText(url, { timeoutMs: 300000, headers: { Accept: 'application/json' } }));
  let list = (Array.isArray(data) ? data : []).filter((x) => x && x.post_status === 'publish' && x.ID);
  if (config.include_copies === false) list = list.filter((x) => !x.detalle?.url);
  list.sort((a, b) => Number(b.ID) - Number(a.ID));
  cache.set(url, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip, top) {
  const list = await feed(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

// PHP-serialized "a:N:{s:k:"key";s:v:"val";…}" → { key: value } (string/int pairs)
function phpMap(s) {
  const t = [...String(s || '').matchAll(/(?:s:\d+:"((?:[^"\\]|\\.)*?)"|i:(-?\d+));/g)].map((m) => (m[1] ?? m[2]));
  const o = {};
  for (let i = 0; i + 1 < t.length; i += 2) o[t[i]] = t[i + 1];
  return o;
}
const area = (v) => { const n = num(String(v || '').replace(/m².*$/i, '').trim()); return n && n > 0 ? n : null; };

function mapListing(x, { source, config, pygPerUsd }) {
  const d = x.detalle || {};
  const dn = phpMap(d.dn_additional_details_list);
  const title = decodeEntities(String(x.titulo || '')).trim() || null;
  const priceKey = Object.keys(dn).find((k) => /^Precio/i.test(k));
  const origin = d.url || '';
  const opText = `${priceKey || ''} ${origin.replace(/^https?:\/\/[^/]+/, '')} ${title || ''}`;
  const rent = /alquiler|anticr/i.test(priceKey || '') || (!priceKey && /alquiler|anticr/i.test(opText) && !/\bventa\b/i.test(origin));
  const price = num(d.REAL_HOMES_property_price);
  const curTok = priceKey ? (String(dn[priceKey]).match(/\b(USD|BOB|Bs)\b/i) || [])[1] : null;
  const currency = !price ? null : curTok && /^b/i.test(curTok) ? 'BOB' : 'USD';
  // address "Av. Santos Dumont 8vo anillo, Sur, Santa Cruz" / "Santa Cruz de la Sierra, Este"
  const parts = String(d.REAL_HOMES_property_address || '').split(',').map((s) => s.trim()).filter(Boolean);
  let city = null; let nb = null;
  const ci = parts.findIndex((p) => /^santa cruz/i.test(p));
  if (ci >= 0) { city = 'Santa Cruz de la Sierra'; nb = parts[ci + 1] || (ci > 0 ? parts[ci - 1] : null); }
  else if (parts.length) nb = parts[parts.length - 1];
  const loc = String(d.REAL_HOMES_property_location || '').split(',');
  const [aname, aphone] = String(d.agente || '').split('/').map((s) => s.trim());
  const ptype = dn.Tipo || canonType(title) || null;
  const network = /c21\.com\.bo/.test(origin) ? 'century21' : /remax/.test(origin) ? 'remax' : /kw\.com/.test(origin) ? 'kw' : null;
  return siteRow({
    id: d.code || x.ID,
    url: x.guid || null,
    title,
    description: stripHtml(x.contenido || x.content || '') || null,
    price, currency,
    listingType: rent ? 'rent' : 'sale',
    propertyType: ptype,
    bedrooms: num(d.REAL_HOMES_property_bedrooms) || null,
    bathrooms: num(d.REAL_HOMES_property_bathrooms) || null,
    parking: num(d.REAL_HOMES_property_garage) || null,
    coveredArea: area(dn['Construcción'] || d.REAL_HOMES_property_lot_size),   // the feed's lot_size holds the built m²
    landArea: area(dn.Terreno || d.REAL_HOMES_property_size),
    city: city || config.default_city || null,
    neighborhood: nb && !/^santa cruz/i.test(nb) ? nb : null,
    address: d.REAL_HOMES_property_address || null,
    lat: loc.length >= 2 ? loc[0] : null,
    lng: loc.length >= 2 ? loc[1] : null,
    phone: aphone || null,
    contactName: aname || null,
    images: Array.isArray(x.images) ? x.images : [],
    extra: { wp_id: x.ID, origin_url: origin || null, origin: network, published: x.post_date || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
