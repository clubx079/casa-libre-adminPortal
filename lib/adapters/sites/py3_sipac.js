// py3 batch (2026-12-01): SIPAC S.A. (sipac.com.py) — one gated lot project, SAJU Barrio Cerrado
// (Barrio Don Bosco, Ciudad del Este). GET /lotes.html: every lot is inline GeoJSON in
// <script id=geo type=application/json> ("lotes" FeatureCollection: n = lot no., mz = manzana, fr/fo = frente/
// fondo m, sup = m², polygon in lng/lat) + a status map SAJU.estados {n: libre|reservado|vendido} in the inline
// script (lots missing from it = "consultar disponibilidad"). One row per lot not vendido; pin = centre of the
// site's own lot polygon. No prices on the site ("pedí el precio por WhatsApp"). Photos = the project's
// photos on the home page (img/<name>-1600.webp).
import { siteRow, fetchText } from './kit.js';
import { uniq } from './py3_generic.js';

const cache = new Map();
const NOM = { libre: 'Disponible', reservado: 'Reservado', consultar: 'Consultar disponibilidad' };

async function load(config) {
  const base = (config.base_url || 'https://sipac.com.py').replace(/\/$/, '');
  const hit = cache.get(base);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const h = await fetchText(`${base}/lotes.html`);
  const geo = JSON.parse((h.match(/<script id=["']?geo["']? type=["']?application\/json["']?>([\s\S]*?)<\/script>/) || [])[1] || '{}');
  let est = {};
  try { est = JSON.parse(((h.match(/estados:(\{[^}]*\})/) || [])[1] || '{}').replace(/([{,]\s*)(\w+)\s*:/g, '$1"$2":').replace(/'/g, '"')); } catch { est = {}; }
  let home = '';
  try { home = await fetchText(`${base}/`); } catch { /* photos optional */ }
  const images = uniq([...home.matchAll(/img\/([a-z0-9-]+)-1600\.webp/gi)].filter((m) => !/duplex/i.test(m[1])).map((m) => `${base}/img/${m[1]}-1600.webp`));
  const wa = (h.match(/wa\.me\/(\d{8,15})/) || home.match(/wa\.me\/(\d{8,15})/) || [])[1] || null;
  const list = (geo?.lotes?.features || [])
    .map((f) => ({ p: f.properties || {}, ring: f.geometry?.coordinates?.[0] || [], estado: est[f.properties?.n] || 'consultar' }))
    .filter((x) => x.estado !== 'vendido')
    .sort((a, b) => String(a.p.mz).localeCompare(String(b.p.mz), 'en', { numeric: true }) || a.p.n - b.p.n)
    .map((x) => ({ ...x, images, wa, base }));
  cache.set(base, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const { p } = it;
  const pts = it.ring.slice(0, -1).length ? it.ring.slice(0, -1) : it.ring;
  const lng = pts.length ? pts.reduce((a, c) => a + c[0], 0) / pts.length : null;
  const lat = pts.length ? pts.reduce((a, c) => a + c[1], 0) / pts.length : null;
  return siteRow({
    id: `SAJU-${p.mz}-${p.n}`,
    url: `${it.base}/lotes.html#lote-${p.n}`,
    title: `Lote ${p.n} (manzana ${String(p.mz).replace(/^M/i, '')}) – SAJU Barrio Cerrado, Ciudad del Este`,
    description: `${NOM[it.estado] || it.estado}. Lote ${p.n}, manzana ${p.mz}${p.fr && p.fo ? `, ${p.fr} x ${p.fo} m` : ''}${p.sup ? `, ${p.sup} m²` : ''}. SAJU Barrio Cerrado, Barrio Don Bosco, Ciudad del Este. Financiación directa SIPAC; precio a consultar por WhatsApp.`,
    price: null, currency: null,
    listingType: 'sale', propertyType: 'terreno',
    landArea: p.sup || null,
    city: 'Ciudad del Este', neighborhood: 'Barrio Don Bosco', address: 'SAJU Barrio Cerrado, Barrio Don Bosco, Ciudad del Este',
    lat, lng,
    phone: it.wa,
    images: it.images,
    extra: { estado: it.estado, manzana: p.mz, frente: p.fr ?? null, fondo: p.fo ?? null },
  }, ctx);
}

export default { fetchPage, mapListing };
