// py3 batch (2026-12-01): Gamarra Köhn (gamarrakohn.com.py, Next.js) — the site renders from its own
// public Laravel backend admin.gamarrakohn.com.py/api/*:
//   GET /api/propiedades?page=N   (Laravel paginator, all records; live ones have activo = 1)
//   GET /api/{tipos,modalidades,monedas,ciudades}  (lookup names)
// Detail URL https://www.gamarrakohn.com.py/Propiedad/<slug>; images admin.gamarrakohn.com.py/uploads/<file>;
// coordinates from the record's own `location` JSON. Stable order = record id ascending.
import { siteRow, fetchJson, stripHtml } from './kit.js';

const SITE = 'https://www.gamarrakohn.com.py';
const cache = new Map();

async function allPages(api, path) {
  const out = []; let page = 1, last = 1;
  do {
    const j = await fetchJson(`${api}/${path}?page=${page}`);
    out.push(...(j.data || (Array.isArray(j) ? j : [])));
    last = j.last_page || 1; page++;
  } while (page <= last && page <= 100);
  return out;
}

async function load(config) {
  const api = config.api_url || 'https://admin.gamarrakohn.com.py/api';
  const hit = cache.get(api);
  if (hit && Date.now() - hit.t < 180000) return hit.data;
  const lk = async (p, f) => Object.fromEntries((await allPages(api, p)).map((x) => [x.id, x[f]]));
  const [tipos, mods, monedas, ciudades] = [await lk('tipos', 'descripcion'), await lk('modalidades', 'descripcion'), await lk('monedas', 'descripcion'), await lk('ciudades', 'nombre')];
  const recs = (await allPages(api, 'propiedades')).filter((r) => r.activo === 1).sort((a, b) => a.id - b.id);
  const data = { recs, tipos, mods, monedas, ciudades };
  cache.set(api, { t: Date.now(), data });
  return data;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const d = await load(config);
  const items = d.recs.slice(skip, skip + top).map((r) => ({ r, tipo: d.tipos[r.id_tipo], modalidad: d.mods[r.id_modalidad], moneda: d.monedas[r.id_moneda], ciudad: d.ciudades[r.id_ciudad] }));
  return { total: d.recs.length, items };
}

const pos = (v) => (Number(v) > 0 ? Number(v) : null);
function mapListing(item, ctx) {
  const { r } = item;
  let loc = {}; try { loc = JSON.parse(r.location || '{}') || {}; } catch { /* none */ }
  const images = (r.images || []).slice().sort((a, b) => (b.principal || 0) - (a.principal || 0))
    .map((i) => `https://admin.gamarrakohn.com.py/uploads/${encodeURIComponent(i.imagen)}`);
  const cur = /d[oó]lar/i.test(item.moneda || '') ? 'USD' : /guaran/i.test(item.moneda || '') ? 'PYG' : null;
  return siteRow({
    id: r.id,
    url: `${SITE}/Propiedad/${r.slug}`,
    title: stripHtml(r.titulo),
    description: stripHtml([r.descripcion, r.extra].filter(Boolean).join('\n')),
    price: pos(r.precio), currency: cur,
    listingType: /alquiler/i.test(item.modalidad || '') ? 'rent' : 'sale',
    propertyType: item.tipo || r.titulo,
    bedrooms: pos(r.habitacion), bathrooms: pos(r.sanitario), parking: pos(r.cochera),
    coveredArea: pos(r.sup_construida), landArea: pos(r.sup_terreno),
    city: item.ciudad || null, neighborhood: r.barrio || r.zona || null,
    lat: loc.lat, lng: loc.lng,
    images,
    extra: { modalidad: item.modalidad || null },
  }, ctx);
}

export default { fetchPage, mapListing };
