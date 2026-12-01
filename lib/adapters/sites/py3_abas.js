// py3 batch (2026-12-01): ABAS Inmobiliaria (abas.com.py) — lots sold in instalments (loteamientos).
// Laravel + Inertia. /loteamientos embeds its props as JSON (<script data-page="app">): fracciones[]
// (codigo, descripcion, distritoNombre, disponibles, portadaUrl) + telVentas / whatsappVentas.
// Each fraccion's lots come from the site's own public JSON route its map loads:
//   GET /loteamientos/fracciones/<codigo>/detalle → { fraccion{medios.fotos}, geojson.features[] (tipo "lote":
//   fml, estado, superficie, cuotas, importeCuota, precioCredito, centro{lat,lng}) }
// One row per lot with estado LIBRE (what the site counts as available). Stable order: fraccion codigo,
// then fml. Coordinates are the site's own lot centres. Price = the site's "precio a crédito" (Gs).
import { siteRow, fetchText, fetchJson, pool } from './kit.js';

const ORIGIN = 'https://abas.com.py';
const cache = new Map();
const TTL = 15 * 60 * 1000;
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).trim() || null;

async function load(config) {
  const origin = (config.base_url || ORIGIN).replace(/\/$/, '');
  const hit = cache.get(origin);
  if (hit && Date.now() - hit.t < TTL) return hit.data;
  const html = await fetchText(`${origin}/loteamientos`);
  const m = html.match(/<script data-page="app" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('ABAS: no Inertia props on /loteamientos');
  const props = JSON.parse(m[1]).props || {};
  const fr = (props.fracciones || []).slice().sort((a, b) => a.codigo - b.codigo);
  const abs = (u) => { try { return u ? new URL(typeof u === 'string' ? u : u.url || u.link || u.path, origin).href : null; } catch { return null; } };
  const details = await pool(fr, 3, (f) => fetchJson(`${origin}/loteamientos/fracciones/${f.codigo}/detalle`));
  const lots = [];
  fr.forEach((f, i) => {
    const d = details[i];
    if (!d) return;
    const imgs = [...new Set([abs(f.portadaUrl), ...(d.fraccion?.medios?.fotos || []).map(abs)].filter(Boolean))];
    const free = (d.geojson?.features || []).map((ft) => ft.properties || {}).filter((p) => p.tipo === 'lote' && p.estado === 'LIBRE')
      .sort((a, b) => String(a.fml).localeCompare(String(b.fml), 'en', { numeric: true }));
    for (const p of free) lots.push({ p, f: { codigo: f.codigo, descripcion: d.fraccion?.descripcion || f.descripcion, distrito: f.distritoNombre }, imgs });
  });
  const data = { lots, phone: props.whatsappVentas || props.telVentas || null };
  cache.set(origin, { t: Date.now(), data });
  return data;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const d = await load(config);
  return { total: d.lots.length, items: d.lots.slice(skip, skip + top).map((x) => ({ ...x, phone: d.phone })) };
}


const fmt = (n) => Number(n).toLocaleString('es-PY');
function mapListing(it, ctx) {
  const { p, f } = it;
  const name = titleCase(f.descripcion);
  const city = titleCase(f.distrito);
  // some developments are priced in US$ (e.g. Terrabella: 65 cuotas of 350 = 22.750); no guaraní lot costs < 1.000.000
  const usd = Number(p.precioCredito) > 0 && Number(p.precioCredito) < 1000000;
  const sym = usd ? 'US$' : 'Gs.';
  return siteRow({
    id: p.fml,
    url: `${ORIGIN}/loteamientos?fraccion=${f.codigo}#lote-${p.fml}`,
    title: `Lote en ${name} – Manzana ${p.manzanaCodigo} Lote ${p.loteCodigo}${city ? `, ${city}` : ''}`,
    description: `Loteamiento ${name}${city ? ` (${city})` : ''}. Lote ${p.fml}${p.superficie ? `, ${p.superficie} m²` : ''}.`
      + (p.cuotas && p.importeCuota ? ` ${p.cuotas} cuotas de ${sym} ${fmt(p.importeCuota)}.` : '')
      + (p.precioCredito ? ` Precio a crédito ${sym} ${fmt(p.precioCredito)}.` : ''),
    price: p.precioCredito || null, currency: usd ? 'USD' : 'PYG',
    listingType: 'sale', propertyType: 'terreno',
    landArea: p.superficie || null,
    city, neighborhood: name ? name.replace(/\.$/, '') : null,
    lat: p.centro?.lat, lng: p.centro?.lng,
    phone: it.phone,
    images: it.imgs,
    extra: { fraccion: f.codigo, cuotas: p.cuotas ?? null, cuota: p.importeCuota ?? null },
  }, ctx);
}

export default { fetchPage, mapListing };
