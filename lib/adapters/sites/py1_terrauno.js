// py1_terrauno — TerraUno Inmobiliaria (terrauno.com.py). Custom PHP shop-style site. The sitemap is full
// of SEO alias URLs and removed products, so the index is what the site's own listing pages link to
// (config.index_paths) → '<categoria>/<slug>-<id_producto>', deduped by id, sorted by id desc.
// Detail: h1, "Gs. n" price right after it, "Descripción" tab text, photos /multimedias/*_id_producto-<id>.*,
// agent box (+595 phone, WhatsApp button).
import { siteRow, fetchText, stripHtml, parseMoney, whatsappFrom, normalizePhone, countryOf } from './kit.js';
import { cached, windowed, abs, oneLine, findCity, typeOf, textNums } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://www.terrauno.com.py/').replace(/\/?$/, '/');
const PATHS = ['casas-en-Paraguay', 'terrenos-en-Paraguay', 'duplex-en-Paraguay', 'casa-con-terreno-en-Paraguay', 'proyectos-de-construccion-en-Paraguay', 'propiedades/venta', 'propiedades/alquiler'];

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_terrauno:' + base, async () => {
    const found = new Map();
    for (const p of config.index_paths || PATHS) {
      let html = '';
      try { html = await fetchText(base + p); } catch { continue; }
      for (const m of html.matchAll(/href=['"]\/?((?:casas|terrenos|duplex|casa-con-terreno|proyectos-de-construccion|[a-z-]+)\/[a-z0-9-]+-(\d+))['"]/gi)) {
        if (!found.has(m[2])) found.set(m[2], abs(m[1], base));
      }
    }
    return [...found].sort((a, b) => Number(b[0]) - Number(a[0])).map(([id, url]) => ({ id, url }));
  });
}

function parse(html, it, config) {
  const C = countryOf(config);
  const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => oneLine(stripHtml(m[1])));
  const t = stripHtml(html) || '';
  const title = h1s.find((x) => x && !/en Paraguay$/i.test(x)) || (h1s[0] || '').replace(/\s+en Paraguay$/i, '');
  if (!title) return null;
  const at = t.lastIndexOf(title, t.indexOf('Estoy interesado') > 0 ? t.indexOf('Estoy interesado') : undefined);
  const after = at >= 0 ? t.slice(at) : t;
  const pm = after.slice(0, 600).match(/(Gs\.?|US\$|USD|U\$S)\s*[\d.,]+/i);
  const money = pm ? parseMoney(pm[0], C.currency) : { price: null, currency: null };
  const dm = after.match(/Descripci[oó]n\s*\n([\s\S]*?)\n\s*Agregar un comentario/i);
  const desc = (dm ? dm[1] : '').replace(/^[\s\S]*\bDescripci[oó]n\s*\n/i, '').replace(/\*\*/g, '').trim();
  const imgs = [...new Set([...html.matchAll(new RegExp(`['"(]([^'"( ]*multimedias/[^'" )]+_id_producto-${it.id}\\.(?:jpe?g|png|webp))`, 'gi'))].map((m) => abs(m[1], baseOf(config))))];
  const cat = (it.url.replace(baseOf(config), '').split('/')[0] || '').replace(/-/g, ' ');
  const n = textNums(desc);
  const op = /\b(en alquiler|se alquila|para alquilar)\b/i.test(`${title} ${desc.slice(0, 300)}`) ? 'rent' : 'sale';
  return {
    id: it.id, url: it.url, title: title.toLowerCase().split(' ').map((w, i) => (i === 0 || (w.length > 2 && !/^(del|las|los|con)$/.test(w)) ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' '),
    description: desc || null,
    price: money.price, currency: money.currency, listingType: op,
    propertyType: typeOf(cat, title) || null,
    bedrooms: n.bedrooms, bathrooms: n.bathrooms, parking: n.parking, coveredArea: n.covered, landArea: n.land,
    city: findCity(title, desc.slice(0, 600)) || config.default_city || null,
    phone: whatsappFrom(html, C.prefix) || normalizePhone((after.match(/\+595[\d\s]{8,13}/) || [])[0], C.prefix),
    images: imgs,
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
