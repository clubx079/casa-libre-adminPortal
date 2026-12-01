// Site adapter: Green Paraná (greenparana.com) — developer (Ciudad del Este). Vite/React single page: the project
// portfolio is a constant array inside the site's own JS bundle (/assets/main-*.js), rendered as project cards
// (image /assets/<image>, status, caption "<tipo> — <ciudad>", note, project website).
// Index: GET / → <script src="/assets/main-*.js"> → the portfolio objects, in the bundle's (stable) order.
// "partner" cards (Proyecto aliado = a third party's project) are left out. No prices on the site → "Consultar".
//   config = { cc:'py', base_url, platform:'vite-react-spa', contact_phone, contact_name, default_city }
import { siteRow, fetchText } from './kit.js';

let cache = null;

async function load(config) {
  if (cache && Date.now() - cache.t < 30 * 60 * 1000) return cache.items;
  const b = String(config.base_url || 'https://www.greenparana.com').replace(/\/+$/, '');
  const home = await fetchText(`${b}/`);
  const bundle = (home.match(/src="(\/assets\/main-[^"]+\.js)"/) || [])[1];
  if (!bundle) throw new Error('green parana: bundle not found');
  const js = await fetchText(`${b}${bundle}`);
  const statusMap = {};
  const sm = js.match(/statuses:\{([^}]+)\}/);
  if (sm) for (const m of sm[1].matchAll(/(\w+):"([^"]+)"/g)) statusMap[m[1]] = m[2];
  const start = js.search(/=\[\{key:"[a-z0-9-]+",(?:website:"[^"]*",)?name:"[^"]+",image:"/);
  const items = [];
  if (start >= 0) {
    for (const seg0 of js.slice(start).split(/\{key:"/).slice(1)) {
      const seg = seg0.slice(0, 3000);
      const m = seg.match(/^([^"]+)",(?:website:"([^"]*)",)?name:"([^"]+)",image:"([^"]+)",status:"([^"]+)"/);
      if (!m) break;
      const es = (f) => (seg.match(new RegExp(`${f}:\\{es:"([^"]*)"`)) || [])[1] || '';
      const [, key, website, name, image, status] = m;
      if (status === 'partner') continue;
      items.push({
        key, website: website || null, name, image: `${b}/assets/${image}`, status, statusLabel: statusMap[status] || status,
        type: (seg.match(/type:"([^"]+)"/) || [])[1] || '', typeLabel: statusMap[(seg.match(/type:"([^"]+)"/) || [])[1]] || '', caption: es('caption'), meta: es('meta'), note: es('note'), base: b,
      });
    }
  }
  cache = { t: Date.now(), items };
  return items;
}

async function fetchPage(config, filters, skip, top) {
  const all = await load(config);
  return { total: all.length, items: all.slice(skip, skip + top) };
}

function mapListing(p, ctx) {
  const [kind, city] = p.caption.split(/\s+—\s+/);
  const t = `${kind || ''} ${p.type} ${p.typeLabel || ''} ${p.meta}`.toLowerCase();
  const propertyType = /oficina|corporativ/.test(t) ? 'oficina' : /barrio cerrado|condominio/.test(t) ? 'condominio' : /lote/.test(t) ? 'terreno' : 'departamento';
  return siteRow({
    id: p.key,
    url: p.website || `${p.base}/#${p.key}`,
    title: `${p.name}${city ? ` – ${city}` : ''}`,
    description: [p.caption, p.meta, p.note, p.statusLabel].filter(Boolean).join(' · '),
    price: null,
    currency: null,
    listingType: 'sale',
    propertyType,
    city: city || null,
    images: [p.image],
    extra: { status: p.status, status_label: p.statusLabel, website: p.website },
  }, ctx);
}

export default { fetchPage, mapListing };
