// py1_jgl — Consorcio JGL Casatua (consorciojglcasatua.com; the "Desarrollos Inmobiliarios" of JGL
// Holding / jgl.com.py). Rails site, server-rendered; each listing is a development project.
// Index: GET /proyectos → project cards <a data-projects-filter-target="card" data-category href="/slug">
// with "<status> <category> <NAME>" text, in page order. Cards marked "Sold Out" are left out
// (config.include_sold_out to keep them). Detail: GET /<slug> → hero + gallery photos (the site's own
// /rails/active_storage/blobs/redirect/... URLs whose alt is the project name), text (pitch,
// address, tipologías), the site's own map marker (data-map-markers-value) when present, WhatsApp.
import { siteRow, fetchText, stripHtml, decodeEntities, whatsappFrom, countryOf } from './kit.js';
import { cached, windowed, oneLine, findCity, textNums } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://consorciojglcasatua.com/').replace(/\/?$/, '/');
const CAT = { 1: 'Residenciales', 2: 'Corporativos', 3: 'Hotelería' };

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_jgl:' + base, async () => {
    const html = await fetchText(`${base}proyectos`);
    const out = [];
    for (const m of html.matchAll(/<a\b[^>]*data-projects-filter-target="card"[^>]*>([\s\S]*?)<\/a>/g)) {
      const tag = m[0].slice(0, m[0].indexOf('>') + 1);
      const slug = tag.match(/href="\/([a-z0-9-]+)"/)?.[1];
      if (!slug || out.some((x) => x.id === slug)) continue;
      const card = oneLine(stripHtml(m[1]));
      if (/sold\s*out|vendido/i.test(card) && !config.include_sold_out) continue;
      out.push({ id: slug, url: `${base}${slug}`, card, category: CAT[tag.match(/data-category="(\d+)"/)?.[1]] || null });
    }
    return out;
  });
}

function parse(html, it, config) {
  const C = countryOf(config);
  const title = oneLine(decodeEntities((html.match(/<title>([^<]*)/) || [])[1] || '')).replace(/^Consorcio Casatua\s*-\s*/i, '') || it.id;
  const imgs = [];
  for (const m of html.matchAll(/<img\b[^>]*>/g)) {
    const t = m[0];
    const src = t.match(/src="([^"]+)"/)?.[1];
    if (!src || !/active_storage/.test(src) || /md:hidden|opacity-20|object-contain/.test(t)) continue;
    const alt = decodeEntities(t.match(/alt="([^"]*)"/)?.[1] || '');
    if (alt.toLowerCase() === title.toLowerCase() || /fetchpriority="high"/.test(t)) {
      const u = decodeEntities(src);
      if (!imgs.includes(u)) imgs.push(u);
    }
  }
  let mk = null;
  const mm = html.match(/data-map-markers-value="([^"]*)"/);
  if (mm) { try { const arr = JSON.parse(decodeEntities(mm[1])); mk = arr.find((x) => x.current) || arr.find((x) => String(x.title).toLowerCase() === title.toLowerCase()) || null; } catch { /* none */ } }
  const t = oneLine(stripHtml(html.replace(/<select[\s\S]*?<\/select>/gi, ' ')) || '');
  const a = t.indexOf('HABLAR CON UN ASESOR', t.indexOf('Abrir men'));
  const b = t.indexOf('Contacto Consult');
  const body = t.slice(a > 0 ? a + 20 : 0, b > 0 ? b : undefined).replace(/\S+#\S+[^"]*">/g, ' ').replace(/\s+/g, ' ').trim();
  const status = it.card.replace(new RegExp(`\\s*(Residenciales|Corporativos|Hotelería).*$`, 'i'), '').trim();
  const n = textNums(body);
  const corp = it.category === 'Corporativos';
  return {
    id: it.id, url: it.url, title: `${title}${status ? ` – ${status}` : ''}`,
    description: [status ? `Estado: ${status}` : null, it.category ? `Categoría: ${it.category}` : null, body].filter(Boolean).join('\n').slice(0, 4000),
    price: null, currency: null, listingType: 'sale',
    propertyType: corp ? 'oficina' : 'departamento',
    bedrooms: n.bedrooms, bathrooms: n.bathrooms,
    city: findCity(body) || config.default_city || 'Asunción',
    lat: mk?.lat ?? null, lng: mk?.lng ?? null,
    phone: whatsappFrom(html.replace(/phone=/g, 'wa.me/'), C.prefix),
    images: imgs,
    extra: { project: true, status, category: it.category },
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
