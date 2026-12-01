// Adapter: WordPress + Houzez theme sites (Paraguay agencies; many are fed by the 2clics CRM),
// read through the site's own public WP REST API (batch py5, 2026-12-01).
//   index : GET <base>/wp-json/wp/v2/<rest_base>?_fields=id&orderby=id&order=asc&per_page=100&page=N
//           (stable order: oldest id first, so new listings append at the end; total = X-WP-Total)
//   window: GET …/<rest_base>?include=<ids>&_embed=wp:term  (property_meta fave_* + taxonomy names)
//           + /wp/v2/media?include=<gallery ids> for full-size photos
//           + (config.detail_phone) the listing page, only to read its WhatsApp button
// config: { cc, base_url, rest_base ('properties'), contact_phone, contact_name, default_city,
//           detail_phone (bool), cuota_as_no_price (bool: "Desde Gs. 400.000" cuotas → no price),
//           default_currency, max_images }
import { fetchText, pool, num, stripHtml, decodeEntities, whatsappFrom, normalizePhone, countryOf, isRentText, canonType, siteRow } from './kit.js';

const CANON = new Set(['loteamiento', 'terreno', 'dúplex', 'departamento', 'depósito', 'oficina', 'local comercial', 'edificio', 'campo', 'condominio', 'casa']);

const idCache = new Map();
const base = (c) => String(c.base_url || '').replace(/\/+$/, '');
const rest = (c, route, qs) => `${base(c)}/wp-json/wp/v2/${route}${qs ? '?' + qs : ''}`;
const UAJ = { Accept: 'application/json' };

async function getJsonRes(url, tries = 3) {
  let res;
  for (let a = 0; ; a++) {
    try { res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', ...UAJ }, signal: AbortSignal.timeout(90000) }); if (res.status < 500 || a >= tries - 1) break; }
    catch (e) { if (a >= tries - 1) throw e; }
    await new Promise((r) => setTimeout(r, 1500 * (a + 1)));
  }
  if (!res.ok) { const e = new Error(`HTTP ${res.status} @ ${url}`); e.status = res.status; throw e; }
  return { json: await res.json(), total: Number(res.headers.get('x-wp-total')) || null, pages: Number(res.headers.get('x-wp-totalpages')) || null };
}

async function allIds(config) {
  const key = base(config) + '|' + (config.rest_base || 'properties');
  const hit = idCache.get(key);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.ids;
  const ids = [];
  for (let page = 1; page <= 200; page++) {
    let r;
    try { r = await getJsonRes(rest(config, config.rest_base || 'properties', `_fields=id&orderby=id&order=asc&per_page=100&page=${page}`)); }
    catch (e) { if (page > 1 && e.status === 400) break; throw e; }
    if (!Array.isArray(r.json) || !r.json.length) break;
    ids.push(...r.json.map((x) => x.id));
    if (r.pages && page >= r.pages) break;
  }
  idCache.set(key, { t: Date.now(), ids });
  return ids;
}

const m1 = (p, k) => { const v = p?.property_meta?.[k]; return Array.isArray(v) ? (v.length ? v[0] : null) : (v ?? null); };
const mArr = (p, k) => { const v = p?.property_meta?.[k]; return v == null ? [] : [].concat(v).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter((x) => /^\d+$/.test(x)); };
function terms(p) {
  const by = {};
  for (const g of p?._embedded?.['wp:term'] || []) for (const t of g || []) if (t?.taxonomy) (by[t.taxonomy] ||= []).push(decodeEntities(t.name));
  return by;
}
function curOf(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/us|u\$|\$|d[oó]lar/i.test(s)) return 'USD';
  if (/gs|₲|pyg|guaran/i.test(s)) return 'PYG';
  return null;
}

async function fetchPage(config, filters, skip, top) {
  const ids = await allIds(config);
  const win = ids.slice(skip, skip + top);
  const items = [];
  for (let i = 0; i < win.length; i += 50) {
    const chunk = win.slice(i, i + 50);
    const r = await getJsonRes(rest(config, config.rest_base || 'properties', `include=${chunk.join(',')}&per_page=50&orderby=include&_embed=wp:term`));
    const byId = new Map((r.json || []).map((p) => [p.id, p]));
    for (const id of chunk) if (byId.get(id)) items.push(byId.get(id));
  }
  // resolve gallery media ids → full-size URLs
  const mediaIds = [...new Set(items.flatMap((p) => [...mArr(p, 'fave_property_images'), p.featured_media ? String(p.featured_media) : null]).filter(Boolean))];
  const media = new Map();
  for (let i = 0; i < mediaIds.length; i += 100) {
    try {
      const r = await getJsonRes(rest(config, 'media', `include=${mediaIds.slice(i, i + 100).join(',')}&per_page=100&_fields=id,source_url,mime_type`));
      for (const m of r.json || []) if (!m.mime_type || /^image\//.test(m.mime_type)) media.set(String(m.id), m.source_url);
    } catch { /* photos from this chunk missing */ }
  }
  const C = countryOf(config);
  const out = await pool(items, 3, async (p) => {
    const gallery = [];
    for (const id of mArr(p, 'fave_property_images')) { const u = media.get(id); if (u) gallery.push(u); }
    const feat = p.featured_media ? media.get(String(p.featured_media)) : null;
    if (feat && !gallery.includes(feat)) gallery.unshift(feat);
    let phone = normalizePhone(m1(p, 'agent_phone'), C.prefix);
    if (phone && phone.length < C.prefix.length + 8) phone = null;   // truncated numbers ("0324 5647")
    if (!phone && config.detail_phone && p.link) {
      try { phone = whatsappFrom(await fetchText(p.link, { tries: 2 }), C.prefix); } catch { /* keep agency phone */ }
    }
    return { p, tax: terms(p), gallery, phone };
  });
  return { total: ids.length, items: out.filter(Boolean) };
}

function mapListing(it, ctx) {
  const { p, tax, gallery, phone } = it;
  const config = ctx.config || {};
  const title = stripHtml(p.title?.rendered) || null;
  const priceRaw = m1(p, 'fave_property_price');
  let price = null, currency = null;
  if (priceRaw != null && String(priceRaw).trim() !== '') {
    const s = String(priceRaw);
    if (/^\s*[\d.,]+\s*$/.test(s)) price = num(s.replace(/\.\d{1,2}$/, ''));
    else { const n = s.replace(/[^\d.,]/g, '').replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, ''); price = n ? Number(n) : null; }
    currency = curOf(m1(p, 'fave_currency')) || curOf(m1(p, 'fave_property_price_postfix')) || curOf(m1(p, 'fave_property_price_prefix')) || curOf(s) || config.default_currency || null;
    if (!(price > 0)) price = null;
  }
  const status = (tax.property_status || []).join(' ');
  const cls = (p.class_list || []).join(' ');
  const listingType = isRentText(status) || /property_status-(en-)?alquiler|status-for-rent/.test(cls) ? 'rent' : 'sale';
  let desc = stripHtml(p.content?.rendered) || null;
  // land subdivisions priced as a monthly installment ("Desde: Gs. 400.000") → not a sale price
  const rate = Number(ctx.pygPerUsd) || 7300;
  if (price && listingType === 'sale' && config.cuota_as_no_price) {
    const usd = currency === 'USD' ? price : price / rate;
    if (usd < 5000) { desc = [`Cuotas desde ${priceRaw}`, desc].filter(Boolean).join('\n'); price = null; currency = null; }
  }
  const ptypeRaw = (tax.property_type || [])[0] || null;
  const size = num(m1(p, 'fave_property_size'));
  let land = num(m1(p, 'fave_property_land'));
  if (land && /^ha/i.test(String(m1(p, 'fave_property_land_unit') || m1(p, 'fave_property_land_postfix') || ''))) land = Math.round(land * 10000);
  const landReal = num(m1(p, 'fave_property_land_real'));
  const isLandType = /lote|terreno|campo|chacra|estancia|quinta|fracci/i.test(ptypeRaw || '');
  const landArea = isLandType ? land : (landReal > 0 ? landReal : (land && land !== size ? land : null));
  const lat = m1(p, 'houzez_geolocation_lat'), lng = m1(p, 'houzez_geolocation_long');
  const beds = num(m1(p, 'fave_property_bedrooms')), baths = num(m1(p, 'fave_property_bathrooms')), park = num(m1(p, 'fave_property_garage'));
  const f = {
    id: p.id,
    url: p.link,
    title,
    description: desc,
    price,
    currency,
    listingType,
    propertyType: CANON.has(canonType(ptypeRaw)) ? ptypeRaw : CANON.has(canonType(title)) ? title : (config.default_type || title),   // some sites file the project name as the type
    bedrooms: beds > 0 ? beds : null,
    bathrooms: baths > 0 ? baths : null,
    parking: park > 0 ? park : null,
    coveredArea: size > 0 ? size : null,
    landArea: landArea > 0 ? landArea : null,
    city: (tax.property_city || [])[0] || null,
    neighborhood: (tax.property_area || [])[0] || null,
    province: (tax.property_state || [])[0] || null,
    address: m1(p, 'fave_property_address') || null,
    lat, lng,
    phone,
    contactName: m1(p, 'agent_name') || null,
    images: gallery,
    extra: { wp_id: p.id, ref: m1(p, 'fave_property_id') || null, status: status || null, price_raw: priceRaw || null },
  };
  if (f.contactName && config.contact_name) f.contactName = `${f.contactName} (${config.contact_name})`;
  return siteRow(f, ctx);
}

export default { fetchPage, mapListing };
