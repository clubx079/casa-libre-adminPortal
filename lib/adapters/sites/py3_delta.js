// py3 batch (2026-12-01): Delta Inmobiliaria (deltainmobiliaria.com.py) — static HTML site, two sources:
//  1. GET /shop-details.html: inline JS object `todoElCatalogo` (houses / developments / rentals; the page renders
//     ?id=<key> from it). Read as data with node:vm in an empty sandbox (timeout). Template placeholders
//     ("Insertar una definicion…") and sold entries are skipped.
//  2. GET /js/terrenos-mapa.js → CONFIG_UBICACIONES {json:"ubicaciones/<x>.json", nombre, ciudad} → GET each JSON:
//     lots {id, nombre, proyecto, manzana, estado, precio, cuota, medidas, superficie, coords[[lat,lng]…]}.
//     Only estado "disponible". Pin = centre of the site's own lot polygon.
// Stable order: catalog keys (sorted), then loteamiento key + lot id.
import vm from 'node:vm';
import { siteRow, fetchText, fetchJson, pool, stripHtml, parseMoney } from './kit.js';
import { num, findCity } from './py3_generic.js';

const ORIGIN = 'https://deltainmobiliaria.com.py';
const cache = new Map();
const abs = (p) => { try { return p ? new URL(p, ORIGIN + '/').href : null; } catch { return null; } };

async function load(config) {
  const origin = (config.base_url || ORIGIN).replace(/\/$/, '');
  const hit = cache.get(origin);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const list = [];
  // 1. catalog
  const det = await fetchText(`${origin}/shop-details.html`);
  const m = det.match(/const\s+todoElCatalogo\s*=\s*(\{[\s\S]*?\n\};)/);
  let cat = {};
  if (m) { try { cat = vm.runInNewContext('(' + m[1].replace(/;\s*$/, '') + ')', Object.create(null), { timeout: 1000 }) || {}; } catch { cat = {}; } }
  for (const id of Object.keys(cat).sort()) {
    const d = cat[id] || {};
    const desc = stripHtml(d.descLarga) || '';
    if (/Insertar una definicion/i.test(`${d.descCorta || ''} ${desc}`)) continue;
    if (d.vendido || /vendido/i.test(String(d.precio || ''))) continue;
    list.push({ kind: 'catalog', id, d, desc });
  }
  // 2. lots
  const js = await fetchText(`${origin}/js/terrenos-mapa.js`);
  const cfgs = [...js.matchAll(/"([a-z_]+)":\s*\{\s*centro:[\s\S]*?json:\s*"([^"]+)"[\s\S]*?nombre:\s*"([^"]+)",\s*ciudad:\s*"([^"]+)"/g)]
    .map((x) => ({ key: x[1], json: x[2], nombre: x[3], ciudad: x[4] })).sort((a, b) => a.key.localeCompare(b.key));
  const arrs = await pool(cfgs, 3, (c) => fetchJson(`${origin}/${c.json}`));
  cfgs.forEach((c, i) => {
    let arr = arrs[i];
    if (!Array.isArray(arr)) arr = arr?.lotes || arr?.features || [];
    arr.filter((l) => String(l.estado || '').toLowerCase() === 'disponible')
      .sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }))
      .forEach((l) => list.push({ kind: 'lot', id: `${c.key}:${l.id}`, c, l }));
  });
  cache.set(origin, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  if (it.kind === 'catalog') {
    const { d, desc } = it;
    const kind = it.id.split('-')[0];
    const pm = parseMoney(stripHtml(d.precio) || '', 'PYG');
    const imgs = Object.keys(d).filter((k) => /^img\d+$/.test(k)).sort((a, b) => +a.slice(3) - +b.slice(3)).map((k) => abs(d[k])).filter(Boolean);
    // development entries (house-construction plans) name their lot: "Terreno: Itaguá - Guazuvirá"
    const terr = desc.match(/Terreno:\s*([^\n✅-]+?)\s*-\s*([^\n✅]+?)\s*(?:✅|\n|$)/i);
    const loc = terr ? { city: /^itagu[aá]$/i.test(terr[1].trim()) ? 'Itauguá' : terr[1].trim(), neighborhood: terr[2].trim() } : findCity(d.titulo, d.descCorta, desc);
    if (kind === 'desarrollo') d.titulo = `Casa a construir de ${String(d.titulo || '').replace(/^Proyectos? de\s*/i, '')}`;
    const area = String(d.titulo || '').match(/([\d.,]+)\s*m²/);
    const land = desc.match(/\((\d[\d.,]*)\s*m²\)/);
    return siteRow({
      id: it.id,
      url: `${ORIGIN}/shop-details.html?id=${it.id}`,
      title: stripHtml(d.titulo),
      description: [stripHtml(d.descCorta), stripHtml(d.cuota), desc].filter(Boolean).join('\n'),
      price: pm.price, currency: pm.currency,
      listingType: kind === 'alquiler' ? 'rent' : 'sale',
      propertyType: kind === 'alquiler' ? (/casa|duplex|d[uú]plex/i.test(d.titulo || '') ? d.titulo : 'departamento') : kind === 'terreno' ? 'terreno' : (d.titulo || 'casa'),
      bedrooms: (desc.match(/(\d+)\s*(?:habitaci|dormitorio)/i) || [])[1], bathrooms: (desc.match(/(\d+)\s*baño/i) || [])[1],
      coveredArea: area ? num(area[1]) : null, landArea: land ? num(land[1]) : null,
      city: loc.city, neighborhood: loc.neighborhood,
      images: imgs,
      extra: { kind: 'catalog' },
    }, ctx);
  }
  const { c, l } = it;
  const pm = parseMoney(String(l.precio || ''), 'PYG');
  const ring = Array.isArray(l.coords) ? l.coords.filter((p) => Array.isArray(p) && p.length >= 2) : [];
  const lat = ring.length ? ring.reduce((a, p) => a + Number(p[0]), 0) / ring.length : null;
  const lng = ring.length ? ring.reduce((a, p) => a + Number(p[1]), 0) / ring.length : null;
  const proyecto = l.proyecto || c.nombre;
  return siteRow({
    id: it.id,
    url: `${ORIGIN}/shop_terrenos.html?ubicacion=${c.key}#${l.id}`,
    title: `Lote en ${proyecto} – ${l.nombre || ''}`.trim(),
    description: [`${proyecto} (${c.ciudad}). ${l.nombre || ''}.`, l.superficie ? `Superficie: ${l.superficie}` : '', l.medidas ? `Medidas: ${l.medidas}` : '', l.precio ? `Precio: ${l.precio}` : '', l.cuota ? `Cuota: ${l.cuota}` : ''].filter(Boolean).join('\n'),
    price: pm.price, currency: pm.currency,
    listingType: 'sale', propertyType: 'terreno',
    landArea: num(l.superficie),
    city: String(c.ciudad || '').replace(/\s*-\s*(central|cordillera|guair[aá]|paraguar[ií])\s*$/i, '') || null, neighborhood: c.nombre,
    lat, lng,
    images: [],
    extra: { kind: 'lot', loteamiento: c.key, estado: l.estado },
  }, ctx);
}

export default { fetchPage, mapListing };
