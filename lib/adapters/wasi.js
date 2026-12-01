// Adapter: any Wasi.co agency site, any country (wasi_html) — e.g. the RE/MAX Venezuela
// offices' own Wasi sites (remaxvipchacao.inmo.co, remaxhabitat.com…), used instead of
// remax.com.ve, which refuses automated access (2026-12-01).
// Same site engine as Habitamia (lib/adapters/habitamia.js, Paraguay): the sitemap is the
// listing index and each SSR detail page carries the data. What differs per country comes
// from scrape_sources.config:
//   base_url        the agency's Wasi site
//   country         'Venezuela' (stored on the listing)
//   phone_prefix    '58' — WhatsApp / phone numbers normalized to it (Wasi shows 58 0424…)
//   local_currency  'VES' — a price shown in bolívares (Bs); US$ prices stay USD
//   contact_name    fallback when the page shows no agent name
// Also takes the agency's own map pin (the page's "latitude"/"longitude") when it has one.
import {
  parseDetail, parseSitemap, fetchText, pool, canonType, parseSlug, titleZone, num, deburr, decodeEntities,
} from './habitamia';

const listCache = new Map(); // sitemap url -> { t, list }

async function getList(config) {
  const base = String(config.base_url || '').replace(/\/$/, '');
  if (!base) throw new Error('wasi_html: config.base_url is required');
  const sitemap = config.sitemap || `${base}/sitemap.xml`;
  const cached = listCache.get(sitemap);
  if (cached && Date.now() - cached.t < 180000) return { list: cached.list, base };
  const list = parseSitemap(await fetchText(sitemap), base);
  listCache.set(sitemap, { t: Date.now(), list });
  return { list, base };
}

// "58 0424 1727210" / "04241727210" / "4241727210" → "584241727210" (prefix = country code)
export function normalizePhone(raw, prefix) {
  let d = String(raw ?? '').replace(/\D/g, '');
  const p = String(prefix || '').replace(/\D/g, '');
  if (!d || !p) return d || null;
  if (d.startsWith('00' + p)) d = d.slice(2);
  if (d.startsWith(p + '0')) d = p + d.slice(p.length + 1);      // 58 0424… → 58 424…
  else if (d.startsWith('0')) d = p + d.slice(1);                  // 0424… → 58 424…
  else if (!d.startsWith(p)) d = p + d;
  return d.length >= p.length + 7 && d.length <= p.length + 11 ? d : null;
}

// The detail list in page order: [[label, value], …] (labels can repeat, e.g. two "Municipio")
function detailPairs(html) {
  return [...String(html).matchAll(/<li[^>]*><strong>\s*([^<:]+?)\s*:?\s*<\/strong>\s*([^<]*)<\/li>/gi)]
    .map((m) => [deburr(m[1]), decodeEntities(m[2].trim())]);
}

// US$140,000 / US$ 140.000,00 / Bs 1.250.000 → { price, currency }
export function parseWasiPrice(html, localCurrency = null) {
  const i = String(html).indexOf('blq_precio');
  if (i < 0) return { price: null, currency: null };
  const text = String(html).slice(i, i + 1200).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (/a\s*consultar|convenir/i.test(text.slice(0, 200))) return { price: null, currency: null };
  const m = text.match(/(US\$|U\$S|USD|Bs\.?S?|Gs\.?|\$)\s*([\d.,]+)/i);
  if (!m) return { price: null, currency: null };
  const amount = m[2].replace(/[.,]\d{2}$/, '').replace(/[.,]/g, '');   // drop cents, then separators
  const price = amount ? Number(amount) : null;
  const cur = /^bs/i.test(m[1]) ? (localCurrency || 'VES') : /^gs/i.test(m[1]) ? 'PYG' : 'USD';
  return { price: Number.isFinite(price) && price > 0 ? price : null, currency: price ? cur : null };
}

export function parseWasiDetail(html, config = {}) {
  const base = parseDetail(html);   // Habitamia's parser: type, operation, areas, description, images, name…
  const pairs = detailPairs(html);
  const first = (k) => (pairs.find(([l]) => l === k) || [])[1] || null;
  const all = (k) => pairs.filter(([l]) => l === k).map(([, v]) => v).filter(Boolean);
  const prefix = config.phone_prefix || null;

  // Venezuelan Wasi labels: Habitaciones / Estacionamiento / Urbanización / Municipio (state, then city)
  const municipios = all('municipio');
  const lat = Number((String(html).match(/"latitude"\s*:\s*"?(-?\d{1,2}\.\d{3,})/) || [])[1]);
  const lng = Number((String(html).match(/"longitude"\s*:\s*"?(-?\d{1,3}\.\d{3,})/) || [])[1]);
  const okPin = Number.isFinite(lat) && Number.isFinite(lng) && !(Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01);

  // WhatsApp button first (buyers contact by WhatsApp), then the JSON "telephone" list — a mobile first
  const wa = (String(html).match(/wa\.me\/(?:\+)?(\d{9,15})/) || [])[1];
  const tels = ((String(html).match(/"telephone"\s*:\s*"([^"]+)"/) || [])[1] || '').split(/\s+/).filter(Boolean);
  const phones = [wa, ...tels].map((x) => normalizePhone(x, prefix)).filter(Boolean);
  const mobile = prefix ? phones.find((x) => x.startsWith(`${prefix}4`)) : null;   // VE mobiles: 58 4xx…

  const { price, currency } = parseWasiPrice(html, config.local_currency || null);
  return {
    ...base,
    price, currency,
    bedrooms: num(first('habitaciones') ?? first('dormitorios')) ?? base.bedrooms,
    parking: num(first('estacionamiento') ?? first('garaje')) ?? base.parking,
    neighborhood: first('zona') || first('urbanizacion') || first('barrio') || base.neighborhood,
    city: first('ciudad') || (municipios.length > 1 ? municipios[municipios.length - 1] : null) || municipios[0] || base.city,
    province: first('departamento') || (municipios.length > 1 ? municipios[0] : null) || base.province,
    country: first('pais') || base.country,
    latitude: okPin ? lat : null,
    longitude: okPin ? lng : null,
    contactPhone: (wa ? normalizePhone(wa, prefix) : null) || mobile || phones[0] || null,
  };
}

// Orchestrator contract: return { total, items } for the window [skip, skip+top).
async function fetchPage(config, filters, skip, top) {
  const { list } = await getList(config);
  const windowItems = list.slice(skip, skip + top);
  const items = await pool(windowItems, 3, async (card) => {
    try {
      return { ...card, ...parseWasiDetail(await fetchText(card.url), config) };
    } catch {
      const { op, type, zoneTokens } = parseSlug(card.slug);
      return { ...card, isRent: op === 'rent', typeLabel: type, images: [], _fallback: true, _zoneTokens: zoneTokens };
    }
  });
  return { total: list.length, items };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const id = String(it.id);
  const base = String(config.base_url || '').replace(/\/$/, '');
  const { op, zoneTokens } = parseSlug(it.slug);
  const currency = it.currency || null;
  const price = it.price ?? null;
  // pygPerUsd = this country's local-currency-per-US$ rate (scrape.js passes the country's FX)
  const priceUsd = currency === 'USD' ? price : (price != null && currency && pygPerUsd ? Math.round(price / pygPerUsd) : null);
  const listingType = it.isRent != null ? (it.isRent ? 'rent' : 'sale') : (op === 'rent' ? 'rent' : 'sale');
  const ptype = canonType(it.typeLabel) || canonType(parseSlug(it.slug).type);
  const isLand = ptype === 'terreno' || ptype === 'campo';
  const areaC = num(it.areaConstruida);
  const areaT = num(it.areaTerreno);
  const zt = it._fallback ? (it._zoneTokens || zoneTokens) : null;
  const city = it.city || (zt && zt.length ? titleZone(zt[zt.length - 1]) : null);
  const neighborhood = it.neighborhood || (zt && zt.length > 1 ? titleZone(zt.slice(0, -1).join(' ')) : null);

  const row = {
    source_id: source.id,
    external_id: id,
    external_url: it.url || `${base}/${it.slug}/${id}`,
    origin: 'scraped',
    slug: `${source.key}-${id}`.replace(/_/g, '-'),
    address: [neighborhood, city].filter(Boolean).join(', ') || it.seoTitle || 'Sin dirección',
    seo_title: it.seoTitle || null,
    latitude: it.latitude ?? null,
    longitude: it.longitude ?? null,
    price,
    currency,
    price_usd: priceUsd,
    listing_type: listingType,
    price_period: listingType === 'rent' ? 'month' : null,
    bedrooms: num(it.bedrooms),
    bathrooms: num(it.bathrooms),
    floor_area: isLand ? null : areaC,
    covered_area: isLand ? null : areaC,
    land_area: isLand ? (areaT ?? areaC) : (areaT ?? null),
    city: city || null,
    province: it.province || null,
    country: config.country || it.country || null,
    neighborhood: neighborhood || null,
    property_type: ptype,
    description: it.description || null,
    features: [],
    status: 'published',
    property_status: 'available',
    admin_status: 'active',
    contact_name: it.contactName || config.contact_name || source.name || null,
    contact_phone: it.contactPhone || config.contact_phone || null,
    // one Wasi property id = one listing, whichever office's site shows it (lib/ingest.isSameListing)
    raw_data: { ...it, platform: 'wasi', same_as: `wasi:${id}` },
  };
  const imgs = (it.images || []).map((u, i) => ({ source_url: u, position: i, is_feature: i === 0 }));
  const hashInput = JSON.stringify({
    price, currency, listingType, beds: row.bedrooms, baths: row.bathrooms, area: areaC ?? areaT,
    title: it.seoTitle, pin: [row.latitude, row.longitude], phone: row.contact_phone, imgs: imgs.map((x) => x.source_url),
  });
  return { external_id: id, row, images: imgs, hashInput };
}

export default { fetchPage, mapListing };
