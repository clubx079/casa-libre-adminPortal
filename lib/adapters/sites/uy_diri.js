// uy batch (2026-12-01): DIRI (diri.com.uy, Montevideo) — Kraken CMS on the Resido theme.
// Index: GET /properties?page=N (the site's own all-properties list, sale + rent, 15 per page) until a page adds
// nothing → /properties/{venta|alquiler}/<slug>; ordered by URL (stable; the site shows no numeric id).
// Detail: .prt-types (operation), h3 title, lni-map-marker "Zona, Ciudad", .prt-price-fix price, ul.detail_features
// "<strong>Label:</strong> value", Descripción block, gallery <a class="mfp-gallery" href=full size>.
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, stripHtml } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, placeOf, opOf, sleep, pagePin, tidyName, textOf, knownType } from './uy_html.js';

const cache = new Map();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const urls = new Set();
  const host = new URL(b).host.replace(/\./g, '\\.');
  for (let p = 1; p < 100; p++) {
    let h;
    try { h = await fetchText(`${b}/properties?page=${p}`); } catch { break; }
    const before = urls.size;
    for (const m of h.matchAll(new RegExp(`href="(https?:\\/\\/(?:www\\.)?${host}\\/properties\\/(?:venta|alquiler)\\/[^"?#]+)"`, 'g'))) urls.add(m[1].replace(/\/$/, '').replace(/^http:/, 'https:'));
    if (urls.size === before) break;
    await sleep(250);
  }
  const list = [...urls].sort().map((url) => ({ id: url.split('/').pop().slice(0, 100), url }));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  if (!/prt-price-fix|detail_features/.test(h)) return null;
  const head = (h.match(/<div class="prt-detail-title-desc">([\s\S]*?)<div class="list-fx-features">/) || [])[1] || h;
  const opBadge = textOf((head.match(/<span class="prt-types[^"]*">([\s\S]*?)<\/span>/) || [])[1] || '');
  const title = textOf((head.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || '');
  const loc = textOf((head.match(/lni-map-marker"><\/i>([\s\S]*?)<\/span>/) || [])[1] || '');
  const priceText = textOf((head.match(/<h3 class="prt-price-fix">([\s\S]*?)<\/h3>/) || [])[1] || '');
  const pm = priceText.match(/(USD|UYU|U\$S|\$U|\$)\s*([\d.,]+)/i);
  const feats = [...h.matchAll(/<li>\s*<strong>([^<]+?):?<\/strong>\s*([\s\S]*?)<\/li>/g)].map((m) => [m[1].trim().replace(/:$/, ''), textOf(m[2])]);
  const F = (re) => (feats.find(([k]) => re.test(k)) || [])[1] || '';
  const desc = stripHtml(((h.match(/property_block_title">Descripci[oó]n<\/h4>[\s\S]*?<div class="block-body">([\s\S]*?)<\/div>\s*<\/div>/) || [])[1] || '').replace(/<\/p>/g, '\n'));
  const imgs = [...new Set([...h.matchAll(/<a href="([^"]+)"\s+class="mfp-gallery"/g)].map((m) => m[1]))].filter((u) => /^https?:/.test(u));
  const [zone, city] = loc.split(',').map((s) => s.trim().replace(/^\d+\s+/, ''));
  const cityC = city ? city.replace(/\s*Departamento de .*$/i, '').trim() : '';
  const place = cityC ? { city: tidyName(cityC), neighborhood: tidyName(zone) } : placeOf(zone, config.default_city);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const [lat, lng] = pagePin(h);
  return {
    id: ref.id,
    url: ref.url,
    title,
    description: desc,
    price,
    currency: price ? (uyCurrency(pm[1]) || 'USD') : null,
    listingType: opOf(opBadge) || (ref.url.includes('/alquiler/') ? 'rent' : 'sale'),
    propertyType: F(/tipo de propiedad/i) || knownType(title, desc) || config.default_type || title,
    bedrooms: int(F(/dormitorio/i)),
    bathrooms: int(F(/baño/i)),
    parking: int(F(/garaje|cochera/i)),
    coveredArea: num(F(/metros|superficie|área/i)),
    landArea: num(F(/terreno/i)),
    city: place.city,
    neighborhood: place.neighborhood && place.neighborhood !== place.city ? place.neighborhood : null,
    lat, lng,
    phone: null,
    images: imgs,
    extra: { operation_badge: opBadge || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
