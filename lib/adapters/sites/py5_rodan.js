// Adapter: Rodan Inmobiliaria (rodan.com.py) — lot developer; the site's /propiedades/ app reads its own JSON
// (batch py5, 2026-12-01):
//   GET /propiedades/listadoapi            → every fracción (nro, fraccion, ciudad, compania, disponibles)
//   GET /propiedades/fraccion/<nro>/lotes  → every lot (cash price, cuotas, m², estado, GeoJSON polygon)
// One listing per AVAILABLE lot (tipo 1, estado 1|3 = the site's own "Disponible" rule).
// Order: fracciones by nro ascending (only those with disponibles > 0), lots by id inside each.
// Fracción lot lists are fetched lazily up to the requested window (cached), so a window costs only the
// fracciones it touches. total = the site's own sum of "disponibles".
// The site serves no photos for lots (imagenes: null) and no per-lot page: url = fraccion.html?id=<nro>#lote=<id>.
// Pin = centroid of the lot polygon the site itself serves.
import { fetchJson, num, siteRow } from './kit.js';

const API = (c) => `${String(c.base_url || 'https://rodan.com.py').replace(/\/+$/, '')}/propiedades`;
const cache = { t: 0, fracs: null, lots: new Map() };
const TTL = 30 * 60 * 1000;

async function fracciones(config) {
  if (cache.fracs && Date.now() - cache.t < TTL) return cache.fracs;
  const arr = await fetchJson(`${API(config)}/listadoapi`, { timeoutMs: 60000 });
  cache.fracs = (Array.isArray(arr) ? arr : []).filter((f) => Number(f.disponibles) > 0).sort((a, b) => Number(a.nro) - Number(b.nro));
  cache.t = Date.now();
  cache.lots = new Map();
  return cache.fracs;
}
async function lotsOf(config, f) {
  if (cache.lots.has(f.nro)) return cache.lots.get(f.nro);
  let arr = [];
  try { arr = await fetchJson(`${API(config)}/fraccion/${f.nro}/lotes`, { timeoutMs: 60000 }); } catch { arr = []; }
  const lots = (Array.isArray(arr) ? arr : [])
    .filter((l) => String(l.tipo) === '1' && ['1', '3'].includes(String(l.idgi_loteestado)))
    .sort((a, b) => Number(a.idgi_lote) - Number(b.idgi_lote))
    .map((l) => ({ f, l }));
  cache.lots.set(f.nro, lots);
  return lots;
}

async function fetchPage(config, filters, skip, top) {
  const fracs = await fracciones(config);
  const total = fracs.reduce((s, f) => s + (Number(f.disponibles) || 0), 0);
  const items = [];
  let pos = 0;
  for (const f of fracs) {
    if (pos >= skip + top) break;
    const lots = await lotsOf(config, f);
    for (const x of lots) {
      if (pos >= skip && pos < skip + top) items.push(x);
      pos++;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { total: Math.max(total, pos), items };
}

function centroid(georef) {
  try {
    const g = typeof georef === 'string' ? JSON.parse(georef) : georef;
    const ring = g?.geometry?.coordinates?.[0] || [];
    const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
    if (!pts.length) return [null, null];
    return [pts.reduce((s, p) => s + Number(p[1]), 0) / pts.length, pts.reduce((s, p) => s + Number(p[0]), 0) / pts.length];
  } catch { return [null, null]; }
}

function mapListing(it, ctx) {
  const { f, l } = it;
  const price = num(String(l.preciovtacontado || '').replace(/\.0+$/, '')) || null;
  const currency = /GS/i.test(l.moneda || '') ? 'PYG' : /US|U\$S|DOL/i.test(l.moneda || '') ? 'USD' : null;
  const cuota = num(String(l.importecuota || '').replace(/\.0+$/, ''));
  const inicial = num(String(l.importeinicial || '').replace(/\.0+$/, ''));
  const fmt = (n) => Number(n).toLocaleString('es-PY');
  const [lat, lng] = centroid(l.georef);
  const manzana = String(l.codigo_manzana || '').trim(), lote = String(l.codigo || '').trim();
  const area = num(l.superficie_m2);
  const desc = [
    `Lote ${lote}, manzana ${manzana}, fracción ${f.fraccion} (${f.ciudad}).`,
    area ? `Superficie: ${area} m².` : null,
    price ? `Precio contado: Gs. ${fmt(price)}.` : null,
    cuota && Number(l.cuotas_cnt) ? `Financiación: ${l.cuotas_cnt} cuotas de Gs. ${fmt(cuota)}${inicial ? ` con entrega inicial de Gs. ${fmt(inicial)}` : ''}.` : null,
  ].filter(Boolean).join('\n');
  return siteRow({
    id: l.idgi_lote,
    url: `${API(ctx.config || {})}/fraccion.html?id=${f.nro}#lote=${l.idgi_lote}`,
    title: `Lote en ${f.fraccion} – Manzana ${manzana} Lote ${lote}`,
    description: desc,
    price,
    currency: price ? currency : null,
    listingType: 'sale',
    propertyType: 'terreno',
    landArea: area,
    city: f.ciudad || null,
    neighborhood: f.fraccion || null,
    address: [f.compania, f.ciudad].filter(Boolean).join(', ') || null,
    lat, lng,
    images: [],
    extra: { fraccion_nro: f.nro, fraccion: f.fraccion, compania: f.compania, cuotas: l.cuotas_cnt, cuota, inicial, estado: l.idgi_loteestado },
  }, ctx);
}

export default { fetchPage, mapListing };
