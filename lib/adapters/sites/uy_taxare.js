// uy batch (2026-12-01): agencies whose catalog lives on the Taxáre CRM (catalogo.taxare.uy/<agency>/catalogo),
// e.g. Valor Inmobiliario (valorinmobiliario.com.uy is a Wix site whose "CATÁLOGO" menu links there).
// Index: GET https://catalogo.taxare.uy/<slug>/catalogo[?pagina=N] → /<slug>/propiedad/<id>-<slug> links (id desc).
// Detail: JSON-LD (name, image[], address, geo, offers), "Descripción de la propiedad", "Resumen" <li><strong>Label:</strong>
// value</li> (Operación, Tipo, Ubicación "Zona, Ciudad", Dormitorios, Baños, Garajes, Superficie), agent box WhatsApp.
// Config: { cc:'uy', base_url (agency site), catalog_slug:'valor-inmobiliario', contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml } from './kit.js';
import { jsonLd, num, int, uyCurrency, placeholderPrice, inUy, placeOf, opOf, sleep } from './uy_html.js';

const HOST = 'https://catalogo.taxare.uy';
const cache = new Map();

async function index(config) {
  const slug = config.catalog_slug;
  const c = cache.get(slug);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const found = new Map();
  for (let p = 1; p <= 50; p++) {
    const html = await fetchText(`${HOST}/${slug}/catalogo${p > 1 ? `?pagina=${p}` : ''}`);
    let added = 0;
    for (const m of html.matchAll(new RegExp(`href="((?:${HOST.replace(/[./]/g, '\\$&')})?\\/${slug}\\/propiedad\\/(\\d+)-[^"#?]*)"`, 'g'))) {
      if (found.has(m[2])) continue;
      found.set(m[2], m[1].startsWith('http') ? m[1] : HOST + m[1]);
      added++;
    }
    if (!added) break;
    await sleep(300);
  }
  const list = [...found.entries()].map(([id, url]) => ({ id, url })).sort((a, b) => Number(b.id) - Number(a.id));
  cache.set(slug, { t: Date.now(), list });
  return list;
}

function parse(h, ref) {
  const ld = jsonLd(h).find((n) => n && n['@type'] && !/Breadcrumb|Organization|WebSite/i.test([].concat(n['@type']).join(','))) || {};
  const res = Object.fromEntries([...h.matchAll(/<li><strong>([^<:]+):<\/strong>\s*([^<]*)<\/li>/g)].map((m) => [m[1].trim(), decodeEntities(m[2]).trim()]));
  const desc = stripHtml((h.match(/<h2>Descripción de la propiedad<\/h2>\s*<p>([\s\S]*?)<\/p>/) || [])[1]) || stripHtml(ld.description || '');
  const box = (h.match(/<div class="catalogo-contact-agent">([\s\S]*?)<\/div>\s*<\/div>/) || [])[1] || '';
  const wa = (box.match(/wa\.me\/(\d+)/) || [])[1] || null;
  const [zone, city] = (res['Ubicación'] || '').split(',').map((s) => s.trim());
  const pl = city ? { city, neighborhood: zone || null } : placeOf(zone);
  let price = num(ld.offers?.price);
  if (placeholderPrice(price)) price = null;
  const geo = ld.geo || {};
  return {
    id: ref.id,
    url: ref.url,
    title: decodeEntities(ld.name || '') || null,
    description: desc,
    price,
    currency: price ? (uyCurrency(ld.offers?.priceCurrency) || 'USD') : null,
    listingType: opOf(res['Operación'], ld.name) || 'sale',
    propertyType: res['Tipo'] || ld.name,
    bedrooms: int(res['Dormitorios']),
    bathrooms: int(res['Baños']),
    parking: int(res['Garajes']),
    coveredArea: num(res['Superficie']),
    landArea: num(res['Superficie terreno'] || res['Terreno']),
    city: pl.city || ld.address?.addressRegion || null,
    neighborhood: pl.neighborhood || null,
    address: ld.address?.streetAddress || null,
    lat: inUy(geo.latitude, geo.longitude) ? geo.latitude : null,
    lng: inUy(geo.latitude, geo.longitude) ? geo.longitude : null,
    phone: wa || ld.seller?.telephone || null,
    images: [].concat(ld.image || []).map((x) => (typeof x === 'string' ? x : x?.url)).filter(Boolean),
    extra: { ref: res['Identificación'] || null, status: res['Estado'] || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
