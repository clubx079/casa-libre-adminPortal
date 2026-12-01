// py1_realtyplus — RealtyPlus Paraguay (realtyplus.com.py, franchise network; agency = franchise
// "Tierra & Ladrillos"). Small PHP site, two server-rendered indexes, page order:
//   1. /propiedades ("Vidriera", network listings) → /propiedad-red/<id>: h1, city line, "Venta|Alquiler:
//      USD n", "n m² const.", "n m² terreno", Descripción, "Ofrecida por <franchise>", 📞 phone, photos.
//   2. /desarrollos → /desarrollo/<slug>: one listing per development, price = lowest typology price
//      ("desde"), typology table kept in the description, /assets/uploads/desarrollos/* photos.
import { siteRow, fetchText, stripHtml, parseMoney, normalizePhone, countryOf, num } from './kit.js';
import { cached, windowed, abs, oneLine, findCity, typeOf } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://www.realtyplus.com.py/').replace(/\/?$/, '/');

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_realtyplus:' + base, async () => {
    const out = [];
    for (const [path, re, kind] of [['propiedades', /href="([^"]*\/propiedad-red\/(\d+))"/g, 'prop'], ['desarrollos', /href="([^"]*\/desarrollo\/([a-z0-9-]+))"/g, 'dev']]) {
      let html = '';
      try { html = await fetchText(base + path); } catch { continue; }
      for (const m of html.matchAll(re)) {
        const url = abs(m[1], base);
        if (!out.some((x) => x.url === url)) out.push({ id: kind === 'prop' ? `p${m[2]}` : `d-${m[2]}`, url, kind });
      }
    }
    return out;
  });
}

const lines = (html) => (stripHtml(html.replace(/<(script|style|nav)[\s\S]*?<\/\1>/gi, ' ')) || '').split('\n').map((s) => s.trim()).filter(Boolean);
const imgsOf = (html, base, re) => [...new Set([...html.matchAll(/(?:src|href|data-src)="([^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => abs(m[1], base)).filter((u) => re.test(u) && !/logo|icon|franchises/i.test(u)))];

function parse(html, it, config) {
  const C = countryOf(config);
  const base = baseOf(config);
  const title = oneLine(stripHtml((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || ''));
  if (!title) return null;
  const L = lines(html);
  const k = L.lastIndexOf(title);
  const after = L.slice(k >= 0 ? k : 0);
  const text = after.join('\n');
  if (it.kind === 'prop') {
    const opm = text.match(/(Venta|Alquiler):\s*\n?\s*((?:USD|US\$|Gs\.?)\s*[\d.,]+)/i);
    const money = opm ? parseMoney(opm[2], C.currency) : { price: null, currency: null };
    const desc = (text.match(/Descripci[oó]n\s*\n([\s\S]*?)\n\s*Ofrecida por/i) || [])[1] || '';
    return {
      id: it.id, url: it.url, title, description: desc.trim(),
      price: money.price, currency: money.currency,
      listingType: opm && /alquiler/i.test(opm[1]) ? 'rent' : 'sale',
      propertyType: typeOf(title, desc) || null,
      bedrooms: num((text.match(/(\d+)\s*\n?\s*dorm/i) || [])[1]), bathrooms: num((text.match(/(\d+)\s*\n?\s*baño/i) || [])[1]),
      coveredArea: num((text.match(/([\d.,]+)\s*\n?\s*m²\s*const/i) || [])[1]), landArea: num((text.match(/([\d.,]+)\s*\n?\s*m²\s*terreno/i) || [])[1]),
      city: findCity(after[1] || '', title) || after[1] || config.default_city || null,
      phone: normalizePhone((text.match(/\+595[\d\s]{8,13}/) || [])[0], C.prefix),
      contactName: oneLine((text.match(/Ofrecida por\s+(.+)/) || [])[1] || '') || null,
      images: imgsOf(html, base, /\/uploads\/propiedades\//i),
      extra: { network_listing: true },
    };
  }
  // development
  const tab = (text.match(/Tipolog[ií]as y unidades\s*\n([\s\S]*?)\n\s*(?:💳|Formas de pago|Ubicaci[oó]n)/) || [])[1] || '';
  const prices = [...tab.matchAll(/(USD|US\$|Gs\.?)\s*([\d.,]+)/g)].map((m) => parseMoney(m[0], C.currency)).filter((p) => p.price).sort((a, b) => a.price - b.price);
  const about = (text.match(/Sobre el desarrollo\s*\n([\s\S]*?)\n\s*Tipolog/i) || [])[1] || '';
  const addr = after[after.findIndex((x) => /^En (venta|alquiler)$/i.test(x)) + 2] || '';
  return {
    id: it.id, url: it.url, title,
    description: [about.trim(), tab ? `Tipologías: ${tab.replace(/\s*\n\s*/g, ' | ')}` : '', prices[0] ? 'Precio: desde el valor más bajo de las tipologías.' : ''].filter(Boolean).join('\n'),
    price: prices[0]?.price || null, currency: prices[0]?.currency || null,
    listingType: /En alquiler/i.test(text) ? 'rent' : 'sale',
    propertyType: typeOf(tab, about, title) || 'departamento',
    bedrooms: null,   // several typologies (monoambiente … 2 dorm), listed in the description
    city: findCity(addr, title, about) || config.default_city || null,
    address: addr || null,
    images: imgsOf(html, base, /\/uploads\/desarrollos\//i),
    extra: { development: true, developer: oneLine((text.match(/Desarrolla:\s*\n?\s*(.+)/) || [])[1] || '') || null },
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
