// Site adapter: Tokko Broker agency websites (the classic Tokko web template: /Propiedades load-more
// listing pages + /p/<id>-<slug> detail pages). Shared by several agencies, configured per site:
//   config = { cc, base_url, platform: 'tokko', contact_phone, contact_name, default_city,
//              index_path?: '/Propiedades' }
// Index: GET <base>/Propiedades?o=2,2&p=N (the site's own load-more HTML, 20 per page, stable order),
// total = the "N Resultados" counter. Details only for the requested window.
import { siteRow, fetchText, pool, decodeEntities, stripHtml, parseMoney, whatsappFrom, countryOf, num } from './kit.js';

const cache = new Map();   // base → { t, ids: [{id,url}], pages, done, total }

const base = (config) => String(config.base_url || '').replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const e404 = (e) => e && (e.status === 404 || e.status === 410);

async function ensureIndex(config, need) {
  const b = base(config);
  let c = cache.get(b);
  if (!c || Date.now() - c.t > 30 * 60 * 1000) { c = { t: Date.now(), ids: [], seen: new Set(), pages: 0, done: false, total: null }; cache.set(b, c); }
  const path = config.index_path || '/Propiedades';
  while (!c.done && c.ids.length < need) {
    const p = c.pages + 1;
    // polite pacing; Tokko answers 429 when hammered → back off, and fail loudly instead of truncating the index
    if (p > 1) await sleep(Number(config.page_delay_ms) || 500);
    let html = null, err = null;
    for (const wait of [0, 8000, 20000, 45000]) {
      if (wait) await sleep(wait);
      try { html = await fetchText(`${b}${path}?o=2,2&p=${p}`); break; } catch (e) { err = e; if (e.status && e.status !== 429 && e.status < 500) break; }
    }
    if (html == null) {
      if (e404(err)) { c.done = true; break; }
      throw new Error(`tokko index page ${p} failed: ${err?.message || err}`);
    }
    c.pages = p;
    if (c.total == null) { const m = html.match(/(\d[\d.]*)\s*Resultados/i); if (m) c.total = Number(m[1].replace(/\./g, '')); }
    // the load-more pages answer "--NoMoreProperties--" past the end (page 1 carries the string in its JS)
    if (p > 1 && /^\s*--NoMoreProperties--/.test(html)) { c.done = true; }
    const before = c.ids.length;
    for (const m of html.matchAll(/href=["'](\/p\/(\d+)[^"']*)["']/gi)) {
      if (c.seen.has(m[2])) continue;
      c.seen.add(m[2]);
      c.ids.push({ id: m[2], url: b + m[1] });
    }
    if (c.ids.length === before) c.done = true;
    if (p >= 400) c.done = true;
  }
  return c;
}

function field(html, label) {
  const re = new RegExp(`<b>\\s*${label}\\s*</b>\\s*<br\\s*/?>\\s*([^<]+)`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1]).trim() : null;
}
function li(html, label) {
  const re = new RegExp(`</i>\\s*${label}\\s*:\\s*([^<]+)</li>`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1]).trim() : null;
}

// Tokko only shows the location leaf ("Ubicación") and its parent (in the photo alt). In Paraguay the
// parent is either a department (→ the leaf is the city), an Asunción zone (→ Asunción, leaf = barrio),
// the same town (→ city), or a town (→ city, leaf = barrio).
const PY_DEPTS = ['concepcion', 'san pedro', 'cordillera', 'guaira', 'caaguazu', 'caazapa', 'itapua', 'misiones', 'paraguari', 'alto parana', 'central', 'neembucu', 'amambay', 'canindeyu', 'presidente hayes', 'boqueron', 'alto paraguay'];
const ASU_ZONES = ['asuncion', 'santisima trinidad', 'la recoleta', 'recoleta', 'san roque', 'catedral', 'la encarnacion', 'encarnacion', 'zona norte', 'zona sur', 'centro', 'villa morra', 'las mercedes'];
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function placeFrom(leaf, parent, config) {
  if (!leaf && !parent) return { city: null, neighborhood: null, province: null };
  if (!parent) return { city: leaf, neighborhood: null, province: null };
  if (!leaf) return { city: parent, neighborhood: null, province: null };
  const l = fold(leaf), p = fold(parent);
  if (l === p) return { city: leaf, neighborhood: null, province: null };
  if (String(config.cc || 'py').toLowerCase() === 'py') {
    if (ASU_ZONES.includes(p)) return { city: 'Asunción', neighborhood: leaf, province: null };
    if (PY_DEPTS.includes(p)) return { city: leaf, neighborhood: null, province: parent };
  }
  return { city: parent, neighborhood: leaf, province: null };
}

function parseDetail(html, ref, config) {
  const C = countryOf(config);
  const og = (k) => { const m = html.match(new RegExp(`<meta[^>]+property=["']${k}["'][^>]*content=["']([^"']*)["']`, 'i')); return m ? decodeEntities(m[1]).trim() : null; };
  const title = og('og:title') || stripHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  // operations: first one listed (venta before alquiler on dual listings)
  const head = html.slice(html.indexOf('operations-box'), html.indexOf('operations-box') + 4000);
  const ops = [];
  for (const seg of head.split(/operation-type-div operation-type-div-/).slice(1)) {
    const op = (seg.match(/^([a-z-]+)/i) || [])[1]?.toLowerCase();
    for (const s of seg.matchAll(/<span>\s*([^<]*)<\/span>/gi)) ops.push({ op, price: decodeEntities(s[1]).trim() });
  }
  const priced = ops.filter((o) => /[1-9]/.test(o.price));   // "USD0" = a hidden price; a 2nd operation often has the real one
  const op = priced.find((o) => o.op === 'venta') || priced[0] || ops.find((o) => o.op === 'venta') || ops[0] || null;
  const money = op ? parseMoney(op.price.replace(/^USD/i, 'USD '), C.currency) : { price: null, currency: null };
  const listingType = op ? (/alquiler/.test(op.op) ? 'rent' : 'sale') : (/alquiler/i.test(title || '') && !/venta/i.test(title || '') ? 'rent' : 'sale');
  const images = [...html.matchAll(/<li[^>]+data-thumb=["'](https?:\/\/static\.tokkobroker\.com\/[^"']+)["']/gi)].map((m) => m[1]);
  if (!images.length) { const o = og('og:image'); if (o) images.push(o); }
  // photo alt = "Foto <Tipo> en <Op> en <Ubicación>, <Ubicación padre> <Dirección>" → the parent location = city
  const address = decodeEntities((html.match(/<div class=["']title-address["']>([^<]*)</i) || [])[1] || '').trim() || null;
  const neighborhood = field(html, 'Ubicación');
  let city = null;
  const altM = html.match(/alt=["']Foto [^"']*?,\s*([^"']+)["']/i);
  if (altM) {
    let rest = decodeEntities(altM[1]).replace(/\s+/g, ' ').trim();
    if (address && rest.toLowerCase().endsWith(address.toLowerCase())) rest = rest.slice(0, rest.length - address.length).trim();
    if (rest && rest.length <= 40) city = rest;
  }
  let leaf = neighborhood, province = null;
  const loc = placeFrom(leaf, city, config);
  city = loc.city; leaf = loc.neighborhood; province = loc.province;
  const descRaw = (html.match(/<div id=["']prop-desc["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i) || html.match(/<div id=["']prop-desc["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1];
  const description = descRaw ? stripHtml(decodeEntities(descRaw)) : og('og:description');
  const geo = html.match(/setView\(\[\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*\]/);
  const area = (s) => num(String(s || '').replace(/m².*/i, ''));
  // some PY agencies also list abroad (e.g. Punta del Este): keep only listings inside the configured country
  if (String(config.cc || 'py').toLowerCase() === 'py') {
    const la = geo ? Number(geo[1]) : null, lo = geo ? Number(geo[2]) : null;
    if (la != null && lo != null && (la > -19 || la < -28 || lo > -54 || lo < -63)) return null;
    if (/punta del este|maldonado|uruguay|argentina|brasil|brazil|miami|florida|espa[ñn]a/i.test(`${title} ${city || ''} ${neighborhood || ''}`)) return null;
  }
  return {
    id: ref.id,
    url: ref.url,
    title,
    description,
    price: money.price,
    currency: money.currency,
    listingType,
    propertyType: field(html, 'Tipo de Propiedad') || title,
    bedrooms: num(li(html, 'Dormitorios') || field(html, 'Dormitorios')),
    bathrooms: num(li(html, 'Baños') || field(html, 'Baños')),
    parking: num(li(html, 'Cocheras')),
    coveredArea: area(field(html, 'Total construido') || field(html, 'Cubierta') || field(html, 'Superficie cubierta')),
    landArea: area((html.match(/<\/i>\s*Terreno\s*:\s*([^<]+)<\/li>/i) || [])[1] || field(html, 'Terreno')),
    city,
    neighborhood: leaf,
    province,
    address: [address, leaf, city].filter(Boolean).join(', ') || null,
    lat: geo ? geo[1] : null,
    lng: geo ? geo[2] : null,
    phone: whatsappFrom(html, C.prefix),
    images,
    extra: { tokko_id: ref.id, operations: ops },
  };
}

async function fetchPage(config, filters, skip, top) {
  const c = await ensureIndex(config, skip + top);
  const total = c.total ?? c.ids.length;
  const win = c.ids.slice(skip, skip + top);
  const items = await pool(win, 3, async (ref) => parseDetail(await fetchText(ref.url), ref, config));
  return { total: Math.max(total, c.ids.length), items: items.filter(Boolean) };
}

function mapListing(item, ctx) {
  return siteRow(item, ctx);
}

export default { fetchPage, mapListing };
