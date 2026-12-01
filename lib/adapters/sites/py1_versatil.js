// py1_versatil — Grupo Versátil (inmobiliariaversatil.com, Hernandarias / Alto Paraná). React SPA that loads
// every listing from its own public JSON: GET /api.php?action=properties → { items: [...] } (code, title,
// operation venta|alquiler, type, city, neighborhood, description, currency, price, area, bedrooms,
// bathrooms, parking, photos[], media[], status). The agency WhatsApp comes from GET /api.php?action=config.
// Detail URL in the SPA = /?imovel=<code>. Only status "published"; order = feed order (stable by code).
import { siteRow, fetchJson, countryOf, num } from './kit.js';
import { cached, typeOf, abs } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://inmobiliariaversatil.com/').replace(/\/?$/, '/');

async function feed(config) {
  const base = baseOf(config);
  return cached('py1_versatil:' + base, async () => {
    const j = await fetchJson(`${base}api.php?action=properties`);
    let wa = null;
    try { wa = (await fetchJson(`${base}api.php?action=config`))?.whatsapp || null; } catch { /* config phone */ }
    const items = (j?.items || []).filter((x) => x && (x.code || x.id) && (!x.status || /publish/i.test(x.status)));
    return items.map((x) => ({ ...x, _wa: wa, _base: base }));
  });
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await feed(config);
    return { total: list.length, items: list.slice(skip, skip + top) };
  },
  mapListing(x, ctx) {
    const config = ctx.config || {};
    const C = countryOf(config);
    const base = x._base || baseOf(config);
    const code = String(x.code || x.id);
    const rent = /alquil/i.test(x.operation || '');
    const price = num(x.price);
    const type = typeOf(x.type || '', x.title || '', String(x.description || '').slice(0, 400)) || 'terreno';
    const isLand = type === 'terreno' || type === 'campo' || type === 'loteamiento';
    const imgs = [...new Set([...(x.photos || []), ...(x.media || [])].filter((p) => typeof p === 'string' && !/\.(mp4|mov|webm)(\?|$)/i.test(p)).map((p) => abs(p, base)))];
    return siteRow({
      id: code, url: `${base}?imovel=${encodeURIComponent(code)}`,
      title: String(x.title || '').replace(/\s+/g, ' ').trim(),
      description: x.description || null,
      price: price > 0 ? price : null, currency: price > 0 ? (x.currency || C.currency) : null,
      listingType: rent ? 'rent' : 'sale',
      propertyType: type,
      bedrooms: num(x.bedrooms), bathrooms: num(x.bathrooms), parking: num(x.parking),
      coveredArea: isLand ? null : num(x.area), landArea: isLand ? num(x.area) : null,
      city: x.city || config.default_city || null, neighborhood: x.neighborhood || null,
      phone: x._wa || null,
      contactName: x.broker || null,
      images: imgs,
      extra: { code, featured: !!x.featured, listed_at: x.listedAt || x.createdAt || null },
    }, ctx);
  },
};
