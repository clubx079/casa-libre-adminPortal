// py1_mitierra — Mi Tierra Negocios Inmobiliarios (mitierra.com.py, Caaguazú), lot developer. Its
// urbanizaciones live on lotes.mitierra.com.py, a JS app whose detail pages are server-rendered with
// meta + JSON-LD (@type Place: name, address locality/region, geo, image, "Cuota mensual desde").
// Index: the site's own sitemap (/urbanizacion/<id>-<slug>, sitemap order). /api/ is NOT used
// (robots.txt disallows it). Urbanizaciones whose description says "totalmente vendida" are dropped
// from the window. No total price on the site (only the monthly cuota) → price left empty.
// The page has no phone: contact = the agency WhatsApp from config (the site's own footer number).
import { siteRow, fetchText, decodeEntities, countryOf, num } from './kit.js';
import { cached, windowed, jsonLd, meta, oneLine } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://lotes.mitierra.com.py/').replace(/\/?$/, '/');
const tc = (s) => String(s || '').toLowerCase().replace(/(^|[\s.(/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).trim();

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_mitierra:' + base, async () => {
    const xml = await fetchText(`${base}sitemap.xml`);
    const urls = [...new Set([...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]).filter((u) => /\/urbanizacion\/\d+-/.test(u)))];
    return urls.map((url) => ({ url, id: url.match(/\/urbanizacion\/(\d+)-/)[1] }));
  });
}

function parse(html, it, config) {
  const P = jsonLd(html).find((n) => n && n['@type'] === 'Place') || {};
  const desc = decodeEntities(P.description || meta(html, 'og:description') || '');
  if (/totalmente vendid|agotad|sin lotes disponibles/i.test(desc)) return null;
  const ps = P.makesOffer?.priceSpecification || null;
  const lots = num((desc.match(/(\d+)\s+lotes?\s+disponibles?/i) || [])[1]);
  const img = P.image || meta(html, 'og:image');
  const name = oneLine(decodeEntities(P.name || meta(html, 'og:title') || '')).replace(/\s*\|.*$/, '');
  const cuota = ps?.price ? `Cuotas desde ${ps.priceCurrency === 'USD' ? 'US$' : 'Gs.'} ${Number(ps.price).toLocaleString('es-PY')} por mes.` : '';
  const isBc = /barrio cerrado|condominio/i.test(name);
  return {
    id: it.id, url: it.url, title: `${name} – lotes${lots ? ` (${lots} disponibles)` : ''}`,
    description: [desc, cuota && !desc.includes('Cuotas') ? cuota : null].filter(Boolean).join('\n'),
    price: null, currency: null, listingType: 'sale',
    propertyType: isBc ? 'loteamiento' : 'loteamiento',
    city: tc(P.address?.addressLocality) || config.default_city || null,
    province: tc(P.address?.addressRegion) || null,
    lat: P.geo?.latitude ?? null, lng: P.geo?.longitude ?? null,
    images: img && !/generico\./i.test(img) ? [img] : [],
    extra: { lots_available: lots, cuota_desde: ps ? { amount: ps.price, currency: ps.priceCurrency } : null },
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
