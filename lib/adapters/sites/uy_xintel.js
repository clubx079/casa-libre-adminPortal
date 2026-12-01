// uy batch (2026-12-01): agency sites on the Xintel / Amaira web (e.g. BDI Inmobiliaria, bdi.uy, branch code LAD).
// Index: the site's own map feed GET /ajax_map.php?rppagina=800&…&page=N (no key; 20 per page, datos.cantidad = total),
// ordered by in_num desc (stable). Detail: GET /ficha.php?ficha=<CODSUC><in_num> → the server-rendered
// <div class="contenido-ficha-ia"> block (h1, "… en <Zona>, <Ciudad>", price, dormitorios, superficies, description).
// Photos: the feed's img_princ + og:image (the gallery comes from a keyed Xintel API, not used).
// Map pin: the feed's own in_coo ("lat,lng") when inside Uruguay.
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, fetchJson, pool, decodeEntities, stripHtml } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, inUy, placeOf, opOf, sleep, tidyName } from './uy_html.js';

const cache = new Map();
const Q = 'rppagina=800&tipo=&a1=&ope=&loc=&concreta=&valor_minimo=&valor_maximo=&cod=&b=';

async function feed(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const by = new Map();
  let total = null;
  for (let p = 0; p < 100; p++) {
    const j = await fetchJson(`${b}/ajax_map.php?${Q}&page=${p}`);
    const f = j?.resultado?.fichas || [];
    total = Number(j?.resultado?.datos?.cantidad) || total;
    let added = 0;
    for (const x of f) { const id = `${x.codsuc}${x.in_num}`; if (!by.has(id)) { by.set(id, x); added++; } }
    if (!f.length || !added || (total && by.size >= total)) break;
    await sleep(250);
  }
  const list = [...by.entries()].map(([id, f]) => ({ id, f, url: `${b}/ficha.php?ficha=${id}` })).sort((a, b2) => Number(b2.f.in_num) - Number(a.f.in_num));
  cache.set(b, { t: Date.now(), list });
  return list;
}

const strip = (s) => (stripHtml(decodeEntities(String(s || ''))) || '').replace(/\s+/g, ' ').trim();

function parse(h, ref) {
  const f = ref.f;
  const bi = h.indexOf('<div class="contenido-ficha-ia">');
  const blk = bi >= 0 ? h.slice(bi, bi + 40000) : '';
  const ps = [...blk.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => strip(m[1]));
  const lab = (re) => { const p = ps.find((x) => re.test(x)); return p ? p.replace(re, '').trim() : ''; };
  const h1 = strip((blk.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1]);
  const desc = stripHtml(decodeEntities((blk.match(/<div class="descripcion">([\s\S]*?)<\/div>/) || [])[1] || '')) || f.desc || null;
  const op = opOf(f.operacion) || 'sale';
  const pm = lab(/^Precio:\s*/).match(/(U\$S|USD|\$U|\$)\s*([\d.,]+)/);
  let price, currency;
  if (pm) { price = num(pm[2]); currency = uyCurrency(pm[1]); }
  else if (op === 'rent' && Number(f.alquiler_precio)) { price = Number(f.alquiler_precio); currency = uyCurrency(f.alquiler_moneda); }
  else if (Number(f.venta_precio)) { price = Number(f.venta_precio); currency = uyCurrency(f.venta_moneda); }
  if (placeholderPrice(price)) price = null;
  const pl = (ps[0] || '').match(/\ben\s+(.+?),\s*(.+)$/);
  const place = pl ? { city: tidyName(pl[2]), neighborhood: tidyName(pl[1]) } : placeOf(null);
  if (place.city && place.neighborhood && place.city.toLowerCase() === place.neighborhood.toLowerCase()) place.neighborhood = null;
  const [lat, lng] = String(f.in_coo || '').split(',').map((s) => s.trim());
  const ogImgs = [...h.matchAll(/<meta property="og:image" content="([^"]+)"/g)].map((m) => decodeEntities(m[1]));
  const land = num(lab(/^Superficie de terreno:\s*/));
  return {
    id: ref.id,
    url: ref.url,
    title: h1 || strip(f.titulo) || null,
    description: desc,
    price: price || null,
    currency: price ? (currency || 'USD') : null,
    listingType: op,
    propertyType: f.tipo || h1,
    bedrooms: int(f.dormitorios) ?? int((ps.find((x) => /^\d+\s+dormitorio/i.test(x)) || '')),
    bathrooms: int(f.banio),
    parking: int(f.cocheras_sum) || int(f.cochera) || null,
    coveredArea: num(lab(/^Superficie cubierta:\s*/)) || num(f.in_sto) || null,
    landArea: land || null,
    city: place.city,
    neighborhood: place.neighborhood,
    address: strip(f.direccion_completa) || null,
    lat: inUy(lat, lng) ? lat : null,
    lng: inUy(lat, lng) ? lng : null,
    phone: f.vendedor_celular || f.vendedor_telefono || null,
    images: [...new Set([f.img_princ, ...ogImgs].filter((u) => /^https?:\/\//.test(u || '')))],
    extra: { agent: [f.vendedor_nombre, f.vendedor_apellido].filter(Boolean).join(' ') || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await feed(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => {
    let h = '';
    try { h = await fetchText(ref.url); } catch { /* feed data only */ }
    return parse(h, ref);
  });
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
