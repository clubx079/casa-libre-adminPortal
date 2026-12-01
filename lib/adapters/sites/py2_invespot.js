// Invespot REMS lot maps (core.invespot.app) — gated-lot developments whose own availability map loads a public,
// keyless JSON feed: GET https://core.invespot.app/api/v1/systems/rems/plano/public/<project>.
// One listing per lot whose status starts with "disponible" (Disponible / al contado / a 5 / a 10 años).
// The feed has no price and no per-lot photos; the development's own gallery (config.gallery_url, images matching
// config.img_pattern) is attached to every lot. Lot polygons are SVG plan coordinates (not geographic) → no pin.
// config: { feed_url, site_url, project_name, gallery_url, img_pattern, default_city, contact_phone, contact_name }
import { siteRow, fetchText, fetchJson, decodeEntities } from './kit.js';

const galleryCache = new Map();
async function gallery(config) {
  if (!config.gallery_url) return [];
  if (galleryCache.has(config.gallery_url)) return galleryCache.get(config.gallery_url);
  let imgs = [];
  try {
    const html = await fetchText(config.gallery_url);
    const re = new RegExp(config.img_pattern || '\.(?:jpe?g|webp)(?:\?|$)', 'i');
    const og = (html.match(/property="og:image"\s+content="([^"]+)"/i) || html.match(/content="([^"]+)"\s+property="og:image"/i) || [])[1];
    const found = [...html.matchAll(/<img[^>]+src="([^"]+)"/gi)].map((m) => new URL(decodeEntities(m[1]), config.gallery_url).href).filter((u) => re.test(u));
    imgs = [...new Set([...(og ? [og] : []), ...found])];
  } catch { imgs = []; }
  galleryCache.set(config.gallery_url, imgs);
  return imgs;
}

export default {
  async fetchPage(config, filters, skip = 0, top = 50) {
    const j = await fetchJson(config.feed_url);
    const lots = (j.lots || []).filter((l) => /^disponible/.test(l.status || '')).sort((a, b) => Number(a.id) - Number(b.id));
    const images = await gallery(config);
    const items = lots.slice(skip, skip + top).map((l) => ({ ...l, feed_updated_at: j.updated_at, images }));
    return { total: lots.length, items };
  },
  mapListing(l, { source, config, pygPerUsd }) {
    const proj = config.project_name || config.contact_name || 'Lotes';
    const name = l.name || `Lote ${l.number} ${l.block}`;
    return siteRow({
      id: String(l.id),
      url: `${(config.site_url || config.base_url).replace(/\/$/, '')}/map#lote-${l.id}`,
      title: `${proj} - ${name}${l.area_m2 ? ` (${Math.round(l.area_m2)} m²)` : ''}`,
      description: [`${name} en ${proj}${config.default_city ? `, ${config.default_city}` : ''}.`,
        l.area_m2 ? `Superficie: ${l.area_m2} m².` : '', l.phase_name ? `${l.phase_name}, manzana ${l.block}.` : '',
        `Estado: ${l.status_label || l.status}.`, 'Precio: consultar.'].filter(Boolean).join(' '),
      price: null, currency: null,
      listingType: 'sale',
      propertyType: 'terreno',
      landArea: l.area_m2,
      city: config.default_city || null,
      neighborhood: config.neighborhood || proj,
      images: l.images || [],
      extra: { lot_id: l.id, block: l.block, number: l.number, phase: l.phase_name, status: l.status, feed_updated_at: l.feed_updated_at },
    }, { source, config, pygPerUsd });
  },
};
