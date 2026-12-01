// Site adapter: Crecer Inmobiliaria (crecer.com.py) — lot developer on WinterCMS. One listing per "loteamiento".
// Index: the site's own search AJAX (POST /loteamientos, X-WINTER-REQUEST-HANDLER: onSearch, term='') returns
// every loteamiento link, in the site's order. Detail: GET /loteamientos/<slug> (title, city, department,
// photo carousel, description, "Cuotas de" = monthly installment, kept in the description; the lot price is
// not shown → "Consultar"). Map pin only from the site's own Google Maps embed (!3d lat !2d lng).
//   config = { cc:'py', base_url, platform:'wintercms', contact_phone, contact_name }
import { siteRow, fetchText, pool, decodeEntities, stripHtml, whatsappFrom, countryOf } from './kit.js';

let cache = null;
const base = (config) => String(config.base_url || 'https://www.crecer.com.py').replace(/\/+$/, '');

async function index(config) {
  if (cache && Date.now() - cache.t < 30 * 60 * 1000) return cache.items;
  const b = base(config);
  const raw = await fetchText(`${b}/loteamientos`, {
    method: 'POST',
    body: 'term=',
    headers: { 'X-WINTER-REQUEST-HANDLER': 'onSearch', 'X-WINTER-REQUEST-PARTIALS': 'buscador', 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Accept: 'application/json' },
  });
  const html = JSON.parse(raw).buscador || '';
  const seen = new Set();
  const items = [];
  for (const m of html.matchAll(/href="([^"]+\/loteamientos\/([^"/?#]+))"[^>]*>([^<]+)</g)) {
    if (seen.has(m[2])) continue;
    seen.add(m[2]);
    items.push({ url: m[1].startsWith('http') ? m[1] : b + m[1], slug: m[2], label: decodeEntities(m[3]).trim() });
  }
  cache = { t: Date.now(), items };
  return items;
}

function parse(h, it, config) {
  const C = countryOf(config);
  const p = (cls) => { const m = h.match(new RegExp(`<p class="${cls}">([\\s\\S]*?)</p>`)); return m ? stripHtml(m[1]) : null; };
  const title = p('lt-2') || it.label.split('|')[0].trim();
  const city = (p('lt-3') || it.label.split('|')[1] || '').replace(/^Ciudad de\s+/i, '').trim() || null;
  const dept = p('lt-4');
  const car = h.match(/id="detalle-carousel"[\s\S]*?<\/div>\s*<\/div>/);
  const images = car ? [...new Set([...car[0].matchAll(/(?:src|href)="([^"]+\.(?:jpe?g|png|webp)[^"]*)"/gi)].map((m) => m[1]).filter((u) => !/empty\.png|logo|icono/i.test(u)))] : [];
  const descHtml = (h.match(/<div class="descripcion">([\s\S]*?)<div class="caracteristicas/) || [])[1] || '';
  const cuota = stripHtml((descHtml.match(/Cuotas de[\s\S]*?<h3>([\s\S]*?)<\/h3>/i) || [])[1] || '');
  const description = [stripHtml(descHtml.replace(/<div>\s*Cuotas de[\s\S]*$/i, '')), cuota ? `Cuotas de ${cuota}` : null].filter(Boolean).join('\n');
  const iframe = (h.match(/<iframe[^>]+src="([^"]*google\.com\/maps\/embed[^"]*)"/) || [])[1] || '';
  return {
    id: it.slug,
    url: it.url,
    title: /lote/i.test(title) ? title : `Loteamiento ${title}`,
    description: description || null,
    price: null,
    currency: null,
    listingType: 'sale',
    propertyType: 'loteamiento',
    city,
    province: dept ? dept.replace(/^Departamento de\s+/i, '') : null,
    lat: (iframe.match(/!3d(-?\d+\.\d+)/) || [])[1] || null,
    lng: (iframe.match(/!2d(-?\d+\.\d+)/) || [])[1] || null,
    phone: whatsappFrom(h, C.prefix),
    images: images.map((u) => (u.startsWith('http') ? u : base(config) + (u.startsWith('/') ? '' : '/') + u)),
    extra: { cuota_text: cuota || null, department: dept || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const all = await index(config);
  const items = await pool(all.slice(skip, skip + top), 3, async (it) => parse(await fetchText(it.url), it, config));
  return { total: all.length, items: items.filter(Boolean) };
}

const mapListing = (item, ctx) => siteRow(item, ctx);

export default { fetchPage, mapListing };
