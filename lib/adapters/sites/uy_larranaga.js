// uy batch (2026-12-01): Inmobiliaria Larrañaga (inmobiliarialarranaga.com, Salto) — Drupal site.
// Index: sitemap.xml → /<venta|alquiler|alquiler-venta>/<tipo>/<slug>.html, ordered by URL (stable).
// Detail (labelled text): "<Operación> <TÍTULO/dirección> <Tipo>", "Precio de venta|alquiler U$S 600.000",
// "N dormitorios N baños", Descripción, "Ubicación <lat>, <lng>" (the site's own pin), gallery
// /sites/default/files/styles/propiedades_full/public/propiedades/… (data-src).
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool } from './kit.js';
import { sitemapLocs, num, int, uyCurrency, placeholderPrice, opOf, textOf, abs, inUy, knownType, findPlace, tidyName } from './uy_html.js';

const cache = new Map();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const locs = sitemapLocs(await fetchText(config.sitemap || `${b}/sitemap.xml`));
  const urls = [...new Set(locs.filter((l) => /\/(venta|alquiler|alquiler-venta|venta-alquiler)\/[a-z-]+\/[^/]+\.html$/i.test(l)))].sort();
  const list = urls.map((url) => ({ id: url.replace(/^https?:\/\/[^/]+\//, '').replace(/\.html$/, '').replace(/[^a-z0-9-]+/gi, '-').slice(-90), url }));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  const b = String(config.base_url).replace(/\/+$/, '') + '/';
  const bi = h.search(/<body/i);
  const t = textOf(h.slice(bi > 0 ? bi : 0));
  const end = t.search(/Inmobiliaria Larrañaga Desde|Contacto Larrañaga/);
  const main = t.slice(Math.max(0, t.indexOf('Imprimir')), end > 0 ? end : undefined);
  const head = main.match(/Imprimir\s+(Venta|Alquiler|Alquiler y venta|Venta y alquiler|Alquiler-venta)?\s*(.*?)\s+(Casa|Apartamento|Terreno|Local|Oficina|Chacra|Campo|Galp[oó]n|Dep[oó]sito|Cochera|Garaje|Edificio|Quinta|Solar|Monoambiente|Padr[oó]n[^ ]*)\s+(?:Previous|Precio)/i);
  const title = head ? tidyName(head[2]) : textOf((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const pm = main.match(/Precio de (venta|alquiler)\s*(U\$S|US\$|USD|\$U|\$)\s*([\d.,]+)/i);
  let price = pm ? num(pm[3]) : null;
  if (placeholderPrice(price)) price = null;
  const geo = main.match(/Ubicaci[oó]n\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  const desc = (main.match(/Descripci[oó]n\s+([\s\S]*?)(?:\s+Ubicaci[oó]n\s+-?\d|$)/) || [])[1] || null;
  const images = [...new Set([...h.matchAll(/data-src="(\/sites\/default\/files\/styles\/propiedades_full\/public\/propiedades\/[^"]+)"/g)].map((m) => abs(m[1], b)))].filter(Boolean);
  const fp = findPlace(title, desc || '');
  const opWord = (pm && pm[1]) || (head && head[1]) || ref.url;
  return {
    id: ref.id,
    url: ref.url,
    title: [head && head[3], title].filter(Boolean).join(' · ') || title,
    description: desc,
    price,
    currency: price ? (uyCurrency(pm[2]) || 'USD') : null,
    listingType: opOf(opWord) || (/\/alquiler/.test(ref.url) ? 'rent' : 'sale'),
    propertyType: (head && head[3]) || knownType(title, ref.url) || null,
    bedrooms: int((main.match(/(\d{1,2})\s+dormitorios?/i) || [])[1]),
    bathrooms: int((main.match(/(\d{1,2})\s+baños?/i) || [])[1]),
    coveredArea: num((main.match(/(\d[\d.,]*)\s*m(?:2|²)\s*(?:edificad|construid)/i) || [])[1]),
    landArea: num((main.match(/(?:terreno|solar)\s*(?:de\s*)?(\d[\d.,]*)\s*m(?:2|²)/i) || [])[1]),
    // titles are street addresses ("Rivera 872"): a place name there is a street, so the agency's city (Salto) is used
    city: config.default_city || fp.city || null,
    neighborhood: null,
    address: title || null,
    lat: geo && inUy(geo[1], geo[2]) ? geo[1] : null,
    lng: geo && inUy(geo[1], geo[2]) ? geo[2] : null,
    phone: null,
    images,
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
