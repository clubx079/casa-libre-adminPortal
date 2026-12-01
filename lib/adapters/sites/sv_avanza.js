// Adapter: Inmobiliaria Avanza (avanzaelsalvador.com, El Salvador) — small Laravel site.
// Index: the /properties listing page(s) — each card opens /property/<slug> (onclick); the numeric
// /property/<n> links on the cards are dead (404), so only slug links are kept. ?page=N is followed while it
// adds new slugs. Sorted → stable order.
// Detail: /property/<slug>: title (.property-street-name), location badge (.property-city "Zona, Ciudad"),
// type badge, icon facts (fa-bed / fa-toilet|fa-bath / fa-car / fa-ruler-combined), "Precio: $169,000.00
// (En Venta|En Alquiler)", "Área de Terreno / Área de Construcción", "Descripción de la Propiedad",
// the carousel photos (/storage/properties/horizontal/…). No coordinates, no per-listing phone → the agency's.
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num, parseMoney } from './kit.js';

async function index(base) {
  const slugs = new Set();
  for (let page = 1; page <= 20; page++) {
    let html;
    try { html = await fetchText(`${base}/properties${page > 1 ? `?page=${page}` : ''}`); } catch (e) { if (page > 1) break; throw e; }
    const before = slugs.size;
    for (const m of html.matchAll(/\/property\/([a-z0-9][a-z0-9-]*[a-z][a-z0-9-]*)(?=['"?#])/gi)) slugs.add(m[1]);
    if (slugs.size === before) break;
  }
  return [...slugs].sort().map((s) => `${base}/property/${s}`);
}

function parseDetail(html, url) {
  const body = html.slice(Math.max(0, html.search(/<body/i)));
  const cut = body.search(/Últimas Propiedades|&Uacute;ltimas Propiedades/);
  const main = cut > 0 ? body.slice(0, cut) : body;
  const g = (re) => { const m = main.match(re); return m ? stripHtml(m[1]) : null; };
  const facts = {};
  for (const m of main.matchAll(/<strong>([^<]+?):?<\/strong>\s*<span>([\s\S]*?)<\/span>/g)) facts[decodeEntities(m[1]).replace(/:$/, '').trim().toLowerCase()] = stripHtml(m[2]);
  const icon = (cls) => { const m = main.match(new RegExp(`<i class="fas fa-(?:${cls})"></i>\\s*([\\d.,]+)`)); return m ? num(m[1]) : null; };
  const images = [...new Set([...main.matchAll(/<img[^>]+src="([^"]+\/storage\/properties\/[^"]+)"/g)].map((m) => m[1]))];
  const desc = (main.match(/Descripci[oó]n de la Propiedad\s*<\/[^>]+>([\s\S]*?)(?:Servicios de la Propiedad|Cont[aá]ctanos)/) || [])[1];
  return {
    url, title: g(/class="property-street-name">([\s\S]*?)<\/p>/), location: g(/class="property-city[^"]*">([\s\S]*?)<\/span>/),
    type: g(/class="badge[^"]*property-type">([\s\S]*?)<\/span>/), facts,
    beds: icon('bed'), baths: icon('toilet|bath'), parking: icon('car'), area: icon('ruler-combined'),
    description: stripHtml(desc || ''), images,
  };
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const base = String(config.base_url || 'https://avanzaelsalvador.com').replace(/\/+$/, '');
  const urls = await index(base);
  const items = await pool(urls.slice(skip, skip + top), 3, async (u) => parseDetail(await fetchText(u), u));
  return { total: urls.length, items: items.filter((x) => x && x.title) };
}

function mapListing(it, ctx) {
  const priceTxt = it.facts['precio'] || '';
  const pm = parseMoney(priceTxt.replace(/\.\d{2}(?=\D|$)/, ''), 'USD');
  const rent = /alquiler|renta/i.test(priceTxt);
  const parts = String(it.location || '').split(',').map((s) => s.trim()).filter(Boolean);
  const city = parts.length ? parts[parts.length - 1] : null;
  const nb = parts.length > 1 ? parts.slice(0, -1).join(', ') : null;
  const slug = it.url.split('/').pop();
  return siteRow({
    id: slug, url: it.url, title: it.title,
    description: it.description,
    price: pm.price, currency: pm.currency || 'USD', listingType: rent ? 'rent' : 'sale',
    propertyType: it.type || null,
    bedrooms: it.beds, bathrooms: it.baths, parking: it.parking,
    coveredArea: num(it.facts['área de construcción'] || it.facts['area de construccion']) ?? it.area,
    landArea: num(it.facts['área de terreno'] || it.facts['area de terreno']),
    city, neighborhood: nb,
    images: it.images,
    extra: { estado: it.facts['estado'] || null },
  }, ctx);
}

export default { fetchPage, mapListing };
