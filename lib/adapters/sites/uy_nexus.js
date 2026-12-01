// uy batch (2026-12-01): agency sites whose listing pages carry a RealEstateListing JSON-LD (NexusProps — e.g.
// uruguaysothebysrealty.com — and the ri.com.uy Next.js sites such as dionistuart.com; config.link_re / id_re pick the URLs).
// Detail: the page's RealEstateListing JSON-LD (name, description, image[], mainEntity @type/address/geo/rooms,
// offers[] with price, currency and businessFunction Sell/LeaseOut) + the breadcrumb (operation › type › zone) +
// "N m² …" figures from the page text + the listing agent's WhatsApp button.
// A seasonal rental lists one price per period; the first offer (the full period) is kept.
// Config: { cc:'uy', base_url, sitemap?, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml } from './kit.js';
import { jsonLd, sitemapLocs, num, int, uyCurrency, placeholderPrice, inUy, placeOf, opOf, textOf, waFrom, knownType, sleep, findPlace, isMvdBarrio } from './uy_html.js';

const cache = new Map();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const urls = new Set();
  const linkRe = config.link_re ? new RegExp(config.link_re, 'i') : /\/propiedad\/[^/?#]+\/?$/i;
  const add = (l) => {
    let u; try { u = new URL(decodeEntities(l), b + '/'); } catch { return false; }
    u.hash = ''; u.search = '';
    if (config.host_alias) u.host = new URL(b).host;   // the site links its rebranded host
    const s = (config.keep_slash ? u.href : u.href.replace(/\/$/, '')).replace(/^http:/, 'https:');
    if (!linkRe.test(s) || urls.has(s)) return false;
    urls.add(s); return true;
  };
  // 1. sitemap(s) (config.sitemap: false = none)
  const queue = config.sitemap === false ? [] : [config.sitemap || `${b}/sitemap.xml`];
  for (let i = 0; i < queue.length && i < 30; i++) {
    let locs = [];
    try { locs = sitemapLocs(await fetchText(queue[i])); } catch { /* none */ }
    for (const l of locs) {
      if (/\.xml(\?|$)/i.test(l)) { if (!queue.includes(l)) queue.push(l); continue; }
      add(l);
    }
    if (i) await sleep(200);
  }
  // 2. the site's own listing pages ("{n}" = page number), until a page adds nothing
  for (const tpl of config.pages || []) {
    for (let n = 1; n <= (tpl.includes('{n}') ? Number(config.max_pages || 60) : 1); n++) {
      let h;
      try { h = await fetchText(tpl.replace('{n}', String(n))); } catch { break; }
      let added = 0;
      for (const m of h.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) if (add(m[1])) added++;
      if (!added) break;
      await sleep(250);
    }
  }
  const idOf = (url) => (config.id_re ? (url.match(new RegExp(config.id_re)) || [])[1] : null) || (url.match(/-([0-9a-f]{6,})\/?$/i) || [])[1] || url.replace(/\/$/, '').split('/').pop();
  const list = [...urls].map((url) => ({ id: idOf(url), url })).sort((a, b2) => (Number(b2.id) - Number(a.id)) || a.url.localeCompare(b2.url));
  cache.set(b, { t: Date.now(), list });
  return list;
}

const SELL = /sell|venta/i, LEASE = /lease|rent|alquiler/i;

function parse(h, ref, config) {
  const nodes = jsonLd(h);
  const L = nodes.find((n) => /RealEstateListing/i.test([].concat(n['@type']).join(','))) || {};
  const crumbs = (nodes.find((n) => /BreadcrumbList/i.test([].concat(n['@type']).join(',')))?.itemListElement || []).map((x) => decodeEntities(x.name || ''));
  const E = L.mainEntity || L.about || {};
  const offers = [].concat(L.offers || []);
  const sale = offers.find((o) => SELL.test(`${o.businessFunction} ${o.name}`) && Number(o.price) > 0);
  const rent = offers.find((o) => LEASE.test(`${o.businessFunction} ${o.name}`) && Number(o.price) > 0);
  const offer = sale || rent || offers.find((o) => Number(o.price) > 0) || null;   // offers without businessFunction: op from the words
  let price = offer ? num(offer.price) : null;
  if (placeholderPrice(price)) price = null;
  const opCrumb = crumbs.slice(1, 3).join(' ');
  const listingType = sale ? 'sale' : rent ? 'rent' : (opOf(opCrumb, offers.map((o) => o.name).join(' '), L.name, ref.url) || 'sale');
  const addr = E.address || {};
  const zone = (String(E.containedInPlace?.name || '').split(',')[0] || crumbs[4] || '').trim();
  let city = addr.addressLocality || null;
  if (!city) city = placeOf(zone, config.default_city).city;
  let cityBarrio = null;
  if (city && isMvdBarrio(city)) { cityBarrio = city; city = 'Montevideo'; }   // a Montevideo barrio given as the locality
  const fp = !zone ? findPlace(L.name || E.name || '') : null;   // zone named in the title ("… Pinares Punta del Este")
  const geo = E.geo || {};
  const t = textOf(h.replace(/<svg[\s\S]*?<\/svg>/g, ' '));
  const area = (re) => { const m = t.match(re); return m ? num(m[1]) : null; };
  const covered = num(E.floorSize?.value ?? L.floorSize?.value) ?? area(/(\d[\d.,]*)\s*m²\s*(?:edificad|construid|cubiert|propios|interiores)/i) ?? area(/(?:edificad[oa]s?|construid[oa]s?|cubiert[oa]s?)\s*:?\s*(\d[\d.,]*)\s*m²/i);
  const land = area(/(\d[\d.,]*)\s*m²\s*(?:de\s*)?(?:terreno|solar|lote)/i) ?? area(/(?:terreno|solar)\s*:?\s*(\d[\d.,]*)\s*m²/i);
  const hect = area(/(\d[\d.,]*)\s*(?:ha|hás|hectáreas)\b/i);
  const title = decodeEntities(L.name || E.name || '') || null;
  return {
    id: ref.id,
    url: ref.url,
    title,
    description: stripHtml(L.description || '') || null,
    price,
    currency: price ? (uyCurrency(offer.priceCurrency) || 'USD') : null,
    listingType,
    propertyType: crumbs[3] || ({ Apartment: 'departamento', House: 'casa', SingleFamilyResidence: 'casa', Residence: 'casa' })[[].concat(E['@type'] || [])[0]] || knownType(title) || title,
    bedrooms: int(E.numberOfBedrooms ?? E.numberOfRooms),
    bathrooms: int(E.numberOfBathroomsTotal ?? E.numberOfFullBathrooms),
    coveredArea: covered,
    landArea: land ?? (hect ? hect * 10000 : null),
    city,
    neighborhood: zone && zone !== city ? zone : (cityBarrio || (fp && fp.neighborhood && fp.city === city ? fp.neighborhood : null)),
    province: addr.addressRegion || null,
    lat: inUy(geo.latitude, geo.longitude) ? geo.latitude : null,
    lng: inUy(geo.latitude, geo.longitude) ? geo.longitude : null,
    phone: waFrom(h),
    images: [].concat(L.image || E.image || []).filter((u) => typeof u === 'string'),
    extra: { offers: offers.length, seasonal: offers.some((o) => /temporada/i.test(o.name || '')) || undefined },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
