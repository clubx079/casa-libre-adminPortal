// Adapter: WordPress + Houzez sites in El Salvador (first: CSBR, Cámara Salvadoreña de Bienes Raíces,
// camarabienesraices.com.sv — a members' portal, each property published by a member agent).
// (lib/adapters/houzez.js is Paraguay-only, so the SV sites get their own adapter.)
// Index: the site's public WP REST /wp/v2/properties ordered by id ascending (stable), X-WP-Total = catalogue
// size; only the REST pages covering the window [skip, skip+top) are fetched (_fields-trimmed); the taxonomy
// names (property_type / property_status / property_city / property_state / property_area) via /wp/v2/<tax>?include=.
// Specs: property_meta (fave_property_price/size/land/bedrooms/bathrooms/garage, houzez_geolocation_lat/long —
// the site's own pin). Gallery: fave_property_images media ids → /wp/v2/media?include= (full-size source_url).
// Contact: the listing's member agent (fave_agents → /wp/v2/agents/<id>: fave_agent_whatsapp / mobile, name);
// falls back to config.contact_phone.
// config: { cc, base_url, rest: 'wp-json' | 'rest_route', per_page, contact_phone, contact_name, default_currency }
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num, parseMoney, canonType, UA } from './kit.js';

const CANON = new Set(['loteamiento', 'terreno', 'dúplex', 'departamento', 'depósito', 'oficina', 'local comercial', 'edificio', 'campo', 'condominio', 'casa']);
const JUNK_AREA = /^(\d+|rural|urbano|urbana|comercial|residencial|industrial|playa|n\/a|-)$/i;

const base = (config) => String(config.base_url || config.api_base || '').replace(/\/+$/, '').replace(/\/propiedades$/, '');
function restUrl(config, route, params = {}) {
  const qs = new URLSearchParams(params).toString();
  return config.rest === 'rest_route'
    ? `${base(config)}/?rest_route=${encodeURIComponent(route)}${qs ? `&${qs}` : ''}`
    : `${base(config)}/wp-json${route}${qs ? `?${qs}` : ''}`;
}
async function getWithTotal(url) {
  for (let a = 0; a < 3; a++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(90000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) { const e = new Error(`HTTP ${res.status} @ ${url}`); e.fatal = true; throw e; }
      return { total: Number(res.headers.get('x-wp-total')) || 0, data: await res.json() };
    } catch (e) {
      if (e.fatal || a === 2) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (a + 1)));
    }
  }
}
const meta = (p, k) => { const v = p?.property_meta?.[k]; return Array.isArray(v) ? (v[0] ?? null) : (v ?? null); };
const TAXES = ['property_type', 'property_status', 'property_city', 'property_state', 'property_area'];
const termCache = new Map();   // base|tax|id → name
async function loadTerms(config, props) {
  for (const tax of TAXES) {
    const need = [...new Set(props.flatMap((p) => [].concat(p[tax] || [])).map(String))].filter((id) => !termCache.has(`${base(config)}|${tax}|${id}`));
    for (let i = 0; i < need.length; i += 100) {
      try {
        const arr = JSON.parse(await fetchText(restUrl(config, `/wp/v2/${tax}`, { include: need.slice(i, i + 100).join(','), per_page: 100, _fields: 'id,name' }), { headers: { Accept: 'application/json' } }));
        for (const t of arr || []) termCache.set(`${base(config)}|${tax}|${t.id}`, decodeEntities(t.name));
      } catch { /* names stay unknown */ }
    }
  }
}
function terms(config, p) {
  const by = {};
  for (const tax of TAXES) by[tax] = [].concat(p[tax] || []).map((id) => termCache.get(`${base(config)}|${tax}|${id}`)).filter(Boolean);
  return by;
}
const agentCache = new Map();
async function agent(config, id) {
  const key = `${base(config)}|${id}`;
  if (!agentCache.has(key)) {
    agentCache.set(key, (async () => {
      try {
        const j = JSON.parse(await fetchText(restUrl(config, `/wp/v2/agents/${id}`), { headers: { Accept: 'application/json' } }));
        const m = (k) => [].concat(j?.property_meta?.[k] ?? j?.agent_meta?.[k] ?? j?.meta?.[k] ?? [])[0] || null;
        return { name: stripHtml(j?.title?.rendered) || null, phone: m('fave_agent_whatsapp') || m('fave_agent_mobile') || m('fave_agent_office_num') || null, company: m('fave_agent_company') };
      } catch { return null; }
    })());
  }
  return agentCache.get(key);
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const per = Math.min(Number(config.per_page) || 50, 100);
  const firstPage = Math.floor(skip / per) + 1;
  const lastPage = Math.floor((skip + Math.max(top, 1) - 1) / per) + 1;
  let total = 0;
  const props = [];
  for (let page = firstPage; page <= lastPage; page++) {
    let r;
    try { r = await getWithTotal(restUrl(config, '/wp/v2/properties', { per_page: per, page, orderby: 'id', order: 'asc', _fields: 'id,link,title,content,featured_media,modified,property_meta,' + TAXES.join(',') })); }
    catch (e) { if (page > firstPage || /HTTP 400/.test(String(e.message))) break; throw e; }   // 400 = past the last page
    total = r.total || total;
    if (!Array.isArray(r.data) || !r.data.length) break;
    props.push(...r.data.map((p, i) => ({ p, pos: (page - 1) * per + i })));
  }
  const win = props.filter((x) => x.pos >= skip && x.pos < skip + top).map((x) => x.p);
  await loadTerms(config, win);
  // gallery media in batches of 100
  const ids = [...new Set(win.flatMap((p) => [].concat(p.property_meta?.fave_property_images || [], p.featured_media || [])).map(String).filter((x) => x && x !== '0'))];
  const media = new Map();
  const chunks = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  await pool(chunks, 2, async (chunk) => {
    const arr = JSON.parse(await fetchText(restUrl(config, '/wp/v2/media', { include: chunk.join(','), per_page: 100, _fields: 'id,source_url' }), { headers: { Accept: 'application/json' } }));
    for (const m of arr || []) media.set(String(m.id), m.source_url);
  });
  const items = await pool(win, 3, async (p) => {
    const tax = terms(config, p);
    const agentId = meta(p, 'fave_agents');
    const ag = agentId && meta(p, 'fave_agent_display_option') !== 'none' ? await agent(config, agentId) : null;
    const gallery = [...new Set([String(p.featured_media || ''), ...[].concat(p.property_meta?.fave_property_images || []).map(String)].map((id) => media.get(id)).filter(Boolean))];
    return { p, tax, agent: ag, images: gallery };
  });
  return { total: total || props.length, items: items.filter(Boolean) };
}

function mapListing(it, ctx) {
  const { p, tax } = it;
  const config = ctx.config || {};
  const raw = meta(p, 'fave_property_price');
  const pm = parseMoney(raw, 'USD');
  const prefix = `${meta(p, 'fave_property_price_prefix') || ''} ${meta(p, 'fave_property_price_postfix') || ''} ${meta(p, 'fave_currency') || ''}`;
  const currency = /gs|pyg|₲/i.test(prefix) ? 'PYG' : (pm.currency || config.default_currency || 'USD');
  const status = (tax.property_status || []).join(' ');
  const rent = /alquil|renta|rent/i.test(status) && !/venta/i.test(status) ? true : /alquil|renta/i.test(status) && /venta/i.test(status) ? /alquil|renta/i.test(stripHtml(p.title?.rendered) || '') : false;
  const lat = meta(p, 'houzez_geolocation_lat'), lng = meta(p, 'houzez_geolocation_long');
  const title = stripHtml(p.title?.rendered);
  return siteRow({
    id: p.id, url: p.link, title,
    description: stripHtml(p.content?.rendered || p.excerpt?.rendered),
    price: pm.price ?? num(raw), currency,
    listingType: rent ? 'rent' : 'sale',
    // the site's type terms include non-types ("Playa", "Comercial") → fall back to the title's type word
    propertyType: (tax.property_type || []).find((t) => CANON.has(canonType(t))) || (CANON.has(canonType(title)) ? title : (tax.property_type || [])[0] || null),
    bedrooms: num(meta(p, 'fave_property_bedrooms')), bathrooms: num(meta(p, 'fave_property_bathrooms')), parking: num(meta(p, 'fave_property_garage')),
    coveredArea: num(meta(p, 'fave_property_size')), landArea: num(meta(p, 'fave_property_land')),
    city: (tax.property_city || [])[0] || null, province: (tax.property_state || [])[0] || null, neighborhood: (tax.property_area || []).find((a) => !JUNK_AREA.test(String(a).trim())) || null,
    address: stripHtml(meta(p, 'fave_property_address')) ? String(stripHtml(meta(p, 'fave_property_address'))).slice(0, 250) : null,
    lat, lng,
    phone: it.agent?.phone || null,
    contactName: it.agent?.name || null,
    images: it.images,
    extra: { status, property_ref: meta(p, 'fave_property_id'), agent_company: it.agent?.company || null, modified: p.modified || null },
  }, ctx);
}

export default { fetchPage, mapListing };
