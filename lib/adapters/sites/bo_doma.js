// Grupo Doma (grupo-doma.com, developer in Cochabamba + Santa Cruz), Next.js App Router, bo batch 2026-12-01.
// The "Inmobiliaria" page server-renders the full unit inventory into its own React Server Components payload
// (self.__next_f.push([1,"…"]) chunks): grupos[] (project: nombre, ciudad, ubicacion, latitud/longitud, portada)
//   → miembros[] (building) → pisos[] (floor) → departamentos[] (unit: id, numero, area, dormitorios, banios,
//   estado LIBRE/RESERVADO/PAGADO, ofertable, tipoNegocio, planoUrl, descripcion).
// One listing = one AVAILABLE unit (estado LIBRE / ofertable), in payload order (stable). One page request per run.
// No prices are published (listings land as "Consultar"). No per-unit page: url = /inmobiliaria#unidad-<id>.
// Pin = the project's own latitud/longitud from the payload. Photos: building / project photo, then the floor plan.
// Config: { cc:'bo', base_url, page_url?, contact_phone, contact_name }
import { siteRow, fetchText } from './kit.js';

const cache = new Map();
function balanced(s, i) {
  let d = 0; let inS = false; let esc = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (inS) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inS = false; continue; }
    if (c === '"') inS = true; else if (c === '[' || c === '{') d++; else if (c === ']' || c === '}') { d--; if (d === 0) return s.slice(i, k + 1); }
  }
  return null;
}

async function units(config) {
  const page = config.page_url || `${String(config.base_url || 'https://grupo-doma.com').replace(/\/$/, '')}/inmobiliaria`;
  const c = cache.get(page);
  if (c && Date.now() - c.t < 180000) return c.list;
  const html = await fetchText(page, { timeoutMs: 60000 });
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  const flight = [...html.matchAll(re)].map((m) => { try { return JSON.parse(`"${m[1]}"`); } catch { return ''; } }).join('');
  const gi = flight.indexOf('"grupos":[');
  const grupos = gi >= 0 ? JSON.parse(balanced(flight, gi + 9) || '[]') : [];
  const list = [];
  for (const g of grupos) for (const m of g.miembros || []) for (const p of m.pisos || []) for (const d of p.departamentos || []) {
    if (!(d.ofertable === true || d.estado === 'LIBRE')) continue;
    list.push({ page, g, m, p, d });
  }
  cache.set(page, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip, top) {
  const list = await units(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const { g, m, p, d } = it;
  const numero = String(d.numero || '').trim();
  const isLocal = /local/i.test(numero);
  const isOffice = /oficina/i.test(numero);
  const title = `${m.nombre || g.nombre} — ${p.nombre || ''} — ${isLocal || isOffice ? '' : 'Depto. '}${numero}`.replace(/\s+—\s+—/g, ' —').trim();
  const desc = [d.descripcion || m.descripcion || g.descripcion || null, g.fechaEntrega ? `Entrega: ${g.fechaEntrega}` : null, g.estado ? `Proyecto: ${g.estado}` : null].filter(Boolean).join('\n');
  return siteRow({
    id: d.id,
    url: `${it.page}#unidad-${d.id}`,
    title,
    description: desc || null,
    price: null, currency: null,
    listingType: /alquiler/i.test(d.tipoNegocio || '') ? 'rent' : 'sale',
    propertyType: isLocal ? 'local comercial' : isOffice ? 'oficina' : 'departamento',
    bedrooms: d.dormitorios ?? null,
    bathrooms: d.banios ?? null,
    parking: d.estacionamiento ?? null,
    coveredArea: d.area ?? null,
    city: (/^santa cruz$/i.test(String(g.ciudad || m.ciudad || '').trim()) ? 'Santa Cruz de la Sierra' : (g.ciudad || m.ciudad)) || config.default_city || null,
    neighborhood: null,
    address: m.ubicacion || g.ubicacion || null,
    lat: g.latitud, lng: g.longitud,
    images: [m.fotoEdificio, g.portada, d.planoUrl, p.planoUrl].filter(Boolean),
    extra: { project: g.nombre || null, building: m.nombre || null, floor: p.nombre || null, estado: d.estado || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
