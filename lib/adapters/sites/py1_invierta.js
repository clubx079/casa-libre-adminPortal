// py1_invierta — Invierta Inmobiliaria (inviertainmobiliaria.com.py), builder + lot seller in Itapúa.
// Laravel site. Index: GET /portafolio?page=N until a page adds no /portafolio/propiedad/<id> link
// (+ config.extra_ids, e.g. 1 = Las Colinas Dúplex, linked from its own /las-colinas page), id desc.
// Detail: /portafolio/propiedad/<id> → h1, <dl> Categoría / Ubicación / Departamento, description,
// photos /storage/propiedades/* (before "Propiedades relacionadas"), WhatsApp. The portfolio also holds
// construction-progress and finished-works posts that are not for sale: categories listed in
// config.exclude_categories (default "Obras en Construcción", "Obras Terminadas") are dropped in the index.
import { siteRow, fetchText, stripHtml, whatsappFrom, countryOf, deburr } from './kit.js';
import { cached, windowed, oneLine, findCity, typeOf, textNums } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://inviertainmobiliaria.com.py/').replace(/\/?$/, '/');
const dlOf = (h) => Object.fromEntries([...h.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => [deburr(stripHtml(m[1])), oneLine(stripHtml(m[2]))]));

async function indexList(config) {
  const base = baseOf(config);
  const ex = (config.exclude_categories || ['Obras en Construcción', 'Obras Terminadas']).map(deburr);
  return cached('py1_invierta:' + base, async () => {
    const ids = [];
    for (let p = 1; p < 50; p++) {
      const found = [...(await fetchText(`${base}portafolio?page=${p}`)).matchAll(/\/portafolio\/propiedad\/(\d+)/g)].map((m) => m[1]).filter((x) => !ids.includes(x));
      if (!found.length) break;
      ids.push(...new Set(found));
    }
    for (const x of config.extra_ids || ['1']) if (!ids.includes(String(x))) ids.push(String(x));
    ids.sort((a, b) => Number(b) - Number(a));
    // category filter needs the page; pages are small and the catalogue tiny, so read them once here
    const out = [];
    for (const id of ids) {
      const url = `${base}portafolio/propiedad/${id}`;
      let html;
      try { html = await fetchText(url); } catch { continue; }
      const cat = dlOf(html)['categoria'] || '';
      if (ex.includes(deburr(cat))) continue;
      out.push({ id, url, html });
    }
    return out;
  });
}

function parse(it, config) {
  const C = countryOf(config);
  const h = it.html;
  const dl = dlOf(h);
  const title = oneLine(stripHtml((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || ''));
  const i0 = h.indexOf('<h1');
  const i1 = h.indexOf('Solicitar asesor');
  const body = h.slice(i0, i1 > i0 ? i1 : undefined).replace(/<h1[\s\S]*?<\/h1>/, '').replace(/<dl[\s\S]*?<\/dl>/, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
  const desc = (stripHtml(body) || '').replace(/\*\*/g, '');
  const cut = h.indexOf('Propiedades relacionadas');
  const imgs = [...new Set([...(cut > 0 ? h.slice(0, cut) : h).matchAll(/(https?:\/\/[^"'\s]+\/storage\/propiedades\/[^"'\s)]+)/g)].map((m) => m[1]))];
  const cat = dl['categoria'] || '';
  const loc = dl['ubicacion'] || '';
  const n = textNums(desc);
  const type = /terreno/i.test(cat) ? 'loteamiento' : typeOf(title, cat, desc) || 'casa';
  return {
    id: it.id, url: it.url, title, description: desc,
    price: null, currency: null, listingType: 'sale', propertyType: type,
    bedrooms: n.bedrooms, bathrooms: n.bathrooms,
    city: findCity(loc, title) || config.default_city || null,
    province: dl['departamento'] || null,
    address: loc || null,
    phone: whatsappFrom(h, C.prefix),
    images: imgs,
    extra: { category: cat || null },
  };
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await indexList(config);
    return { total: list.length, items: list.slice(skip, skip + top).map((it) => parse(it, config)) };
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
