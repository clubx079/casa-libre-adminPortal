// Site adapter: Global Genesis Inmobiliaria (globalgenesisinmobiliaria.com.py, Concepción) — lot developer.
// The SvelteKit site serves its own public JSON GET /api/fracciones = every fracción (loteamiento) with uuid, id,
// nombre, coordenadas (the site's own lat/lng), disponibles (lots left), ciudad, zona, precio (= the monthly
// "cuota desde" in Gs., not the lot price → kept in the description, price left as "Consultar").
// One listing per fracción with disponibles > 0, in the API's (stable) order. Photos: the home page's
// "Fracción <name>" pictures, matched by name.
//   config = { cc:'py', base_url, platform:'sveltekit-json', contact_phone, contact_name, default_city }
import { siteRow, fetchJson, fetchText, decodeEntities } from './kit.js';

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/gi, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
let cache = null;

async function load(config) {
  if (cache && Date.now() - cache.t < 30 * 60 * 1000) return cache;
  const b = String(config.base_url || 'https://www.globalgenesisinmobiliaria.com.py').replace(/\/+$/, '');
  const all = await fetchJson(`${b}/api/fracciones`);
  const live = (Array.isArray(all) ? all : []).filter((f) => Number(f.disponibles) > 0);
  const pics = [];
  try {
    const home = await fetchText(`${b}/`);
    for (const m of home.matchAll(/<img[^>]+src=["'](\/images\/[^"']+\.(?:jpe?g|png|webp))["'][^>]*alt=["']Fracci[oó]n ([^"']+)["']/gi)) pics.push({ url: b + m[1], name: fold(decodeEntities(m[2])) });
    for (const m of home.matchAll(/<img[^>]+src=["'](\/images\/([a-z0-9-]+)\.(?:jpe?g|png|webp))["'][^>]*alt=["'][^"']*fracci[oó]n ([^"']+)["']/gi)) pics.push({ url: b + m[1], name: fold(decodeEntities(m[3])) });
  } catch { /* photos are optional */ }
  cache = { t: Date.now(), b, live, pics };
  return cache;
}

function photosFor(f, pics) {
  const n = fold(f.nombre);
  return [...new Set(pics.filter((p) => p.name && (n === p.name || n.startsWith(p.name + ' ') || n.replace(/^(dona|na) /, '') === p.name.replace(/^(dona|na) /, ''))).map((p) => p.url))];
}

async function fetchPage(config, filters, skip, top) {
  const c = await load(config);
  const items = c.live.slice(skip, skip + top).map((f) => ({ ...f, _base: c.b, _images: photosFor(f, c.pics) }));
  return { total: c.live.length, items };
}

function mapListing(f, ctx) {
  const cuota = Number(f.precio) > 0 ? Number(f.precio) : null;
  const desc = [
    `Fracción ${f.nombre}${f.zona ? ` (${f.zona})` : ''}${f.ciudad ? `, ${f.ciudad}` : ''}.`,
    `${f.disponibles} lote${Number(f.disponibles) === 1 ? '' : 's'} disponible${Number(f.disponibles) === 1 ? '' : 's'}.`,
    cuota ? `Cuotas desde Gs. ${cuota.toLocaleString('es-PY')}.` : null,
  ].filter(Boolean).join(' ');
  return siteRow({
    id: f.uuid || f.id,
    url: `${f._base}/mapa?fraccion=${encodeURIComponent(f.id)}`,
    title: `Lotes en ${f.nombre}${f.ciudad ? ` – ${f.ciudad}` : ''}`,
    description: desc,
    price: null,
    currency: null,
    listingType: 'sale',
    propertyType: 'loteamiento',
    city: f.ciudad || null,
    neighborhood: f.zona || null,
    lat: f.coordenadas?.lat,
    lng: f.coordenadas?.lng,
    images: f._images || [],
    extra: { fraccion_id: f.id, disponibles: f.disponibles, cuota_desde_pyg: cuota },
  }, ctx);
}

export default { fetchPage, mapListing };
