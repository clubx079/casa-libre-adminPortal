// py1_ffpjc — FF Negocios Inmobiliarios (ffinmobiliariapjc.com, Pedro Juan Caballero). React SPA whose
// own bundle calls its public PHP API (no key): GET /api/v1/public/properties (all properties + media) and
// GET /api/v1/public/brokers (agent name/phone). Live = status "published", not deleted, not a draft
// ("borrador"). Listing URL = /imovel/<slug>. Order = code. Pin = the site's own latitude/longitude, except
// the round default the admin fills in when nobody set one (≤ 4 decimals on both).
import { siteRow, fetchJson, countryOf, num } from './kit.js';
import { cached, typeOf } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://ffinmobiliariapjc.com/').replace(/\/?$/, '/');
const precise = (v) => { const s = String(Number(v)); const d = (s.split('.')[1] || '').length; return d > 4; };

async function feed(config) {
  const base = baseOf(config);
  return cached('py1_ffpjc:' + base, async () => {
    const j = await fetchJson(`${base}api/v1/public/properties`);
    let brokers = new Map();
    try { brokers = new Map(((await fetchJson(`${base}api/v1/public/brokers`))?.users || []).map((u) => [String(u.id), u])); } catch { /* config phone */ }
    return (j?.properties || [])
      .filter((p) => p.status === 'published' && !Number(p.isDeleted) && !/borrador/i.test(`${p.slug} ${p.title_es || ''}`))
      .sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)))
      .map((p) => ({ ...p, _broker: brokers.get(String(p.brokerId)) || null, _base: base }));
  });
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await feed(config);
    return { total: list.length, items: list.slice(skip, skip + top) };
  },
  mapListing(p, ctx) {
    const config = ctx.config || {};
    const C = countryOf(config);
    const base = p._base || baseOf(config);
    const n = (v) => { const x = num(v); return x ? x : null; };
    const type = typeOf(p.type || '', p.title_es || '') || null;
    const pin = precise(p.latitude) || precise(p.longitude);
    return siteRow({
      id: p.code || p.id, url: `${base}imovel/${p.slug}`,
      title: p.title_es || p.title_pt || null,
      description: p.description_es || p.description_pt || null,
      price: n(p.price), currency: n(p.price) ? (p.currency || C.currency) : null,
      listingType: /alquil|aluguel|rent/i.test(p.purpose || '') ? 'rent' : 'sale',
      propertyType: type,
      bedrooms: n(p.bedrooms), bathrooms: n(p.bathrooms), parking: n(p.garage),
      coveredArea: n(p.areaBuild) || n(p.areaUseful), landArea: n(p.areaTotal) >= 50 ? n(p.areaTotal) : null,   // 12 / 15 = hectares typed without unit
      city: p.city || config.default_city || null, neighborhood: p.neighborhood || null,
      address: [p.street, p.number].filter(Boolean).join(' ') || null,
      lat: pin ? p.latitude : null, lng: pin ? p.longitude : null,
      phone: p._broker?.phone || null, contactName: p._broker?.name ? `${p._broker.name} – FF Negocios Inmobiliarios` : null,
      images: (p.media || []).filter((m) => /\.(jpe?g|png|webp)(\?|$)/i.test(String(m.url || ''))).sort((a, b) => (a.order || 0) - (b.order || 0)).map((m) => (/^https?:/.test(m.url) ? m.url : base + String(m.url).replace(/^\//, ''))),
      extra: { id: p.id },
    }, ctx);
  },
};
