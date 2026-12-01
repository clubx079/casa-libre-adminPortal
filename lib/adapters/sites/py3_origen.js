// py3 batch (2026-12-01): Origen Desarrollos (origendesarrollos.com) — React SPA (Vite). The HTML is an empty
// shell; all content lives in the site's own JS bundle (/assets/index-*.js): Spanish i18n texts + the data
// panel of its one project, "Vivaz Loma" (route /vivaz): units, total area, "precio desde (contado)", image
// assets and a Google Maps embed whose !2d/!3d coordinates are the site's own pin. One row = the project.
import { siteRow, fetchText } from './kit.js';
import { num } from './py3_generic.js';

const BT = String.fromCharCode(96);   // backtick: the bundle's template literals
const cache = new Map();

async function load(config) {
  const O = (config.base_url || 'https://origendesarrollos.com').replace(/\/$/, '');
  const hit = cache.get(O);
  if (hit && Date.now() - hit.t < 600000) return hit.list;
  const home = await fetchText(`${O}/`);
  const js = (home.match(/src=["'](\/assets\/index-[^"']+\.js)["']/) || [])[1];
  if (!js) { cache.set(O, { t: Date.now(), list: [] }); return []; }
  const b = await fetchText(O + js, { timeoutMs: 60000 });
  const es = b.slice(Math.max(0, b.indexOf('vivaz:{hero:')), b.indexOf('},en:{translation') > 0 ? b.indexOf('},en:{translation') : undefined);
  const lit = (src, re) => { const m = src.match(re); return m ? m[1] : ''; };
  const q = `([^${BT}]*)`;
  const val = (k) => lit(b, new RegExp(`vivaz\\.panel\\.project\\.data\\.${k}\\.title${BT}\\),value:${BT}${q}${BT}`));
  if (!b.includes('vivaz')) { cache.set(O, { t: Date.now(), list: [] }); return []; }
  const coords = b.match(/!2d(-5\d\.\d+)!3d(-2\d\.\d+)/);
  const images = [...new Set([...b.matchAll(new RegExp(`${BT}(\\/assets\\/[^${BT}]+\\.(?:png|jpe?g|webp))${BT}`, 'g'))].map((m) => O + m[1]))].filter((u) => !/logo|qr-code|icon/i.test(u));
  const desc = [
    lit(es, new RegExp(`hero:\\{p:${BT}${q}${BT}`)),
    lit(es, new RegExp(`sub:${BT}Proyecto${BT},first_p:${BT}${q}${BT}`)),
    lit(es, new RegExp(`first_p:${BT}Vivaz[^${BT}]*${BT},second_p:${BT}${q}${BT}`)),
  ].filter(Boolean).join('\n');
  const wa = (b.match(/wa\.me\/(\d{8,15})/) || [])[1] || null;
  const list = [{ O, priceText: val('price'), units: val('units'), area: val('superf'), coords, images, desc, wa }];
  cache.set(O, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const pm = String(it.priceText || '').match(/(USD|U\$S|Gs\.?)\s*([\d.,]+)/i);
  return siteRow({
    id: 'vivaz',
    url: `${it.O}/vivaz`,
    title: 'Vivaz Loma – monoambientes, 1 dormitorio y dúplex de 2 dormitorios',
    description: [it.desc, it.units ? `Unidades: ${it.units}` : null, it.priceText ? `Precio desde (contado): ${it.priceText}` : null].filter(Boolean).join('\n'),
    price: pm ? num(pm[2]) : null, currency: pm ? (/gs/i.test(pm[1]) ? 'PYG' : 'USD') : null,
    listingType: 'sale', propertyType: 'departamento',
    city: 'Asunción',
    lat: it.coords ? it.coords[2] : null, lng: it.coords ? it.coords[1] : null,
    phone: it.wa,
    images: it.images,
    extra: { units: it.units || null, area_total: it.area || null },
  }, ctx);
}

export default { fetchPage, mapListing };
