// uy batch (2026-12-01): WordPress + MyHome theme agency sites (e.g. metrocuadrado.uy).
// The theme's own public search API: POST /wp-json/myhome/v1/estates {page, limit} → { results, found_results }
// (name, link, attributes: tipo-de-propiedad / oferta / bedrooms / bathrooms / ciudad / barrio / property-size…,
// price "U$S 398.000", gallery). Index = all results ordered by id desc (stable); descriptions for the window come
// from the site's WP REST (/wp-json/wp/v2/<rest_base>?include=…). Photos: gallery images at full size (the
// "-600x375" resize suffix dropped). No map pin (the API gives none).
// Config: { cc:'uy', base_url, rest_base? ('estate'), contact_phone, contact_name, default_city }
import { siteRow, fetchJson, fetchText, pool, stripHtml, decodeEntities, UA } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, opOf, sleep, placeOf } from './uy_html.js';

const cache = new Map();

async function postJson(url, body) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(60000), headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status >= 500 || r.status === 429) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} @ ${url}`), { status: r.status });
      return await r.json();
    } catch (e) { if (e.status) throw e; await sleep(1500 * (a + 1)); }
  }
  throw new Error(`myhome: ${url} unreachable`);
}

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const by = new Map();
  for (let page = 1; page <= 100; page++) {
    const j = await postJson(`${b}/wp-json/myhome/v1/estates`, { page, limit: 50 });
    const rs = j?.results || [];
    let added = 0;
    for (const r of rs) if (!by.has(r.id)) { by.set(r.id, r); added++; }
    if (!rs.length || !added || by.size >= Number(j.found_results || Infinity)) break;
    await sleep(300);
  }
  const list = [...by.values()].sort((x, y) => y.id - x.id);
  cache.set(b, { t: Date.now(), list });
  return list;
}

const attr = (r, slug) => ((r.attributes || []).find((a) => a.slug === slug)?.values || []).map((v) => decodeEntities(String(v.value ?? v.name ?? ''))).filter(Boolean);
const fullSize = (u) => String(u || '').replace(/-\d{2,4}x\d{2,4}(\.(?:jpe?g|png|webp))$/i, '$1');

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const win = list.slice(skip, skip + top);
  const b = String(config.base_url).replace(/\/+$/, '');
  const desc = new Map();
  if (win.length) {
    try {
      const arr = await fetchJson(`${b}/wp-json/wp/v2/${config.rest_base || 'estate'}?include=${win.map((r) => r.id).join(',')}&per_page=100&_fields=id,content`);
      for (const x of arr || []) desc.set(x.id, stripHtml(String(x.content?.rendered || '').replace(/<iframe[\s\S]*?<\/iframe>/gi, ' ')));
    } catch { /* excerpt only */ }
  }
  // the full gallery is on the listing page (slider thumbs → full-size originals)
  const gal = await pool(win, 3, async (r) => {
    const h = await fetchText(r.link);
    return [...new Set([...h.matchAll(/data-thumb="(https?:\/\/[^"]+\/wp-content\/uploads\/[^"]+)"/g)].map((m) => fullSize(m[1])))];
  });
  return { total: list.length, items: win.map((r, i) => ({ r, gallery: gal[i] || [], description: desc.get(r.id) || decodeEntities(r.excerpt || '') || null })) };
}

function mapListing(item, ctx) {
  const { r } = item;
  const config = ctx.config || {};
  const priceTxt = [].concat(r.price || [])[0]?.price || '';
  const pm = String(priceTxt).match(/(U\$S|US\$|USD|\$U|UYU|\$)\s*([\d.,]+)/i);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const city = attr(r, 'ciudad')[0] || null;
  const barrio = attr(r, 'barrio')[0] || null;
  let place = city ? { city, neighborhood: barrio && barrio !== city ? barrio : null } : placeOf(barrio, config.default_city);
  if (place.city && !/montevideo/i.test(place.city) && placeOf(place.city).city === 'Montevideo') place = placeOf(place.city);   // "Centro" as ciudad
  const imgs = [r.image, ...(item.gallery || []), ...(r.gallery || []).map((g) => g.image)].map(fullSize).filter((u) => /^https?:\/\//.test(u));
  return siteRow({
    id: r.id,
    url: r.link,
    title: decodeEntities(r.name || ''),
    description: item.description,
    price,
    currency: price ? (uyCurrency(pm[1]) || 'USD') : null,
    listingType: opOf(attr(r, 'oferta').join(' '), r.offer_type, r.name) || 'sale',
    propertyType: attr(r, 'tipo-de-propiedad')[0] || r.name,
    bedrooms: int(attr(r, 'bedrooms')[0]),
    bathrooms: int(attr(r, 'bathrooms')[0]),
    coveredArea: num(attr(r, 'property-size')[0]),
    landArea: num(attr(r, 'lot-size')[0]),
    city: place.city,
    neighborhood: place.neighborhood,
    address: r.address || null,
    images: [...new Set(imgs)],
    extra: { status: attr(r, 'estado')[0] || null },
  }, ctx);
}

export default { fetchPage, mapListing };
