// Adapter: Inmobiliaria HyR (inmobiliariahyr.com, El Salvador) — WordPress + "IMPress Listings" (CPT listing).
// Index: the site's public WP REST /wp/v2/listing ordered by id ascending (stable), X-WP-Total = catalogue size.
// The REST record has no price/specs (they are not exposed), so each listing in the window is read from its
// detail page: .listing-status (Venta / Alquiler), li.listing-price ("$ 180000 USD"), .listing-property-type,
// the core/extended details tables (Bedrooms / Bathrooms / Square feet … when filled), #listing-description,
// #listing-gallery photos (full-size wp-content/uploads) + the featured image.
// No coordinates and no per-listing phone → the agency's office (config.contact_phone). The location is only
// in the title/description text, so the municipality/department is read from those (SV names list).
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num, parseMoney, deburr } from './kit.js';

// El Salvador departments + the municipalities that show up in listings (text → city / department)
const DEPTS = ['Ahuachapán', 'Santa Ana', 'Sonsonate', 'Chalatenango', 'La Libertad', 'San Salvador', 'Cuscatlán', 'La Paz', 'Cabañas', 'San Vicente', 'Usulután', 'San Miguel', 'Morazán', 'La Unión'];
const MUNIS = ['Antiguo Cuscatlán', 'Nuevo Cuscatlán', 'Santa Tecla', 'San Salvador', 'Mejicanos', 'Soyapango', 'Ilopango', 'San Marcos', 'Apopa', 'Ayutuxtepeque', 'Cuscatancingo', 'Ciudad Delgado', 'San Martín', 'Tonacatepeque', 'Santiago Texacuangos', 'Panchimalco', 'Rosario de Mora', 'Zaragoza', 'Colón', 'Lourdes', 'San Juan Opico', 'Quezaltepeque', 'La Libertad', 'Tamanique', 'Chiltiupán', 'Comasagua', 'San José Villanueva', 'Huizúcar', 'Santiago de María', 'Usulután', 'San Miguel', 'Santa Ana', 'Sonsonate', 'Ahuachapán', 'Apaneca', 'Juayúa', 'Ataco', 'Metapán', 'Chalatenango', 'Zacatecoluca', 'Olocuilta', 'San Luis Talpa', 'Comalapa', 'Cojutepeque', 'Suchitoto', 'San Vicente', 'La Unión', 'Conchagua', 'Acajutla', 'Izalco', 'Nahuizalco', 'Armenia', 'Chalchuapa', 'Coatepeque', 'El Congo', 'Escalón', 'San Benito'];
const ZONES = { 'escalón': 'San Salvador', 'san benito': 'San Salvador', 'olímpica': 'San Salvador', 'lomas de san francisco': 'Antiguo Cuscatlán', 'xanadú': 'La Libertad', 'xanadu': 'La Libertad' };
export function svPlace(text) {
  const t = deburr(text);
  const hit = (name) => new RegExp(`\\b${deburr(name).replace(/\s+/g, '\\s+')}\\b`).test(t);
  let city = MUNIS.find((m) => hit(m)) || null;
  let neighborhood = null;
  for (const [z, c] of Object.entries(ZONES)) if (hit(z)) { neighborhood = z.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '); city = city && deburr(city) !== deburr(neighborhood) ? city : c; break; }
  if (city && ZONES[city.toLowerCase()]) { neighborhood = city; city = ZONES[city.toLowerCase()]; }
  const province = DEPTS.find((d) => hit(d) && deburr(d) !== deburr(city)) || null;
  return { city, province, neighborhood };
}

const base = (config) => String(config.base_url || 'https://inmobiliariahyr.com').replace(/\/+$/, '');
let cache = null;
async function index(config) {
  if (cache && cache.b === base(config) && Date.now() - cache.t < 120000) return cache.list;
  const list = [];
  for (let page = 1; page <= 20; page++) {
    let arr;
    try { arr = JSON.parse(await fetchText(`${base(config)}/wp-json/wp/v2/listing?per_page=100&page=${page}&orderby=id&order=asc&_fields=id,link,title,modified,featured_media`, { headers: { Accept: 'application/json' }, timeoutMs: 60000 })); }
    catch (e) { if (page > 1) break; throw e; }
    if (!Array.isArray(arr) || !arr.length) break;
    list.push(...arr);
    if (arr.length < 100) break;
  }
  cache = { b: base(config), t: Date.now(), list };
  return list;
}

function parseDetail(html, rec) {
  const g = (re) => { const m = html.match(re); return m ? stripHtml(m[1]) : null; };
  const facts = {};
  for (const m of html.matchAll(/<td class="label">([^<]+)<\/td>\s*<td>([\s\S]*?)<\/td>/g)) facts[decodeEntities(m[1]).replace(/:\s*$/, '').trim().toLowerCase()] = stripHtml(m[2]);
  const galStart = html.indexOf('id="listing-gallery"');
  const gal = galStart >= 0 ? html.slice(galStart, html.indexOf('<!-- #listing-gallery', galStart) > 0 ? html.indexOf('<!-- #listing-gallery', galStart) : galStart + 20000) : '';
  const feat = (html.match(/<img[^>]+src="([^"]+)"[^>]*class="single-listing-image/) || [])[1];
  const imgs = [feat, ...[...gal.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1])].filter(Boolean)
    .map((u) => u.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)$)/i, ''))
    .filter((u) => /\/wp-content\/uploads\//.test(u) && !/logo|icon|placeholder/i.test(u));
  return {
    url: rec.link, id: rec.id, title: decodeEntities(stripHtml(rec.title?.rendered) || g(/<h1[^>]*>([\s\S]*?)<\/h1>/) || ''),
    status: g(/<span class="listing-status[^"]*">([\s\S]*?)<\/span>/), price: g(/<li class="listing-price">([\s\S]*?)<\/li>/),
    type: g(/<li class="listing-property-type">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/), facts,
    description: stripHtml(((html.match(/<div id="listing-description"[^>]*>([\s\S]*?)<\/div><!-- #listing-description/) || [])[1] || '').replace(/<\/(li|p)>/g, '</$1><br>')),
    images: [...new Set(imgs)], modified: rec.modified,
  };
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 2, async (rec) => parseDetail(await fetchText(rec.link, { timeoutMs: 60000 }), rec));
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(it, ctx) {
  const pm = parseMoney(it.price || it.facts['price'] || '', 'USD');
  const rent = /alquil|renta|rent/i.test(it.status || '') || (!it.status && /alquil/i.test(it.title));
  const f = it.facts;
  const pick = (...ks) => { for (const k of ks) if (f[k] != null && f[k] !== '') return f[k]; return null; };
  const place = svPlace(`${it.title} ${String(it.description || '').slice(0, 400)}`);
  let land = null;
  const mz = String(it.description || '').match(/([\d.,]+)\s*manzanas?/i);
  if (/terreno|finca|lote/i.test(`${it.type} ${it.title}`) && mz) land = Math.round(num(mz[1]) * 6987.37);
  const sqft = num(pick('square feet', 'sq ft', 'pies cuadrados'));
  return siteRow({
    id: it.id, url: it.url, title: it.title, description: it.description,
    price: pm.price, currency: pm.currency || 'USD', listingType: rent ? 'rent' : 'sale',
    propertyType: it.type || null,
    bedrooms: num(pick('bedrooms', 'habitaciones', 'dormitorios')), bathrooms: num(pick('bathrooms', 'baños', 'banos')),
    coveredArea: num(pick('área', 'area', 'm2')) ?? (sqft ? Math.round(sqft * 0.092903) : null), landArea: num(pick('lot size', 'terreno')) ?? land,
    city: place.city, province: place.province, neighborhood: place.neighborhood,
    images: it.images,
    extra: { status: it.status, modified: it.modified },
  }, ctx);
}

export default { fetchPage, mapListing };
