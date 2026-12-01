// uy batch (2026-12-01): WordPress real-estate themes that publish their CMB2 fields in the public REST API
// (Realia-style "property" post type, e.g. lago.com.uy: /index.php/wp-json/wp/v2/property).
// Index: REST ids ordered by id desc (stable; X-WP-Total = catalogue); the window's records are fetched with
// ?include=… and read from cmb2.property_* groups: contract SALE/RENT, price (or price_custom "U$S 250.000"),
// rooms/beds/baths/garages/areas, gallery (full-size uploads), contact phone, map location; place from the
// class_list "locations-<slug>" terms, type from "property_types-<slug>".
// Config: { cc:'uy', base_url, rest_root?, rest_base? ('property'), contact_phone, contact_name, default_city }
import { siteRow, fetchJson, stripHtml, decodeEntities, UA } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, sleep, inUy, UY_DEPTS, UY_PLACES, isMvdBarrio, knownType } from './uy_html.js';
import { deburr } from './kit.js';

const cache = new Map();
const root = (config) => (config.rest_root || `${String(config.base_url).replace(/\/+$/, '')}/wp-json/`).replace(/\/?$/, '/');

async function index(config) {
  const r = root(config);
  const c = cache.get(r);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.ids;
  const ids = [];
  for (let page = 1; page <= 100; page++) {
    const res = await fetch(`${r}wp/v2/${config.rest_base || 'property'}?per_page=100&page=${page}&orderby=id&order=desc&_fields=id`, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) { if (page === 1) throw new Error(`wpcmb2: HTTP ${res.status}`); break; }
    const arr = await res.json();
    if (!Array.isArray(arr) || !arr.length) break;
    ids.push(...arr.map((x) => x.id));
    if (page >= (Number(res.headers.get('x-wp-totalpages')) || 1)) break;
    await sleep(300);
  }
  cache.set(r, { t: Date.now(), ids });
  return ids;
}

async function fetchPage(config, filters, skip, top) {
  const ids = await index(config);
  const win = ids.slice(skip, skip + top);
  if (!win.length) return { total: ids.length, items: [] };
  const arr = await fetchJson(`${root(config)}wp/v2/${config.rest_base || 'property'}?include=${win.join(',')}&per_page=100&orderby=include&_fields=id,link,title,content,excerpt,class_list,cmb2`);
  return { total: ids.length, items: (arr || []).filter(Boolean) };
}

const titleCase = (slug) => String(slug || '').split('-').map((w) => (/^(de|del|la|las|los|y|el)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

function mapListing(p, ctx) {
  const config = ctx.config || {};
  const g = (grp, k) => p.cmb2?.[grp]?.[k] ?? null;
  const cls = p.class_list || [];
  const locs = cls.filter((x) => x.startsWith('locations-')).map((x) => titleCase(x.slice(10)));
  const types = cls.filter((x) => x.startsWith('property_types-')).map((x) => x.slice(15).replace(/-/g, ' '));
  const statuses = cls.filter((x) => x.startsWith('statuses-')).map((x) => x.slice(9));
  const dept = locs.find((l) => UY_DEPTS.some((d) => deburr(d) === deburr(l))) || null;
  const rest = locs.filter((l) => l !== dept);
  const known = rest.filter((l) => UY_PLACES.some((x) => deburr(x) === deburr(l)) && !isMvdBarrio(l));
  let city = known[0] || (rest.some(isMvdBarrio) ? 'Montevideo' : null) || dept || config.default_city || null;
  const nb = rest.find((l) => deburr(l) !== deburr(city || '')) || null;
  const contract = String(g('property_general', 'property_contract') || '');
  const priceTxt = g('property_pricing', 'property_price_custom') || '';
  let price = num(g('property_pricing', 'property_price'));
  let currency = price ? (uyCurrency(g('property_pricing', 'property_price_prefix')) || uyCurrency(g('property_pricing', 'property_price_suffix'))) : null;
  if (!price && priceTxt) { const m = String(priceTxt).match(/(U\$S|US\$|USD|\$U|UYU|\$)?\s*([\d][\d.,]*)/i); if (m) { price = num(m[2]); currency = uyCurrency(m[1]); } }
  if (placeholderPrice(price) || /vendid|alquilad/.test(statuses.join(' '))) price = null;
  const gal = g('property_general', 'property_gallery');
  const images = gal && typeof gal === 'object' ? Object.values(gal).filter((u) => typeof u === 'string') : [];
  const loc = g('property_map_location', 'property_map_location') || {};
  const title = stripHtml(p.title?.rendered || '') || null;
  return siteRow({
    id: p.id,
    url: p.link,
    title,
    description: stripHtml(p.content?.rendered || '') || stripHtml(p.excerpt?.rendered || '') || null,
    price,
    currency: price ? (currency || 'USD') : null,
    listingType: /rent/i.test(contract) ? 'rent' : /sale/i.test(contract) ? 'sale' : (/alquil/i.test(title || '') ? 'rent' : 'sale'),
    propertyType: types[0] || knownType(title) || title,
    bedrooms: int(g('property_attributes', 'property_beds')) ?? int(g('property_attributes', 'property_rooms')),
    bathrooms: int(g('property_attributes', 'property_baths')),
    parking: int(g('property_attributes', 'property_garages')),
    coveredArea: num(g('property_attributes', 'property_home_area')),
    landArea: num(g('property_attributes', 'property_lot_area')),
    city,
    neighborhood: nb,
    province: dept,
    address: g('property_general', 'property_address') || null,
    lat: inUy(loc.latitude, loc.longitude) ? loc.latitude : null,
    lng: inUy(loc.latitude, loc.longitude) ? loc.longitude : null,
    phone: g('property_contact', 'property_contact_phone') || null,
    images,
    extra: { statuses, price_text: priceTxt || null, ref: g('property_general', 'property_id') || null },
  }, ctx);
}

export default { fetchPage, mapListing };
