// Alliance Inmobiliaria (inmobiliarialliance.com, Santa Cruz), static site + its own JSON, bo batch 2026-12-01.
// The catalog is filled from GET /api/properties?page=N&pageSize=100 (the same call assets/js/site.js makes):
// { properties: [{ id, tipo, titulo, ubicacion, operacion, estado, precioUsd, precioBs, specs[{label}], imagen,
// galeria[], zona, descripcion, geo{lat,lng}, asesor{nombre, telefono} }] }. Listings open in a modal (no page):
// url = the home page with #<id>. Index = API order (the site's own "orden"), stable.
// Config: { cc:'bo', base_url, contact_phone, contact_name, default_city: 'Santa Cruz de la Sierra' }
import { siteRow, fetchJson, canonType } from './kit.js';

const cache = new Map();
const base = (c) => String(c.base_url || 'https://inmobiliarialliance.com').replace(/\/$/, '');

async function load(config) {
  const k = base(config);
  const c = cache.get(k);
  if (c && Date.now() - c.t < 180000) return c.list;
  const list = []; const seen = new Set();
  for (let page = 1; page <= 50; page++) {
    const j = await fetchJson(`${k}/api/properties?page=${page}&pageSize=100`, { timeoutMs: 60000 });
    const arr = j?.properties || j?.items || (Array.isArray(j) ? j : []);
    let added = 0;
    for (const p of arr) if (p?.id && !seen.has(p.id)) { seen.add(p.id); if (!/vendid|alquilad|reservad/i.test(p.estado || '')) list.push(p); added++; }
    if (!added || arr.length < 100) break;
  }
  cache.set(k, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip, top) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top).map((p) => ({ p, base: base(config) })) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const { p } = it;
  const specs = (p.specs || []).map((s) => s.label).join(' ; ');
  const g = (re) => { const m = specs.match(re); return m ? Number(m[1].replace(',', '.')) : null; };
  const abs = (u) => { try { return new URL(u, `${it.base}/`).href; } catch { return null; } };
  const usd = Number(p.precioUsd) || 0; const bs = Number(p.precioBs) || 0;
  const zSlug = p.zona ? p.zona.replace(/-/g, ' ').replace(/(^|\s)\S/g, (m) => m.toUpperCase()) : null;
  const zona = /·/.test(p.ubicacion || '') ? String(p.ubicacion).split('·').pop().trim() : zSlug;
  const tipo = String(p.tipo || '').replace(/s$/, '');
  return siteRow({
    id: p.id,
    url: `${it.base}/#${p.id}`,
    title: p.titulo || null,
    description: [p.descripcion, (p.amenities || []).length ? `\n${p.amenities.join(' · ')}` : null, p.precioNota || null].filter(Boolean).join('\n') || null,
    price: usd || bs || null,
    currency: usd ? 'USD' : bs ? 'BOB' : null,
    listingType: /alquiler|anticr/i.test(p.operacion || '') ? 'rent' : 'sale',
    propertyType: canonType(tipo) || p.titulo,
    bedrooms: g(/(\d+)\s*dorm/i),
    bathrooms: g(/(\d+)\s*ba[nñ]o/i),
    parking: g(/(\d+)\s*(?:garaje|parqueo)/i),
    coveredArea: g(/Const\.?\s*(\d+(?:[.,]\d+)?)\s*m/i) || (/terreno/i.test(specs) ? null : g(/(\d+(?:[.,]\d+)?)\s*(?:m²|m2|mts)/i)),
    landArea: g(/Terreno\s*(\d+(?:[.,]\d+)?)\s*m/i),
    city: config.default_city || 'Santa Cruz de la Sierra',
    neighborhood: zona || null,
    address: p.ubicacion || null,
    lat: p.geo?.lat, lng: p.geo?.lng,
    phone: p.asesor?.telefono || null,
    contactName: p.asesor?.nombre || null,
    images: [p.imagen, ...(p.galeria || [])].filter(Boolean).map(abs).filter(Boolean),
    extra: { estado: p.estado || null, zona: p.zona || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
