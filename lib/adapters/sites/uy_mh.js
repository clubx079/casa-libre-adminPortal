// uy batch (2026-12-01): MH Propiedades (mhpropiedades.com.uy, Montevideo) — old hand-made PHP site.
// Index: GET /index-4.php?tipo=todos|alqu|apto|casa|terr|otro (the site's own publication lists, one page each)
// → refs (e.g. MHVIA134), ordered alphabetically (stable). Detail: /index-7.php?ref=<REF>&tipo= (title, DESCRIPCIÓN,
// DETALLES "<li><a>Label: value</a></li>", Fotos gallery). Refs are sent exactly as served (one ends in a TAB → %09).
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, placeOf, opOf, sleep, textOf, abs, knownType } from './uy_html.js';

const TABS = ['todos', 'alqu', 'apto', 'casa', 'terr', 'otro'];
const TYPE = { APTO: 'Apartamento', CASA: 'Casa', TERR: 'Terreno' };
const cache = new Map();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const cards = new Map();
  for (const t of TABS) {
    let h;
    try { h = await fetchText(`${b}/index-4.php?tipo=${t}`); } catch { continue; }
    for (const blk of h.split(/<article class="span4">/).slice(1)) {
      const href = blk.match(/href="(index-7\.php\?ref=([^"&]*)&tipo=([^"]*))"/);
      if (!href) continue;
      const refRaw = decodeEntities(href[2]);
      const ref = refRaw.trim();
      if (!ref) continue;
      const card = cards.get(ref) || { id: ref, refRaw, tipo: href[3], tabs: [] };
      card.tabs.push(t);
      if (!card.zone) {
        const tf = [...blk.matchAll(/<div class="text-font">([\s\S]*?)<\/div>/g)].map((m) => textOf(m[1]));
        card.zone = tf[0] || ''; card.priceText = tf[1] || '';
        card.lead = textOf((blk.match(/<div class="lead">([\s\S]*?)<\/div>/) || [])[1] || '');
      }
      cards.set(ref, card);
    }
    await sleep(300);
  }
  const list = [...cards.values()].sort((x, y) => x.id.localeCompare(y.id)).map((x) => ({ ...x, url: `${b}/index-7.php?ref=${encodeURIComponent(x.refRaw)}&tipo=${x.tipo}` }));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  if (!/DETALLES/.test(h)) return null;
  const b = String(config.base_url).replace(/\/+$/, '') + '/';
  const title = textOf((h.match(/<div class="extra-wrap">\s*<div class="text-font">([\s\S]*?)<\/div>/) || [])[1] || '') || ref.lead;
  const typeCode = textOf((h.match(/<div class="fleft">([\s\S]*?)<\/div>/) || [])[1] || '') || (ref.lead || '').split(/\s+/).pop() || '';
  const desc = stripHtml((h.match(/<div class="extra-wrap" style="display:contents;">([\s\S]*?)<\/div>/) || [])[1] || '');
  const details = [...((h.match(/<ul class="list-categories">([\s\S]*?)<\/ul>/) || [])[1] || '').matchAll(/<li><a>([^:<]+):([\s\S]*?)<\/a><\/li>/g)].map((m) => [m[1].trim(), decodeEntities(m[2]).replace(/\s+/g, ' ').trim()]);
  const F = (re) => (details.find(([k]) => re.test(k)) || [])[1] || '';
  const gallery = [...((h.split(/<h2>Fotos<\/h2>/)[1] || '').matchAll(/<img src='([^']*)'/g))].map((m) => abs(m[1], b));
  const mainImg = (h.match(/<span class="img-indent"><img src='([^']*)'/) || [])[1];
  const images = [...new Set(gallery.length ? gallery : (mainImg ? [abs(mainImg, b)] : []))].filter(Boolean).map((u) => u.replace(/ /g, '%20'));
  const priceTxt = F(/precio/i) || ref.priceText || '';
  const pm = /consultar/i.test(priceTxt) || /mt2|m2/i.test(priceTxt) ? null : priceTxt.match(/(U\$S|US\$|USD|u\$s|\$U|UYU|\$)?\s*([\d][\d.,]*)/i);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price) || (price && price < 100)) price = null;
  const zone = F(/zona/i) || ref.zone;
  const place = placeOf(zone ? zone.replace(/\b([A-ZÁÉÍÓÚÑ])([A-ZÁÉÍÓÚÑ]+)/g, (m, a, r) => a + r.toLowerCase()) : '', config.default_city);
  const listingType = typeCode === 'ALQU' || ref.tabs.includes('alqu') ? 'rent' : (opOf(title) || 'sale');
  return {
    id: ref.id,
    url: ref.url,
    title,
    description: desc,
    price,
    currency: price ? (uyCurrency(pm[1]) || (listingType === 'rent' && price < 15000 ? 'USD' : 'USD')) : null,
    listingType,
    propertyType: TYPE[typeCode] || knownType(title, desc) || config.default_type || title,
    bedrooms: int(F(/dormitorios/i)),
    bathrooms: int(F(/baños|banos/i)),
    parking: int(F(/garaje/i)),
    coveredArea: num(F(/construidos/i)) || null,
    landArea: num(F(/terreno/i)) || null,
    city: place.city || config.default_city || null,
    neighborhood: place.neighborhood || (place.city && place.city !== 'Montevideo' && config.default_city === 'Montevideo' ? null : null),
    phone: null,
    images,
    extra: { ref: ref.id, type_code: typeCode || null, price_text: priceTxt || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 2, async (ref) => parse(await fetchText(ref.url, { timeoutMs: 40000 }), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
