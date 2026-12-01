// Venezuelan agency sites built as Next.js apps that load their catalogue from their own public JSON
// (GET <base>/api/properties?page=N&pageSize=100 → { properties: [...] }) — site_ve_jsonapi, 2026-12-01.
//   shape 'cm'      cminmuebles.net        { id, title, description, priceVal, location "Zona, Ciudad, Estado",
//                                            beds, baths, area, lotSize, type "En Venta", propertyCategory, images[] (site-relative) }
//                                            detail route /properties/<id>; inactive records (isActive false) skipped
//   shape 'esparta' espartainmuebles.com   { id (uuid), code, title, description, operation, property_type, area_m2,
//                                            bedrooms, bathrooms, garages, zone, price_usd, images[], visibility, status }
//                                            detail route /propiedades/<id>; sold/rented and "client_only" records
//                                            (locked by the site: no price, placeholder text and poster image) skipped
// Paging stops at a page that adds no new id; the index is sorted by id (stable order). No coordinates in the JSON.
// config: base_url, shape, contact_phone (agency WhatsApp), contact_name, default_city.
import { siteRow, getJson, cached, baseOf, finish, num, firstNum, int, typeOf, opOf, splitAddress, uniq } from './ve_core.js';

async function index(config) {
  const base = baseOf(config);
  return cached(`ve_jsonapi:${base}`, async () => {
    const seen = new Map();
    for (let p = 1; p <= 60; p++) {
      const r = await getJson(`${base}/api/properties?page=${p}&pageSize=100`);
      const arr = r.json?.properties || (Array.isArray(r.json) ? r.json : []);
      if (!r.ok && p === 1) throw new Error(`ve_jsonapi: HTTP ${r.status || r.error} @ ${base}/api/properties`);
      let added = 0;
      for (const x of arr) if (x && x.id != null && !seen.has(String(x.id))) { seen.set(String(x.id), x); added++; }
      if (!added) break;
    }
    const live = [...seen.values()].filter((x) => config.shape === 'esparta'
      ? !/^(sold|rented|inactive|archived)$/i.test(x.status || '') && !(x.visibility === 'client_only' || x.is_locked)
      : x.isActive !== false);
    const key = (x) => (config.shape === 'esparta' ? String(x.created_at || '') + String(x.id) : String(x.id).padStart(12, '0'));
    return live.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  });
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(x, { source, config, pygPerUsd }) {
  const base = baseOf(config);
  const abs = (u) => (/^https?:/i.test(u) ? u : `${base}${String(u).startsWith('/') ? '' : '/'}${u}`);
  const isImg = (u) => /\.(jpe?g|png|webp|avif)(\?|$)/i.test(u) && !/poster_frame|placeholder/i.test(u);
  let f;
  if (config.shape === 'esparta') {
    f = {
      id: String(x.code || x.id), url: `${base}/propiedades/${x.id}`, title: x.title || '', description: x.description || null,
      price: num(x.price_usd) || null, currency: 'USD',
      listingType: opOf(x.operation, x.title), propertyType: typeOf(x.property_type, x.title) || x.property_type || null,
      bedrooms: int(x.bedrooms), bathrooms: int(x.bathrooms), parking: int(x.garages), coveredArea: num(x.area_m2) || null,
      neighborhood: x.zone || null,
      images: uniq((x.images || []).map(abs).filter(isImg)),
    };
  } else {
    const ad = splitAddress(x.location || '');
    f = {
      id: String(x.id), url: `${base}/properties/${x.id}`, title: x.title || '', description: x.description || null,
      price: num(x.priceVal) || null, currency: 'USD',
      listingType: opOf(x.type, x.title), propertyType: typeOf(x.propertyCategory, x.title) || x.propertyCategory || null,
      bedrooms: int(x.beds), bathrooms: int(x.baths), coveredArea: num(x.area) || null, landArea: firstNum(x.lotSize) || null,
      city: ad.city || null, neighborhood: ad.neighborhood || null, province: ad.province || null, address: x.location || null,
      phone: x.agent?.phone || null, contactName: x.agent?.name || null,
      images: uniq((x.images?.length ? x.images : [x.image]).filter(Boolean).map(abs).filter(isImg)),
    };
  }
  return siteRow(finish(f, config), { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
