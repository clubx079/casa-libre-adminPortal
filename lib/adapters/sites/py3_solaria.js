// py3 batch (2026-12-01): Solaria City Makers — developer of El Delta (eldelta.com.py, Nueva Asunción):
// Barrio Náutico (u=1, barrionautico.com.py) and Barrio Norte (u=2, barrionorte.com.py). Their sites link the
// lot viewer https://eldelta.sistemas-orange.com.bo/modulos/uv/?mapa=&u=<U>; we make the same public calls its
// front.js makes (no key):
//   POST view.gestor.php?c=&a=getMarkerInfo&mapa=&u=<U>        → defaultMapId
//   POST view.gestor.php?c=&a=getMapView&mapa=&u=<U>  id=<map> → markers[] {id, typeCssName, html data-nro/data-manz}
//   POST view.gestor.php?&c=&a=loteInfo&mapa=         id=<lot> → "Superficie: N mts2, Estado: X" (window only)
// One row per lot marked Disponible. Stable order: u, then marker id. No prices and no coordinates on the
// viewer (marker x/y are plan pixels) → no pin; rows land as "consultar".
import { siteRow, fetchText, pool } from './kit.js';
import { textOf } from './py3_generic.js';

const B = 'https://eldelta.sistemas-orange.com.bo/modulos/uv/view.gestor.php';
const cache = new Map();
const post = async (q, body) => JSON.parse(await fetchText(B + q, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, timeoutMs: 40000 }));

async function load(config) {
  const us = config.units || [1, 2];
  const key = us.join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 600000) return hit.list;
  const list = [];
  for (const u of us) {
    const info = await post(`?c=&a=getMarkerInfo&mapa=&u=${u}`, 'id=1');
    const mapId = info?.data?.defaultMapId;
    if (!mapId) continue;
    const view = await post(`?c=&a=getMapView&mapa=&u=${u}`, `id=${mapId}`);
    const barrio = view?.data?.map?.name || '';
    const markers = (view?.data?.markers || []).filter((m) => m.typeCssName === 'Disponible').sort((a, b) => Number(a.id) - Number(b.id));
    for (const m of markers) {
      list.push({ u, id: String(m.id), barrio, nro: (m.html.match(/data-nro="([^"]*)"/) || [])[1] || '', manz: (m.html.match(/data-manz="([^"]*)"/) || [])[1] || '' });
    }
  }
  cache.set(key, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  const win = list.slice(skip, skip + top);
  const items = await pool(win, 2, async (x) => {
    let t = '';
    try { const li = await post('?&c=&a=loteInfo&mapa=', `id=${x.id}`); t = textOf(String(li?.data?.info || '')); } catch { /* size optional */ }
    return { ...x, sup: (t.match(/Superficie:\s*([\d.,]+)/) || [])[1] || null };
  });
  return { total: list.length, items };
}

function mapListing(it, ctx) {
  const barrio = it.barrio || (it.u === 1 ? 'Barrio Náutico' : 'Barrio Norte');
  const sup = it.sup ? Number(String(it.sup).replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) : null;
  return siteRow({
    id: `u${it.u}-${it.id}`,
    url: `https://eldelta.sistemas-orange.com.bo/modulos/uv/?mapa=&u=${it.u}#lote-${it.id}`,
    title: `Lote ${it.nro} Manzana ${it.manz} – ${barrio}, El Delta`,
    description: `Disponible. Lote ${it.nro}, manzana ${it.manz}${sup ? `, ${sup} m²` : ''}. ${barrio}, El Delta, Nueva Asunción (Chaco). Precio a consultar.`,
    price: null, currency: null,
    listingType: 'sale', propertyType: 'terreno',
    landArea: sup,
    city: 'Nueva Asunción', neighborhood: `${barrio} (El Delta)`,
    images: [],
    extra: { unit: it.u, marker: it.id },
  }, ctx);
}

export default { fetchPage, mapListing };
