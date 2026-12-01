// Adapter: LS Inmobiliaria (ls-inmobiliaria.com, El Salvador) — WordPress + Elementor, listings are the
// "case" post type (not exposed in WP REST).
// Index: GET /propiedades/ → /case/<slug>/ links, sorted → stable order.
// Detail: /case/<slug>/: kicker h4 ("Casa en venta" / "Terreno en Venta" → type + operation), the h2 headline,
// og:title, the text block up to "Escríbenos en WhatsApp" (address + description + "Precio de venta:
// $200,000.00"), the "N dormitorios / N baños / N parqueos" line, the Elementor gallery (thumbnails -175x175 →
// the full-size upload). The theme repeats a template text (a Zacatecoluca address, "Ubicación …") on every
// page, so only the listing's own first block is used for the location. A per-vara price ("$22.00 la vara
// cuadrada") is not a total price → left empty (Consultar). No coordinates; phone = the agency's (config).
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num } from './kit.js';
import { svPlace } from './sv_hyr.js';   // El Salvador place names → city / department

const base = (config) => String(config.base_url || 'https://ls-inmobiliaria.com').replace(/\/+$/, '');

async function index(config) {
  const html = await fetchText(`${base(config)}${config.list_path || '/propiedades/'}`);
  const urls = [...html.matchAll(/href="(https?:\/\/[^"]*\/case\/[a-z0-9-]+\/?)"/gi)].map((m) => m[1].replace(/\/?$/, '/'));
  return [...new Set(urls)].sort();
}

function parseDetail(html, url) {
  const body = html.slice(Math.max(0, html.search(/<body/i))).replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, ' ');
  const text = stripHtml(body.replace(/<img[^>]*>/g, ' ')) || '';
  const flat = text.replace(/\s+/g, ' ');
  const kicker = stripHtml((body.match(/<h4 class="elementor-heading-title[^"]*">([\s\S]*?)<\/h4>/) || [])[1] || '');
  const h2 = stripHtml((body.match(/<h2 class="elementor-heading-title[^"]*">([\s\S]*?)<\/h2>/) || [])[1] || '');
  const og = decodeEntities((html.match(/property="og:title" content="([^"]*)"/) || [])[1] || '').replace(/\s*[-–|]\s*Ls Inmobiliaria\s*$/i, '').trim();
  const start = h2 ? flat.indexOf(h2) : -1;
  const block = start >= 0 ? flat.slice(start + h2.length, flat.indexOf('Escríbenos en WhatsApp', start) > 0 ? flat.indexOf('Escríbenos en WhatsApp', start) : start + 3000) : '';
  const tail = flat.slice(flat.indexOf('Escríbenos en WhatsApp'), flat.indexOf('Publicado por') > 0 ? flat.indexOf('Publicado por') : undefined);
  const main = (html.match(/<img[^>]+src="([^"]+\/wp-content\/uploads\/[^"]+)"[^>]*class="attachment-full/) || [])[1];
  const thumbs = [...body.matchAll(/class="swiper-slide-image" src="([^"]+)"/g)].map((m) => m[1].replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)$)/i, ''));
  const images = [...new Set([main, ...thumbs].filter((u) => u && !/logo|isotipo|icon/i.test(u)))];
  return { url, kicker, h2, og, block, tail, images };
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const urls = await index(config);
  const items = await pool(urls.slice(skip, skip + top), 2, async (u) => parseDetail(await fetchText(u), u));
  return { total: urls.length, items: items.filter((x) => x && (x.h2 || x.og)) };
}

const TYPE_WORD = /casa|terreno|lote|apartamento|penthouse|local|oficina|bodega|finca|quinta|edificio/i;
function mapListing(it, ctx) {
  const slug = it.url.replace(/\/+$/, '').split('/').pop();
  const title = TYPE_WORD.test(it.og) ? it.og : (it.h2 && it.h2.length <= 90 ? it.h2 : it.og || it.h2);
  const pm = it.block.match(/Precio(?: de (?:venta|alquiler))?:?\s*\$\s*([\d.,]+)(\s*(?:la|por|el|cada)\s+(?:vara|manzana|metro|m2|m²))?/i);
  const price = pm && !pm[2] ? num(pm[1].replace(/\.\d{2}$/, '')) : null;
  const rent = /alquiler|renta/i.test(it.kicker);
  const ptype = (it.kicker.replace(/\s+en\s+(venta|alquiler|renta).*$/i, '').trim()) || title;
  const place = svPlace(`${it.block.slice(0, 600)} ${title}`);
  const mz = it.block.match(/([\d.,]+)\s*manzanas?/i), vr = it.block.match(/([\d.,]+)\s*(?:varas? cuadradas?|v²|v2)/i), m2 = it.block.match(/([\d.,]+)\s*(?:m²|m2|metros cuadrados)/i);
  const land = mz ? Math.round(num(mz[1]) * 6987.37) : vr ? Math.round(num(vr[1]) * 0.698737) : m2 ? num(m2[1]) : null;
  const g = (re) => { const m = it.tail.match(re); return m ? Number(m[1]) : null; };
  return siteRow({
    id: slug, url: it.url, title,
    description: /^\s*lorem ipsum/i.test(it.block) ? null : (it.block.trim() || null),
    price, currency: 'USD', listingType: rent ? 'rent' : 'sale', propertyType: ptype,
    bedrooms: g(/(\d{1,2})\s+dormitorios?/i), bathrooms: g(/(\d{1,2})\s+baños?/i), parking: g(/(\d{1,2})\s+parqueos?/i), landArea: /terreno|lote|finca/i.test(ptype + ' ' + title) ? land : null,
    city: place.city, province: place.province, neighborhood: place.neighborhood,
    images: it.images,
    extra: { kicker: it.kicker, price_text: pm ? pm[0] : null },
  }, ctx);
}

export default { fetchPage, mapListing };
