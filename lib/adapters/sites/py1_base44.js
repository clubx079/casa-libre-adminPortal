// py1_base44 — agency sites built on Base44 (single-page app) whose catalogue is the site's own public,
// unauthenticated entity feed (the same call the page makes, no key), e.g. Razera Inmobiliaria:
//   GET <base>/api/apps/<appId>/entities/Property?sort=-created_date&limit=200&skip=N
// Listing URL = <base>/propiedad/<id>. The app id is read from the home page (config.app_id fallback).
// Records with status other than "publicado", samples, and property_type in config.exclude_types
// (Razera: "brasil" = properties in Brazil) are left out. Stable order = created_date desc then id.
import { siteRow, fetchText, countryOf, num } from './kit.js';
import { cached, textNums, findCity, typeOf, oneLine } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://razera.com.py/').replace(/\/?$/, '/');
const TYPE = { propiedades_agricolas: 'campo', casas: 'casa', casa: 'casa', terrenos: 'terreno', galpones: 'depósito', sala_comercial: 'local comercial', apartamentos: 'departamento', departamentos: 'departamento', oficinas: 'oficina' };

async function feed(config) {
  const base = baseOf(config);
  return cached('py1_base44:' + base, async () => {
    let appId = config.app_id;
    try { appId = (await fetchText(base)).match(/appId\s*=\s*"([0-9a-f]{24})"/)?.[1] || appId; } catch { /* fallback */ }
    const all = [];
    const seen = new Set();
    for (let skip = 0; skip < 5000; skip += 200) {
      const v = JSON.parse(await fetchText(`${base}api/apps/${appId}/entities/${config.entity || 'Property'}?sort=-created_date&limit=200${skip ? `&skip=${skip}` : ''}`, { headers: { Accept: 'application/json' } }));
      const fresh = (Array.isArray(v) ? v : []).filter((x) => x && x.id && !seen.has(x.id));
      fresh.forEach((x) => seen.add(x.id));
      all.push(...fresh);
      if (!Array.isArray(v) || v.length < 200 || !fresh.length) break;
    }
    const ex = new Set((config.exclude_types || []).map((s) => String(s).toLowerCase()));
    return all
      .filter((x) => (!x.status || /publicad/i.test(x.status)) && !x.is_sample && !ex.has(String(x.property_type || '').toLowerCase()))
      .sort((a, b) => String(b.created_date || '').localeCompare(String(a.created_date || '')) || String(a.id).localeCompare(String(b.id)));
  });
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await feed(config);
    return { total: list.length, items: list.slice(skip, skip + top).map((x) => ({ ...x, _base: baseOf(config) })) };
  },
  mapListing(x, ctx) {
    const config = ctx.config || {};
    const title = oneLine(x.title || '');
    const desc = String(x.full_description || x.short_description || '').replace(/\*\*/g, '');
    const n = textNums(`${title}\n${desc}`);
    const ptype = TYPE[String(x.property_type || '').toLowerCase()] || typeOf(title) || null;
    const isLand = ptype === 'terreno' || ptype === 'campo';
    const rent = /alquil|renta\b/i.test(title);
    let price = num(x.price);
    // the feed stores 0 when the price is "a consultar"; a sale under 1.000 is a typo, not a price
    if (!(price > 0) || (!rent && price < 1000)) price = null;
    const loc = String(x.location || '').trim();
    const size = num(x.size_m2);
    const f = {
      id: x.id, url: `${x._base || baseOf(config)}propiedad/${x.id}`, title, description: desc,
      price, currency: price ? (x.currency || 'USD') : null,
      listingType: rent ? 'rent' : 'sale',
      propertyType: ptype,
      bedrooms: n.bedrooms, bathrooms: n.bathrooms, parking: n.parking,
      coveredArea: !isLand ? (size > 0 ? size : n.covered) : null,
      landArea: isLand ? (size > 0 ? size : n.land) : n.land,
      city: findCity(loc, title) || (loc.split(/[–,-]/)[0] || '').trim() || config.default_city || null,
      address: loc || null,
      lat: x.lat, lng: x.lng,
      images: [x.cover_image, ...(Array.isArray(x.gallery) ? x.gallery : [])].filter(Boolean),
      extra: { property_type_raw: x.property_type || null, created_date: x.created_date || null },
    };
    return siteRow(f, ctx);
  },
};
