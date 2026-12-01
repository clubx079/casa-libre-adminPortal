// uy batch (2026-12-01): Braglia Inmobiliaria (braglia.com.uy, custom Rails site).
// Index: GET /propiedades/listado/{venta|alquiler} + the site's own JS pager XHR
// GET /propiedades/listado/<op>/pagina-N?page=N&page_change=true (20 cards per page); ids ordered desc (stable).
// Detail: GET /propiedades/<id>-<slug> → h1 ("<Tipo> … en <Barrio>"), address line, operation badge, price
// (h2.price-text; "U$S" dollars, "$" pesos), Referencia, "Label: value" facts, description, active_storage photos.
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, placeOf, opOf, sleep, pagePin } from './uy_html.js';

const cache = new Map();
const XHR = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'text/javascript, application/javascript, */*; q=0.01' };
const strip = (s) => (stripHtml(String(s || '')) || '').replace(/[ \t]+/g, ' ').trim();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const found = new Map();
  for (const op of ['venta', 'alquiler']) {
    for (let p = 1; p <= 100; p++) {
      const u = p === 1 ? `${b}/propiedades/listado/${op}` : `${b}/propiedades/listado/${op}/pagina-${p}?page=${p}&page_change=true`;
      let h;
      try { h = await fetchText(u, p === 1 ? {} : { headers: XHR }); } catch { break; }
      let added = 0;
      for (const m of h.matchAll(/\/propiedades\/(\d{2,})-[a-z0-9-]+/g)) {
        if (found.has(m[1])) continue;
        found.set(m[1], { id: m[1], url: b + m[0], op });
        added++;
      }
      if (!added) break;
      await sleep(250);
    }
  }
  const list = [...found.values()].sort((a, b2) => Number(b2.id) - Number(a.id));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  const h1 = strip((h.match(/<h1 class="estate-header-description[^"]*">([\s\S]*?)<\/h1>/) || [])[1]);
  if (!h1) return null;
  const addr = strip((h.match(/<h6 class="estate-text">([\s\S]*?)<\/h6>/) || [])[1]);
  const opTxt = strip((h.match(/<div class="estate-operation-desktop">([\s\S]*?)<\/div>/) || [])[1]);
  const priceTxt = strip((h.match(/<h2 class="estate-text price-text">([\s\S]*?)<\/h2>/) || [])[1]);
  const ref2 = strip((h.match(/<strong>Referencia:<\/strong>([\s\S]*?)(?:&nbsp;|<)/) || [])[1]);
  const facts = Object.fromEntries([...h.matchAll(/<strong class='description-text'>([^<]+?):?<\/strong>\s*<p class="mb-0">([\s\S]*?)<\/p>/g)].map((m) => [strip(m[1]).replace(/:$/, ''), strip(m[2])]));
  const lastFact = [...h.matchAll(/<strong class='description-text'>[\s\S]*?<\/p>\s*<\/div>\s*<\/div>/g)].pop();
  let desc = '';
  if (lastFact) { const rest = h.slice(lastFact.index + lastFact[0].length); const e = rest.search(/<div class="col-lg-12 order-/); desc = stripHtml(rest.slice(0, e >= 0 ? e : 4000)) || ''; }
  const imgs = [...new Set([...h.matchAll(/<img[^>]+src="(https:\/\/braglia\.com\.uy\/rails\/active_storage\/[^"]+)"/g)].map((m) => decodeEntities(m[1])))];
  const pm = priceTxt.match(/(U\$S|USD|\$U|\$)\s*([\d.,]+)/);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const zone = (h1.match(/\ben\s+([^,]+?)\s*$/i) || [])[1] || '';
  const place = placeOf(zone, config.default_city);
  const listingType = opOf(opTxt) || (ref.op === 'alquiler' ? 'rent' : 'sale');
  const [lat, lng] = pagePin(h);
  return {
    id: ref.id,
    url: ref.url,
    title: h1,
    description: desc || null,
    price,
    currency: price ? (uyCurrency(pm[1]) || 'USD') : null,
    listingType,
    propertyType: (h1.split(/\s+de\s+|\s+en\s+/i)[0] || '').trim() || h1,
    bedrooms: int(facts['Dormitorios']),
    bathrooms: int(facts['Baños']),
    parking: int(facts['Garage'] || facts['Garaje'] || facts['Cocheras']),
    coveredArea: num(facts['Área Edificada'] || facts['Superficie Edificada']),
    landArea: num(facts['Área Terreno'] || facts['Superficie Terreno']),
    city: place.city || config.default_city || null,
    neighborhood: place.neighborhood || (place.city && place.city !== (config.default_city || '') ? null : null),
    address: addr || null,
    lat, lng,
    phone: null,
    images: imgs,
    extra: { ref: ref2 || null, operation_badge: opTxt || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
