// py3 batch (2026-12-01): Inmobiliaria Propar S.R.L. (propar.com.py) — lot developer; React SPA backed by
// the site's own public JSON:
//   GET /$/visitantes/productos/loteamientos/fracciones        → fracciones (fraccionId, descripcion, distrito, lotesLibres)
//   GET /$/visitantes/productos/loteamientos/fracciones/<id>   → manzanas → lots (loteFML, precioContado,
//       precioCredito, precioPorCuota, superficie, loteCentro, contacto, loteEstado)
// One row per lot with estadoCodigo "L" (Libre). Stable order: fraccionId, then loteFML. lat/lng = the site's
// own loteCentro. Price = precioContado (₲). The feed has no photos.
import { siteRow, fetchJson, pool } from './kit.js';
import { num } from './py3_generic.js';

const API = 'https://propar.com.py/$/visitantes/productos/loteamientos/fracciones';
const H = { headers: { 'ngrok-skip-browser-warning': '69420' }, timeoutMs: 60000 };
const TTL = 15 * 60 * 1000;
const cache = new Map();
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).trim() || null;
const digits = (s) => { const d = String(s || '').replace(/[^\d]/g, ''); return d ? Number(d) : null; };

async function load(config) {
  const api = config.api_url || API;
  const hit = cache.get(api);
  if (hit && Date.now() - hit.t < TTL) return hit.lots;
  const fracs = ((await fetchJson(api, H))?.data?.fracciones || []).filter((f) => Number(f.lotesLibres) > 0).sort((a, b) => a.fraccionId - b.fraccionId);
  const dets = await pool(fracs, 3, (f) => fetchJson(`${api}/${f.fraccionId}`, H));
  const lots = [];
  fracs.forEach((f, i) => {
    const det = dets[i]?.data?.fracciones?.[0];
    if (!det) return;
    // The feed repeats lots (same loteFML + same centre) and some developments reuse a loteFML for
    // different lots (manzanas "I"/"II" listed several times): keep one per FML+centre; the id gets the
    // centre appended only when the FML alone is ambiguous.
    const seen = new Map();
    for (const m of det.fraccionManzanas || []) {
      for (const l of m.manzanaLotes || []) {
        if (l.loteEstado?.estadoCodigo !== 'L' || !l.loteFML) continue;
        const pos = `${Number(l.loteCentro?.lat || 0).toFixed(5)},${Number(l.loteCentro?.lng || 0).toFixed(5)}`;
        const k = `${l.loteFML}@${pos}`;
        if (!seen.has(k)) seen.set(k, { l, manzana: m.manzanaCodigo, pos });
      }
    }
    const free = [...seen.values()];
    const perFml = free.reduce((a, x) => ((a[x.l.loteFML] = (a[x.l.loteFML] || 0) + 1), a), {});
    for (const x of free) x.id = perFml[x.l.loteFML] > 1 ? `${x.l.loteFML}@${x.pos}` : x.l.loteFML;
    free.sort((a, b) => a.id.localeCompare(b.id));
    for (const x of free) lots.push({ ...x, f: { id: f.fraccionId, name: f.fraccionDescripcion, distrito: f.distritoDescripcion, depto: f.departamentoDescripcion } });
  });
  cache.set(api, { t: Date.now(), lots });
  return lots;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const lots = await load(config);
  return { total: lots.length, items: lots.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const { l, f } = it;
  const cur = (s) => (/US|\$/.test(s || '') ? 'USD' : 'PYG');
  const name = String(f.name || '').trim();
  return siteRow({
    id: it.id,
    url: `https://propar.com.py/web/loteamientos/${f.id}#${l.loteFML}`,
    title: `Lote en ${name} – Manzana ${Number(it.manzana) || it.manzana} Lote ${l.loteCodigo}`,
    description: `Loteamiento ${name}. Lote ${l.loteFML}${l.superficie ? `, ${l.superficie} m²` : ''}. Contado ${l.precioContado || 'consultar'}`
      + (l.precioCredito ? `; a crédito ${l.precioCredito}` : '') + (l.precioPorCuota ? `; cuota ${l.precioPorCuota}` : '') + '.',
    price: digits(l.precioContado), currency: cur(l.precioContado),
    listingType: 'sale', propertyType: 'terreno',
    landArea: num(l.superficie),
    city: titleCase(f.distrito), province: titleCase(f.depto), neighborhood: name.split(' - ')[0] || null,
    lat: l.loteCentro?.lat, lng: l.loteCentro?.lng,
    phone: l.contacto || null,
    images: [],
    extra: { fraccion: f.id, credito: l.precioCredito || null, cuota: l.precioPorCuota || null },
  }, ctx);
}

export default { fetchPage, mapListing };
