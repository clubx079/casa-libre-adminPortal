// uy batch (2026-12-01): DOUMP Negocios Inmobiliarios (doump.com.uy, custom PHP site).
// Index: GET /search.php?pagina=N (the site's own all-properties list, sale + rent) → property.php?id=N; id desc.
// Detail: schema.org microdata (name, price, priceCurrency, addressLocality/Region) + "Características"
// <li><strong>Label:</strong> value</li> + "N Dormitorios / N Baños / N Garajes" counters + this listing's own
// assets/img/properties/property_<id>_*.jpg photos.
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, placeOf, opOf, sleep, pagePin, textOf, metaTag } from './uy_html.js';

const cache = new Map();

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const ids = new Set();
  for (let p = 1; p < 200; p++) {
    let h;
    try { h = await fetchText(`${b}/search.php?pagina=${p}`); } catch { break; }
    const before = ids.size;
    for (const m of h.matchAll(/property\.php\?id=(\d+)/g)) ids.add(m[1]);
    if (ids.size === before) break;
    await sleep(250);
  }
  const list = [...ids].sort((a, b2) => Number(b2) - Number(a)).map((id) => ({ id, url: `${b}/property.php?id=${id}` }));
  cache.set(b, { t: Date.now(), list });
  return list;
}

// "45.62 m²" (dot = decimal) / "1.200 m²" (thousands) / "2 ha" (×10000)
const area = (s) => {
  const m = String(s || '').match(/([\d.,]+)\s*(m²|m2|ha)?/i);
  if (!m) return null;
  let v = m[1];
  if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{3}(\.|$)/.test(v) && !/\.\d{1,2}$/.test(v)) v = v.replace(/\./g, '');
  v = Number(v.replace(/,/g, ''));
  if (!Number.isFinite(v) || !v) return null;
  return m[2] && /ha/i.test(m[2]) ? v * 10000 : v;
};

function parse(h, ref, config) {
  if (!/itemprop="name"/.test(h)) return null;
  const main = h.split(/Propiedades similares/i)[0];
  const ip = (n) => { const m = main.match(new RegExp(`itemprop="${n}"[^>]*>([\\s\\S]*?)<\\/`, 'i')); return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : ''; };
  const ipc = (n) => { const m = main.match(new RegExp(`itemprop="${n}"[^>]*content="([^"]*)"`, 'i')); return m ? decodeEntities(m[1]) : ''; };
  const fields = [...main.matchAll(/<li><strong>([^<]+?):?<\/strong>\s*([\s\S]*?)<\/li>/g)].map((m) => [decodeEntities(m[1]).replace(/:$/, '').trim(), textOf(m[2])]);
  const F = (re) => (fields.find(([k]) => re.test(k)) || [])[1] || '';
  const body = textOf(main.slice(Math.max(0, main.indexOf('property-header'))));
  const cnt = (re) => { const m = body.match(re); return m ? Number(m[1]) : null; };
  const b = String(config.base_url).replace(/\/+$/, '');
  const imgs = [...new Set([...main.matchAll(/(?:src|data-src|href)="(assets\/img\/properties\/(?:property|propiedad)_(\d+)_[^"]+)"/g)].filter((m) => m[2] === ref.id).map((m) => `${b}/${m[1]}`))];
  const opRaw = F(/operaci/i) || textOf((main.match(/property-badgee?[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
  let price = num(ip('price'));
  if (placeholderPrice(price)) price = null;
  const region = ip('addressRegion'), locality = ip('addressLocality');
  const zone = F(/barrio/i) || locality;
  const place = region ? { city: region, neighborhood: zone && zone !== region ? zone : null } : placeOf(zone, config.default_city);
  const [lat, lng] = pagePin(h);
  const title = textOf((main.match(/<h1 itemprop="name">([\s\S]*?)<\/h1>/) || [])[1] || '') || metaTag(h, 'og:title');
  return {
    id: ref.id,
    url: ref.url,
    title,
    description: ipc('description') || textOf((main.match(/<h2>Descripci[oó]n<\/h2>([\s\S]*?)<\/div>/i) || [])[1] || '') || null,
    price,
    currency: price ? (uyCurrency(ip('priceCurrency')) || 'USD') : null,
    listingType: opOf(opRaw, ipc('businessFunction'), title) || 'sale',
    propertyType: F(/tipo de propiedad/i) || title,
    bedrooms: cnt(/(\d+)\s+Dormitorios?/i),
    bathrooms: cnt(/(\d+)\s+Baños?/i),
    parking: cnt(/(\d+)\s+Garajes?/i),
    coveredArea: area(F(/[aá]rea edificada/i)) || area(F(/[aá]rea total/i)),
    landArea: area(F(/terreno/i)),
    city: place.city,
    neighborhood: place.neighborhood,
    lat, lng,
    phone: null,
    images: imgs,
    extra: { operation: opRaw || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
