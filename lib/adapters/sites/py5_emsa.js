// Adapter: EMSA Inmobiliaria (emsa.com.py) — lot developer on WordPress (batch py5, 2026-12-01).
//   index : GET /wp-json/wp/v2/proyecto?per_page=100&orderby=id&order=asc (site's own WP REST, every project)
//           + POST /wp-admin/admin-ajax.php action=get_manzanas_lotes&project_id_wordpress=<id> — the same AJAX
//             the project page's lot map calls (robots.txt allows it); one listing per lot with status "Libre".
//   window: the project page HTML (location text, photos, the page's own lat/lng) for the projects it touches.
// The site shows only installments ("Cuotas desde Gs. 800.000 · 130 cuotas"), never a cash price → price is
// left empty (no_price) and the installment plan goes in the description. Pin = centroid of the lot polygon.
// Per-lot link = <project url>?lote=<id_lote> (the site's own lot deep link).
import { fetchText, fetchJson, pool, num, stripHtml, decodeEntities, whatsappFrom, countryOf, siteRow } from './kit.js';

const ORIGIN = (c) => String(c.base_url || 'https://emsa.com.py').replace(/\/+$/, '');
const cache = { t: 0, list: null, pages: new Map() };
const TTL = 30 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function lotsOf(config, p) {
  const t = await fetchText(`${ORIGIN(config)}/wp-admin/admin-ajax.php`, {
    method: 'POST', timeoutMs: 90000,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ action: 'get_manzanas_lotes', project_id_wordpress: String(p.id) }).toString(),
  });
  let d = null; try { d = JSON.parse(t); } catch { d = null; }
  return (Array.isArray(d?.lotes) ? d.lotes : []).filter((l) => l.status === 'Libre').sort((a, b) => String(a.id_lote).localeCompare(String(b.id_lote), 'en', { numeric: true }));
}

async function catalogue(config) {
  if (cache.list && Date.now() - cache.t < TTL) return cache.list;
  const projects = await fetchJson(`${ORIGIN(config)}/wp-json/wp/v2/proyecto?per_page=100&orderby=id&order=asc&_fields=id,link,title,content,featured_media`, { timeoutMs: 90000 });
  const list = [];
  for (const p of Array.isArray(projects) ? projects : []) {
    let lots = [];
    try { lots = await lotsOf(config, p); } catch { lots = []; }
    for (const l of lots) list.push({ p, l });
    await sleep(500);
  }
  cache.list = list; cache.t = Date.now(); cache.pages = new Map();
  return list;
}

async function projectPage(config, p) {
  if (cache.pages.has(p.id)) return cache.pages.get(p.id);
  const out = { lat: null, lng: null, city: null, images: [], phone: null, extra: null };
  try {
    const h = await fetchText(p.link);
    out.lat = num((h.match(/let latitud\s*=\s*(-?\d+\.\d+)/) || [])[1]);
    out.lng = num((h.match(/let longitud\s*=\s*(-?\d+\.\d+)/) || [])[1]);
    const t = stripHtml(h) || '';
    out.city = ((t.match(/Ubicaci[oó]n:\s*([^¡!\n]{2,60}?)\s*(?:¡|\n|$)/) || [])[1] || '').trim() || null;
    out.extra = ((t.match(/Descripci[oó]n:\s*([\s\S]{10,600}?)\s*¡Cotiz/) || [])[1] || '').trim() || null;
    const slug = (p.link.match(/\/proyecto\/([^/]+)/) || [])[1] || '';
    const all = [...new Set([...h.matchAll(/https?:\/\/emsa\.com\.py\/wp-content\/uploads\/[^"'()\s]+\.(?:jpe?g|png|webp)/gi)].map((m) => m[0]))]
      .filter((u) => !/favicon|logo|icon|-\d+x\d+\.\w+$/i.test(u));
    const own = all.filter((u) => slug && u.toLowerCase().includes(slug.toLowerCase()));
    // full image first, the "-mini" thumbnail only when no full version exists
    const pick = (own.length ? own : all.slice(0, 1));
    out.images = [...pick.filter((u) => !/-mini\./i.test(u)), ...pick.filter((u) => /-mini\./i.test(u) && !pick.includes(u.replace(/-mini\./i, '.')))];
    out.phone = whatsappFrom(h, countryOf(config).prefix);
  } catch { /* keep REST-only fields */ }
  cache.pages.set(p.id, out);
  return out;
}

async function fetchPage(config, filters, skip, top) {
  const list = await catalogue(config);
  const win = list.slice(skip, skip + top);
  const projs = [...new Map(win.map((x) => [x.p.id, x.p])).values()];
  await pool(projs, 2, (p) => projectPage(config, p));
  const items = win.map(({ p, l }) => ({ p, l, page: cache.pages.get(p.id) || {} }));
  return { total: list.length, items };
}

function polyCentroid(raw) {
  try {
    const poly = JSON.parse(decodeEntities(String(raw || '')));
    if (!Array.isArray(poly) || !poly.length) return [null, null];
    return [poly.reduce((s, q) => s + Number(q.lat), 0) / poly.length, poly.reduce((s, q) => s + Number(q.lng), 0) / poly.length];
  } catch { return [null, null]; }
}

function mapListing(it, ctx) {
  const { p, l, page } = it;
  const proj = stripHtml(p.title?.rendered) || 'Proyecto EMSA';
  const [lat0, lng0] = polyCentroid(l.polygons);
  const cuota = num(l.importe);
  const desc = [
    stripHtml(p.content?.rendered),
    page.extra,
    `Lote ${l.numero}, manzana ${l.manzana}${num(l.area) ? ` · ${num(l.area)} m²` : ''}.`,
    cuota ? `Financiación: cuotas desde Gs. ${cuota.toLocaleString('es-PY')}${l.cuota ? `, plazo ${l.cuota} cuotas` : ''}.` : null,
  ].filter(Boolean).join('\n');
  return siteRow({
    id: l.id_lote,
    url: `${p.link}?lote=${l.id_lote}`,
    title: `Lote en ${proj} – Manzana ${l.manzana} Lote ${l.numero}`,
    description: desc,
    price: null,
    listingType: 'sale',
    propertyType: 'terreno',
    landArea: num(l.area),
    city: page.city || null,
    neighborhood: proj,
    lat: lat0 ?? page.lat, lng: lng0 ?? page.lng,
    phone: page.phone || null,
    images: page.images || [],
    extra: { project_id: p.id, project: proj, cuota_desde_pyg: cuota, plazo_cuotas: l.cuota, fraccion: l.fraccion },
  }, ctx);
}

export default { fetchPage, mapListing };
