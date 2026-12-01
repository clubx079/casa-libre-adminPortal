// Adapter: O'Brien CRM agency sites (Next.js front-end over api.obriencrm.com) — first: CityMax El Salvador
// (citymax-sv.com). config: { cc, base_url, list_paths: ['/propiedades-venta', '/propiedades-renta'], ... }
// Index: the union of the site's /sitemap.xml and its listing pages (/propiedades-venta, /propiedades-renta
// list every active listing on one page), keeping the individual listings /<idInmueble>/<slug> — development
// projects (/p<id>/…, many units, no single price) are left out. Sorted by id → stable order.
// Detail: the page's RSC payload (self.__next_f) carries the CRM record "property":{idInmueble, nombreInmueble,
// precioVenta/precioRenta + monedas, grupoInmueble, nroHabitaciones, nroBanios, nroMediobanios,
// nroEstacionamientos, areaConstruccion/areaTerreno + units, provincia/municipio/localidad, ubicacionMaps
// "lat,lng" (the site's own pin), imagenesGaleria (originals on api.obriencrm.com), ejecutivoAsociado* (the
// listing agent's name / phone), claveInterna (ref), descripcionLarga (an RSC text chunk "$1a")}.
import { siteRow, fetchText, pool, decodeEntities, stripHtml, num } from './kit.js';

const V2_M2 = 0.698737;

async function index(config) {
  const base = String(config.base_url).replace(/\/+$/, '');
  const paths = config.list_paths || ['/propiedades-venta', '/propiedades-renta'];
  const ids = new Map();
  const add = (id, slug) => { if (!ids.has(id)) ids.set(id, `${base}/${id}/${slug}`); };
  const pages = await pool([`${base}/sitemap.xml`, ...paths.map((p) => base + p)], 2, async (u) => fetchText(u));
  for (const t of pages) {
    if (!t) continue;
    for (const m of t.matchAll(/(?:href="|<loc>\s*https?:\/\/[^/<"]+)\/(\d{3,})\/([a-z0-9][a-z0-9-]*)/gi)) add(m[1], m[2]);
  }
  if (!ids.size) throw new Error('obriencrm: no listings found in the sitemap / listing pages');
  return [...ids.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([, u]) => u);
}

// RSC: concatenate the self.__next_f.push([1,"…"]) strings
function rscText(html) {
  let out = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { out += JSON.parse(m[1]); } catch { /* skip */ } }
  return out;
}
function balancedObject(s, start) {
  let depth = 0, inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return s.slice(start, i + 1); }
  }
  return null;
}
function rscChunk(rsc, ref) {   // "$1a" → the text chunk "1a:T<hex len>,<text>"
  const m = rsc.match(new RegExp(`(?:^|\\n)${ref}:T([0-9a-f]+),`));
  if (!m) return null;
  const startIdx = m.index + m[0].length;
  const buf = Buffer.from(rsc.slice(startIdx), 'utf8');
  return buf.subarray(0, parseInt(m[1], 16)).toString('utf8');
}

function parseDetail(html, url) {
  const rsc = rscText(html);
  const k = rsc.indexOf('"property":{"idInmueble"');
  if (k < 0) return null;
  const obj = balancedObject(rsc, k + 11);
  let p; try { p = JSON.parse(obj); } catch { return null; }
  let desc = p.descripcionLarga;
  if (typeof desc === 'string' && /^\$[0-9a-f]+$/.test(desc)) desc = rscChunk(rsc, desc.slice(1));
  return { url, p, desc };
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const urls = await index(config);
  const items = await pool(urls.slice(skip, skip + top), 3, async (u) => parseDetail(await fetchText(u), u));
  return { total: urls.length, items: items.filter(Boolean) };
}

const toM2 = (v, unit) => { const n = num(v); if (!(n > 0)) return null; return /v/i.test(unit || '') ? Math.round(n * V2_M2 * 100) / 100 : /ha/i.test(unit || '') ? n * 10000 : /mz|manz/i.test(unit || '') ? Math.round(n * 6987.37) : n; };

function mapListing(it, ctx) {
  const { p } = it;
  const sale = num(p.precioOferta) || num(p.precioVenta);
  const rentP = num(p.precioOfertaRenta) || num(p.precioRenta);
  const isRent = !sale && !!rentP || (Number(p.parm_tipooperacion_idparm_tipoOperacion) === 2 && !sale);
  const [lat, lng] = String(p.ubicacionMaps || '').split(',').map((x) => num(x));
  const halfBaths = num(p.nroMediobanios) || 0;
  const images = (p.imagenesGaleria || []).map((g) => g?.imagen).filter(Boolean).map((u) => u.replace(/([^:])\/\/+/g, '$1/'));
  if (!images.length && p.imagenPortada) images.push(p.imagenPortada.replace(/([^:])\/\/+/g, '$1/'));
  const muni = p.municipio || null, loc = p.localidad || null;
  const deburr = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  return siteRow({
    id: p.idInmueble, url: it.url, title: decodeEntities(p.nombreInmueble || '').trim() || null,
    description: stripHtml(it.desc || '') || p.descripcionSeo || null,
    price: isRent ? rentP : sale, currency: (isRent ? p.monedaRenta : p.monedaVenta) || 'USD',
    listingType: isRent ? 'rent' : 'sale',
    propertyType: p.grupoInmueble || p.tipoInmuebleUbicacion || null,
    bedrooms: num(p.nroHabitaciones) || null,
    bathrooms: num(p.nroBanios) || (halfBaths ? 1 : null),   // full baths (a half bath alone counts as 1)
    parking: num(p.nroEstacionamientos) || null,
    coveredArea: toM2(p.areaConstruccion, p.unidadConstruccion) || toM2(p.areaOficina, p.unidadOficina) || toM2(p.areaBodega, p.unidadBodega),
    landArea: toM2(p.areaTerreno, p.unidadTerreno),
    city: muni || loc, province: p.provincia || null,
    neighborhood: loc && deburr(loc) !== deburr(muni) ? loc : null,
    lat, lng,
    phone: p.ejecutivoAsociadoTelefono1 || p.ejecutivoAsociadoTelefono2 || null,
    contactName: null,
    images,
    extra: { ref: p.claveInterna || null, agent: p.ejecutivoAsociadoNombre || null, agent_email: p.ejecutivoAsociadoEmail || null, created: p.fechaCreado || null, sale_price: sale || null, rent_price: rentP || null },
  }, ctx);
}

export default { fetchPage, mapListing };
