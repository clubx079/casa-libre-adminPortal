// Bolivian Real Estate (bolivianrealestate.com.bo, La Paz), custom PHP site (RealPlaces-like theme), bo batch 2026-12-01.
// Index: GET /property/search?page=N (the site's own all-properties list, 12 per page) until a page adds no new
// /property/<slug> link. Detail: GET /property/<slug> → h1 title, .single-property-price, meta-item label/value
// pairs (ID Propiedad, Superficie, Mt2 Construidos, Dormitorios, Baños, Garajes, Para = operation, Tipo),
// description block, "Información adicional" dl (Dirección, Ciudad, Zona), gallery /storage/properties/…,
// agent box (Celular), and the site's own initializePropertyMap() exactPosition {lat,lng}.
// Config: { cc:'bo', base_url, contact_phone, contact_name, default_city: 'La Paz' }
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num, canonType } from './kit.js';

const cache = new Map();
const base = (c) => String(c.base_url || 'https://bolivianrealestate.com.bo').replace(/\/$/, '');
const txt = (h) => (stripHtml(h || '') || '').replace(/\s+/g, ' ').trim();

async function index(config) {
  const k = base(config);
  const c = cache.get(k);
  if (c && Date.now() - c.t < 180000) return c.list;
  const host = new URL(k).host.replace(/\./g, '\\.');
  const re = new RegExp(`href=["'](https:\\/\\/${host}\\/property\\/(?!search)[a-z0-9][^"'?#\\s]*)["']`, 'gi');
  const list = []; const seen = new Set();
  for (let page = 1; page <= 200; page++) {
    let h;
    try { h = await fetchText(page === 1 ? `${k}/property/search` : `${k}/property/search?page=${page}`, { timeoutMs: 60000 }); } catch { break; }
    let added = 0;
    for (const m of h.matchAll(re)) { const u = m[1].replace(/\/$/, ''); if (!seen.has(u)) { seen.add(u); list.push(u); added++; } }
    if (!added) break;
  }
  cache.set(k, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (url) => {
    const t = await fetchText(url, { timeoutMs: 60000 });
    const mi = Object.fromEntries([...t.matchAll(/meta-item-label">([^<]*)<\/span>\s*<span class="meta-item-value">([^<]*)/g)].map((m) => [decodeEntities(m[1]).trim(), decodeEntities(m[2]).trim()]));
    const ad = Object.fromEntries([...t.matchAll(/<dt>([^<]*)<\/dt>\s*<dd>([^<]*)<\/dd>/g)].map((m) => [decodeEntities(m[1]).trim(), decodeEntities(m[2]).trim()]));
    const dStart = t.search(/<h4[^>]*>\s*Descripci[oó]n\s*<\/h4>/i);
    const dEnd = t.indexOf('property-additional-details', dStart > 0 ? dStart : 0);
    const agentBox = (t.slice(t.lastIndexOf('agent-contacts-list')).match(/^[\s\S]*?<\/ul>/) || [''])[0];
    const pos = t.match(/exactPosition\s*=\s*\{\s*lat:\s*(-?[\d.]+),\s*lng:\s*(-?[\d.]+)/);
    return {
      url,
      title: txt((t.match(/<h1[^>]*single-property-title[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]),
      priceText: txt((t.match(/<span[^>]*class="single-property-price[^"]*">([\s\S]*?)<\/span>/i) || [])[1]),
      mi, ad,
      description: dStart > 0 && dEnd > dStart ? stripHtml(t.slice(dStart, dEnd).replace(/<h4[^>]*>[\s\S]*?<\/h4>/i, '')).replace(/<div class="?$/, '').trim() : null,
      images: [...new Set([...t.matchAll(/href="(https:\/\/[^"]+\/storage\/properties\/[^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => m[1]))],
      lat: pos ? pos[1] : null, lng: pos ? pos[2] : null,
      agentName: txt((t.match(/<h3 class="agent-name">\s*<a[^>]*>([^<]*)<\/a>/i) || [])[1]),
      cel: ((txt(agentBox).match(/Celular:\s*([()\d\s+-]+)/) || [])[1] || '').trim(),
    };
  });
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const op = String(it.mi?.Para || '').toLowerCase();
  const pt = it.priceText || '';
  const price = /consult/i.test(pt) ? null : num(String(pt).replace(/[^\d.,]/g, '').replace(/,/g, ''));
  const currency = !price ? null : /\$us|us\$|usd|\$/i.test(pt) ? 'USD' : /bs/i.test(pt) ? 'BOB' : null;
  const slug = it.url.split('/').pop();
  return siteRow({
    id: it.mi?.['ID Propiedad'] || slug,
    url: it.url,
    title: it.title || null,
    description: it.description || null,
    price, currency,
    listingType: /alquiler|anticr/.test(op) ? 'rent' : 'sale',
    propertyType: canonType(it.mi?.Tipo) || it.title,
    bedrooms: num(it.mi?.Dormitorios),
    bathrooms: num(it.mi?.['Baños']),
    parking: num(it.mi?.Garajes),
    coveredArea: num(String(it.mi?.['Mt2 Construidos'] || '').replace(/,/g, '')),
    landArea: num(String(it.mi?.Superficie || '').replace(/,/g, '')),
    city: it.ad?.Ciudad || config.default_city || null,
    neighborhood: it.ad?.Zona || null,
    address: it.ad?.['Dirección'] || null,
    lat: it.lat, lng: it.lng,
    phone: it.cel || null,
    contactName: it.agentName || null,
    images: it.images || [],
    extra: { operation: op || null, price_text: pt || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
