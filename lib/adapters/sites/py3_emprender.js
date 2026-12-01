// py3 batch (2026-12-01): Emprender Inmuebles (emprenderinmobiliaria.com, Villarrica) — Next.js app router.
// Listing cards render client-side, but every page embeds its server data in the RSC payload
// (self.__next_f.push([1,"…"])). We read the property records ({id, codigo, tituloEs, precio, moneda,
// imagenPrincipal, imagenes, ciudad, zona, latitud, longitud, dormitorios, banios, areaCubierta, areaTotal,
// enVenta/enAlquiler, publicado …}) from /propiedades and every /loteamientos/<id> and /barrios-cerrados/<id>
// page (links taken from those index pages), de-duplicated by id. Detail URL /propiedades/<id>.
// Coordinates are the record's own latitud/longitud. Stable order = record id.
import { siteRow, fetchText, pool } from './kit.js';

const ORIGIN = 'https://emprenderinmobiliaria.com';
const cache = new Map();

function rsc(html) {
  let p = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) { try { p += JSON.parse('"' + m[1] + '"'); } catch { /* skip */ } }
  return p;
}
// every balanced {...} object that starts with {"id":"…","codigo":
function records(p) {
  const out = [];
  const re = /\{"id":"[^"]+","codigo":/g;
  let m;
  while ((m = re.exec(p))) {
    let depth = 0, inStr = false, esc = false, i = m.index;
    for (; i < p.length; i++) {
      const c = p[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
    }
    try { out.push(JSON.parse(p.slice(m.index, i + 1))); } catch { /* skip */ }
  }
  return out;
}

async function load(config) {
  const origin = (config.base_url || ORIGIN).replace(/\/$/, '');
  const hit = cache.get(origin);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const pages = ['/propiedades'];
  for (const idx of ['/loteamientos', '/barrios-cerrados']) {
    let h = ''; try { h = await fetchText(origin + idx); } catch { continue; }
    for (const m of h.matchAll(new RegExp(`href="(${idx}/[a-z0-9]+)"`, 'g'))) if (!pages.includes(m[1])) pages.push(m[1]);
  }
  const htmls = await pool(pages, 3, (p) => fetchText(origin + p));
  const byId = new Map();
  htmls.forEach((h) => { if (h) for (const rec of records(rsc(h))) if (rec.precio !== undefined && !byId.has(rec.id) && rec.publicado !== false && !/vendid/i.test(rec.estado || '')) byId.set(rec.id, rec); });
  const list = [...byId.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  cache.set(origin, { t: Date.now(), list, origin });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(p, ctx) {
  const abs = (u) => (!u ? null : /^https?:/.test(u) ? u : ORIGIN + u);
  let imgs = [];
  try { imgs = typeof p.imagenes === 'string' ? JSON.parse(p.imagenes) : (p.imagenes || []); } catch { imgs = []; }
  // Google Drive share links → the Drive thumbnail endpoint (a direct image, as other sites embed it)
  const drive = (u) => { const m = String(u).match(/drive\.google\.com\/file\/d\/([\w-]+)/); return m ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w1600` : u; };
  const images = [...new Set([p.imagenPrincipal, ...imgs].map((x) => (typeof x === 'string' ? x : x?.url)).filter(Boolean).map(abs).map(drive))];
  const rent = p.enAlquiler && !p.enVenta;
  const cur = /usd|d[oó]lar|us\$/i.test(p.moneda || '') ? 'USD' : /gs|pyg|guaran/i.test(p.moneda || '') ? 'PYG' : null;
  // Lots sold in instalments store the monthly cuota as "precio" (e.g. Gs. 850.000 with "Financiación 130
  // cuotas"): keep it in the description, not as the price.
  // (no guaraní sale price is below Gs. 5.000.000 ≈ US$ 700, so such a value is an instalment, never the price)
  const cuota = cur === 'PYG' && !rent && Number(p.precio) > 0 && Number(p.precio) < 5000000;
  const cuotaTxt = !cuota ? null : /cuota/i.test(`${p.descripcionEs || ''} ${p.caracteristicas || ''}`)
    ? `Cuotas de Gs. ${Number(p.precio).toLocaleString('es-PY')} por mes.` : `Valor publicado en el sitio: Gs. ${Number(p.precio).toLocaleString('es-PY')} (cuota).`;
  return siteRow({
    id: p.codigo || p.id,
    url: `${ORIGIN}/propiedades/${p.id}`,
    title: p.tituloEs || null,
    description: [p.descripcionEs, cuotaTxt].filter(Boolean).join('\n') || null,
    price: !cuota && Number(p.precio) > 0 ? Number(p.precio) : null, currency: cur,
    listingType: rent ? 'rent' : 'sale',
    propertyType: p.tipoPropiedad?.nombreEs || p.tituloEs,
    bedrooms: p.dormitorios, bathrooms: p.banios, parking: p.estacionamientos,
    coveredArea: p.areaCubierta, landArea: p.areaTotal,
    city: p.ciudad || null, neighborhood: p.zona || p.ubicacion || null, address: p.direccion || null,
    lat: p.latitud, lng: p.longitud,
    images,
    extra: { record_id: p.id, estado: p.estado || null },
  }, ctx);
}

export default { fetchPage, mapListing };
