// RealHouse Bolivia (realhouse.com.bo: RealHouse Cochabamba / Bank / Oruro franchises), Next.js, bo batch 2026-12-01.
// The site's own public JSON (found in its JS bundle):
//   GET /api/public/properties?page=N&pageSize=100 → { items, total } (id, code, name, price, priceCurrency,
//       saleType Venta/Alquiler/Anticretico, propertyType, description, latitude/longitude, cityId, zonaId,
//       squareMeters, lotSquareMeters, status, photos[], agentUserId, franchiseId)
//   GET /api/public/bootstrap → cities, zonas, users (agents: whatsapp) — names for the ids.
// Index = all items ordered by numeric id desc (stable). Detail page: /propiedades/<id>.
// Bedrooms / bathrooms are only in the description text ("3 Dormitorios", "2 Baños"), read from there.
// Config: { cc:'bo', base_url, contact_phone, contact_name }
import { siteRow, fetchJson, num, canonType } from './kit.js';

const cache = new Map();
const base = (c) => String(c.base_url || 'https://realhouse.com.bo').replace(/\/$/, '');

async function load(config) {
  const k = base(config);
  const c = cache.get(k);
  if (c && Date.now() - c.t < 180000) return c.v;
  const boot = await fetchJson(`${k}/api/public/bootstrap`, { timeoutMs: 60000 });
  const items = [];
  for (let page = 1; page <= 100; page++) {
    const j = await fetchJson(`${k}/api/public/properties?page=${page}&pageSize=100`, { timeoutMs: 60000 });
    const list = Array.isArray(j?.items) ? j.items : [];
    items.push(...list);
    if (list.length < 100 || (j.total && items.length >= j.total)) break;
  }
  const seen = new Set();
  const list = items.filter((p) => p && p.id && !seen.has(p.id) && seen.add(p.id) && !/vendid|alquilad|no disponible|inactiv/i.test(p.status || ''))
    .sort((a, b) => Number(b.id) - Number(a.id));
  const v = {
    list,
    cities: new Map((boot.cities || []).map((x) => [String(x.id), x.name])),
    zonas: new Map((boot.zonas || []).map((x) => [String(x.id), x.name])),
    users: new Map((boot.users || []).map((x) => [String(x.id), x])),
  };
  cache.set(k, { t: Date.now(), v });
  return v;
}

async function fetchPage(config, filters, skip, top) {
  const v = await load(config);
  const items = v.list.slice(skip, skip + top).map((p) => {
    const u = v.users.get(String(p.agentUserId)) || null;
    return { p, city: v.cities.get(String(p.cityId)) || null, zona: v.zonas.get(String(p.zonaId)) || null, agent: u ? { name: u.name, whatsapp: u.whatsapp } : null, base: base(config) };
  });
  return { total: v.list.length, items };
}

const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());

function mapListing(it, { source, config, pygPerUsd }) {
  const { p } = it;
  const d = String(p.description || '');
  const n = (re) => { const m = d.match(re); return m ? Number(m[1]) : null; };
  const op = String(p.saleType || '').toLowerCase();
  const city = it.city === 'Santa Cruz' ? 'Santa Cruz de la Sierra' : it.city;
  let zona = it.zona && !/^zona central$/i.test(it.zona) ? titleCase(it.zona.replace(/^zona\s+/i, '')) : null;
  if (zona && city && zona.toLowerCase() === city.toLowerCase()) zona = null;
  const ptype = canonType(p.propertyType) || null;
  const isLand = ptype === 'terreno';
  // the description states both areas when the API's squareMeters is the lot ("Superficie de Terreno: 446,93 m2")
  const dArea = (re) => { const m = d.match(re); return m ? num(m[1]) : null; };
  const dBuilt = dArea(/superficie\s+(?:de\s+)?(?:construcci[oó]n|construida)\s*:?\s*([\d.,]+)\s*m/i);
  const dLand = dArea(/superficie\s+(?:de\s+)?terreno\s*:?\s*([\d.,]+)\s*m/i);
  return siteRow({
    id: p.id,
    url: `${it.base}/propiedades/${p.id}`,
    title: p.name || null,
    description: d.replace(/\*\*/g, '') || null,
    price: num(p.publicationPrice ?? p.price),
    currency: p.priceCurrency === 'BOB' ? 'BOB' : p.priceCurrency === 'USD' ? 'USD' : null,
    listingType: /alquiler|anticr/.test(op) ? 'rent' : 'sale',
    propertyType: ptype || p.name,
    bedrooms: n(/(\d{1,2})\s*(?:dormitorios?|habitaciones)/i),
    bathrooms: n(/(\d{1,2})\s*baños?/i),
    parking: n(/(\d{1,2})\s*(?:parqueos?|garajes?)/i),
    coveredArea: isLand ? null : (dBuilt || (dLand && dLand === num(p.squareMeters) ? null : num(p.squareMeters))),
    landArea: dLand || (num(p.lotSquareMeters) && num(p.lotSquareMeters) !== num(p.squareMeters) ? num(p.lotSquareMeters) : (isLand ? num(p.squareMeters) : null)),
    city: city || null,
    neighborhood: zona,
    lat: p.latitude, lng: p.longitude,
    phone: it.agent?.whatsapp || null,
    contactName: it.agent?.name ? titleCase(it.agent.name) : null,
    images: Array.isArray(p.photos) ? p.photos : [],
    extra: { code: p.code || null, operation: p.saleType || null, franchise: p.franchiseId || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
