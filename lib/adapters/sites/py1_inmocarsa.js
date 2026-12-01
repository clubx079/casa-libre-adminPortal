// py1_inmocarsa — Inmocarsa (CARSA's real-estate arm, inmocarsa.com.py). "Arandusoft Ogape" PHP site,
// server-rendered. Index: /?p=listado&pagina=N (12 cards/page, all pages, no filters) → detail
// /?id=<id>&p=detalle (h1 title, "COD. n", ", zone , city", price "₲ n", feature row, Descripción,
// gallery background-image URLs, WhatsApp button).
import { siteRow, fetchText, stripHtml, parseMoney, isRentText, whatsappFrom, countryOf } from './kit.js';
import { cached, windowed, tagText, oneLine, textNums, findCity, typeOf } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://inmocarsa.com.py/').replace(/\/?$/, '/');

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_inmocarsa:' + base, async () => {
    const ids = [];
    for (let n = 1; n <= 100; n++) {
      const html = await fetchText(`${base}?p=listado&pagina=${n}`);
      const before = ids.length;
      for (const m of html.matchAll(/\?id=(\d+)&(?:amp;)?p=detalle/g)) if (!ids.includes(m[1])) ids.push(m[1]);
      if (ids.length === before) break;
    }
    return ids.map((id) => ({ id, url: `${base}?id=${id}&p=detalle` }));
  });
}

function parse(html, it, config) {
  const C = countryOf(config);
  const base = baseOf(config);
  const i = html.indexOf('<h1');
  if (i < 0) return null;
  const end = html.indexOf('</main>');
  const main = html.slice(i, end > i ? end : undefined);
  const title = tagText(main, 'h1');
  const cod = (stripHtml(main) || '').match(/COD\.\s*([\w-]+)/)?.[1] || null;
  const ps = [...main.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => oneLine(stripHtml(m[1])));
  const locLine = ps.find((p, k) => k <= 2 && p.includes(',') && !/COD\./.test(p)) || '';
  const loc = locLine.split(',').map((s) => s.trim()).filter(Boolean);
  const priceTxt = oneLine(stripHtml((main.match(/font-size:26px[^>]*>([\s\S]*?)<\/div>/) || [])[1]));
  const money = parseMoney(priceTxt, C.currency);
  const featRow = oneLine(stripHtml((main.match(/padding:14px 0;">([\s\S]*?)<\/div>\s*<h3/) || [])[1]));
  const desc = stripHtml((main.match(/Descripci[oó]n<\/h3>\s*<p[^>]*>([\s\S]*?)<\/p>/) || [])[1]);
  const n = textNums(featRow);
  const area = featRow.match(/([\d.,]+)\s*m²?\s*(?:constr|cubiert)/i)?.[1];
  const land = featRow.match(/([\d.,]+)\s*m²?\s*(?:terreno|lote|sup)/i)?.[1];
  const imgs = [...new Set([...html.matchAll(/uploads\/tenants\/\d+\/propiedades\/\d+\/[^'")\s]+/g)].map((m) => base + m[0]))];
  const city = loc.length ? loc[loc.length - 1] : findCity(title, desc);
  return {
    id: it.id, url: it.url, title, description: desc,
    price: money.price, currency: money.currency,
    listingType: isRentText(title) ? 'rent' : 'sale',
    propertyType: typeOf(title, desc) || (/fracci[oó]n|inmueble rural|hect[aá]rea/i.test(title + ' ' + desc) ? 'terreno' : config.default_type || 'terreno'),
    bedrooms: n.bedrooms, bathrooms: n.bathrooms, coveredArea: area || null, landArea: land || null,
    city, neighborhood: loc.length > 1 ? loc[0] : null,
    phone: whatsappFrom(html, C.prefix),
    images: imgs,
    extra: { cod },
  };
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await indexList(config);
    return windowed(list, skip, top, async (it) => parse(await fetchText(it.url), it, config));
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
