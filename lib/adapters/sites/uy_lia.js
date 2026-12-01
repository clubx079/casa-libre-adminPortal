// uy batch (2026-12-01): Inmobiliaria Lia (inmobiliarialia.com.uy, Colonia) — "Ideasweb Uruguay" PHP site.
// Index: GET /listado (the site's own list of ALL properties, sale + rent, one page: "Mostrando N propiedades")
// → /propiedad/<id>/<slug>; ids desc. (The sitemap is stale, so it is not used.)
// Detail: top-details h3 title + h4 "<address>, <Ciudad> - <Departamento>", "Información:" list (Operación, Tipo,
// Precio "$ 11.999" = pesos / "U$S" = dollars, Habitaciones, Baños, Mts2), Descripción, gallery (owl items).
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, stripHtml } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, opOf, textOf, tidyName, knownType, waFrom } from './uy_html.js';

const cache = new Map();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const h = await fetchText(`${b}/listado`);
  const grid = h.split(/ÚLTIMAS PROPIEDADES/i)[0];
  const host = new URL(b).host.replace(/\./g, '\\.');
  const found = new Map();
  for (const m of grid.matchAll(new RegExp(`href="(https?:\\/\\/${host}\\/propiedad\\/(\\d+)\\/[^"]*)"`, 'g'))) if (!found.has(m[2])) found.set(m[2], m[1]);
  const list = [...found.entries()].map(([id, url]) => ({ id, url })).sort((a, b2) => Number(b2.id) - Number(a.id));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  if (!/content-details-one/.test(h)) return null;
  const i0 = h.indexOf('class="property-details-area');
  const end = h.search(/<footer/i);
  const det = h.slice(i0 > 0 ? i0 : 0, end > 0 ? end : undefined);
  const info = [...det.matchAll(/<li><i class="fa fa-chevron-circle-right"><\/i>\s*([^:<]+):\s*([\s\S]*?)<\/li>/g)].map((m) => [m[1].trim(), textOf(m[2])]);
  const F = (re) => (info.find(([k]) => re.test(k)) || [])[1] || '';
  const title = textOf((det.match(/<div class="top-details">\s*<h3>([\s\S]*?)<br/) || [])[1] || '');
  const addr = textOf((det.match(/<h4><i class="fa fa-map-marker"><\/i>([\s\S]*?)<\/h4>/) || [])[1] || '');
  // "Plaza de Toros (Monoambiente), Colonia Del Sacramento - Colonia"
  const am = addr.match(/^(.*),\s*([^,]+?)\s*-\s*([^,-]+)$/);
  const city = am ? tidyName(am[2]).replace(/\bDel\b/, 'del') : null;
  const desc = stripHtml((det.match(/<h4>Descripci[oó]n<\/h4>([\s\S]*?)<\/div>/i) || [])[1] || '');
  const gal = det.split('class="content-details-one')[0];
  const imgs = [...new Set([...gal.matchAll(/<img[^>]+src="(https?:\/\/[^"]+\/(?:assets\/sources\/)?uploads\/[^"]+)"/g)].map((m) => m[1]).filter((u) => !/logo|_fav|star\.png/i.test(u)))];
  const priceTxt = F(/precio/i);
  const pm = priceTxt.match(/(U\$S|US\$|USD|\$U|\$)\s*([\d.,]+)/i);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const op = F(/operaci/i);
  const mts = num(F(/mts|m2|superficie/i));
  return {
    id: ref.id,
    url: ref.url,
    title,
    description: desc,
    price,
    currency: price ? (uyCurrency(pm[1]) || 'USD') : null,
    listingType: opOf(op) || opOf(title) || 'sale',
    propertyType: F(/^tipo/i) || knownType(title) || title,
    bedrooms: int(F(/habitaci|dormit/i)) || (/monoambiente/i.test(title) ? 0 : null),
    bathrooms: int(F(/baño/i)) || null,
    coveredArea: mts || null,
    city: city || config.default_city || null,
    province: am ? tidyName(am[3]) : null,
    address: am ? am[1].trim() : (addr || null),
    phone: waFrom(det) || null,
    images: imgs,
    extra: { operation: op || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
