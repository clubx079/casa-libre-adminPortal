// Adapter: WordPress sites where each listing is one page (custom post type, plain post, or a Yoast sitemap
// entry) and the fields live in the page HTML — configured per site (batch py5, 2026-12-01).
// Index (stable order):
//   index:'rest'    GET <base>/wp-json/wp/v2/<rest_base>?_fields=id,link&orderby=id&order=asc&per_page=100&page=N
//   index:'sitemap' GET <sitemap> (site's own XML sitemap), URLs sorted (used when robots.txt disallows /wp-json/)
// Window: (rest) the records with _embed=wp:term (taxonomy names; RealHomes property_meta when present)
//         + each listing page HTML (fields by the site's own labels, photos, WhatsApp button).
// Per-site config (all optional except base_url):
//   rest_base, link_filter (regex the link must match), sitemap, sitemap_filter
//   re: { price, type, op, beds, baths, parking, area, land, city, zone, address, desc } → regexes run on the
//       page text (blocks joined with " | "), capture group 1
//   city_tax / zone_tax / type_tax / op_tax: taxonomy slugs whose term names give the field
//   default_type, default_op ('sale'|'rent'), default_city, title_strip (regex removed from titles)
//   img_start / img_end (regexes bounding the gallery part of the HTML), img_exclude (regex), og_image (bool)
//   cuota_as_no_price (a "cuota desde" installment is not a sale price), use_page_phone (default true)
import { fetchText, fetchJson, pool, num, stripHtml, decodeEntities, whatsappFrom, normalizePhone, parseMoney, isRentText, countryOf, canonType, siteRow } from './kit.js';

const CANON = new Set(['loteamiento', 'terreno', 'dúplex', 'departamento', 'depósito', 'oficina', 'local comercial', 'edificio', 'campo', 'condominio', 'casa']);
// first label that maps to a known property type; hectares in a title → campo
function pickType(cands, title) {
  for (const c of cands) if (c && CANON.has(canonType(c))) return c;
  if (/hect[a\u00e1]reas?\b|\b\d+\s*has?\b/i.test(title || '')) return 'campo';
  return cands.find(Boolean) || null;
}

const cache = new Map();
const TTL = 10 * 60 * 1000;
const base = (c) => String(c.base_url || '').replace(/\/+$/, '');
const rx = (s, f = 'i') => { if (!s) return null; try { return new RegExp(s, f); } catch { return null; } };

async function wpIndex(config) {
  const out = [];
  const lf = rx(config.link_filter);
  for (let page = 1; page <= 100; page++) {
    let arr;
    try { arr = await fetchJson(`${base(config)}/wp-json/wp/v2/${config.rest_base}?_fields=id,link&orderby=id&order=asc&per_page=100&page=${page}`, { timeoutMs: 60000 }); }
    catch (e) { if (page > 1 && e.status === 400) break; throw e; }
    if (!Array.isArray(arr) || !arr.length) break;
    for (const x of arr) if (!lf || lf.test(x.link)) out.push({ id: x.id, link: x.link });
    if (arr.length < 100) break;
  }
  return out;
}
async function sitemapIndex(config) {
  const xml = await fetchText(config.sitemap, { timeoutMs: 60000 });
  const f = rx(config.sitemap_filter);
  const home = base(config) + '/';
  const urls = [...new Set([...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1])))]
    .filter((u) => u !== home && !/\.(xml|jpe?g|png|webp)$/i.test(u) && (!f || f.test(u))).sort();
  return urls.map((u) => ({ id: null, link: u }));
}
async function index(config) {
  const key = JSON.stringify([config.base_url, config.rest_base, config.sitemap, config.link_filter, config.sitemap_filter]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.list;
  const list = config.index === 'sitemap' ? await sitemapIndex(config) : await wpIndex(config);
  cache.set(key, { t: Date.now(), list });
  return list;
}

function pageText(html) {
  const body = html.slice(Math.max(0, html.search(/<body/i)));
  return (stripHtml(body.replace(/<(footer|nav|form|select)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|div|li|h\d|span|td|th|dt|dd|label|section|article|a)>/gi, '$&\n')) || '')
    .split('\n').map((s) => s.trim()).filter(Boolean).join(' | ');
}
const meta = (h, p) => decodeEntities((h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, 'i')) || h.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, 'i')) || [])[1] || '') || null;
const BAD_IMG = /logo|icon|favicon|cropped-|banner|\/bg-|separate|no-image|placeholder|avatar|whatsapp-logo|\/elementor\/thumbs\/|-\d{2,4}x\d{2,4}\.(?:jpe?g|png|webp)$/i;
function pageImages(html, config) {
  let h = html;
  const s = rx(config.img_start), e = rx(config.img_end);
  if (s) { const i = h.search(s); if (i >= 0) h = h.slice(i); }
  if (e) { const j = h.search(e); if (j > 0) h = h.slice(0, j); }
  const host = new URL(base(config)).host.replace(/^www\./, '');
  const ex = rx(config.img_exclude);
  const urls = [...h.matchAll(/https?:\/\/[^"'\s()<>,]+?\/wp-content\/uploads\/[^"'\s()<>,]+?\.(?:jpe?g|png|webp)/gi)].map((m) => m[0].replace(/\\\//g, '/'))
    .filter((u) => u.replace(/^https?:\/\/(www\.)?/, '').startsWith(host) && !BAD_IMG.test(u) && !(ex && ex.test(u)));
  return [...new Set(urls)];
}
// re values may be one regex or a list tried in order; group 1 is the value (re.phone: all groups joined)
const grab = (T, re, all = false) => {
  for (const one of [].concat(re || [])) {
    const r = rx(one); const m = r && T.match(r);
    if (m) { const v = (all ? m.slice(1).filter(Boolean).join(' ') : m[1] || '').trim(); if (v) return v; }
  }
  return null;
};

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const win = list.slice(skip, skip + top);
  const recs = new Map();
  if (config.index !== 'sitemap' && win.length) {
    for (let i = 0; i < win.length; i += 50) {
      const ids = win.slice(i, i + 50).map((x) => x.id);
      try {
        const arr = await fetchJson(`${base(config)}/wp-json/wp/v2/${config.rest_base}?include=${ids.join(',')}&per_page=50&_embed=wp:term`, { timeoutMs: 90000 });
        for (const r of arr || []) recs.set(r.id, r);
      } catch { /* page-only fields */ }
    }
  }
  const items = await pool(win, 3, async (x) => {
    let html = '';
    try { html = await fetchText(x.link); } catch (e) { if (!recs.get(x.id)) return null; }
    const rec = recs.get(x.id) || null;
    const skip = rx(config.skip_title);   // e.g. sold-out projects the site still lists ("VENDIDO 100%")
    if (skip && skip.test(stripHtml(rec?.title?.rendered) || (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '')) return null;
    return { link: x.link, id: x.id, rec, html };
  });
  return { total: list.length, items: items.filter(Boolean) };
}

// Paraguay's departments: when a site files "San Estanislao, San Pedro" or "Alto Parana | San Alfredo",
// the department goes to province and the other name is the city.
const DEPTS = new Set(['concepcion', 'san pedro', 'cordillera', 'guaira', 'caaguazu', 'caazapa', 'itapua', 'misiones', 'paraguari', 'alto parana', 'central', 'neembucu', 'amambay', 'canindeyu', 'presidente hayes', 'boqueron', 'alto paraguay', 'region oriental', 'region occidental', 'paraguay']);
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function placeOf(names) {
  const list = [...new Set(names.map((s) => String(s || '').trim()).filter(Boolean))];
  if (!list.length) return { city: null };
  const nb = list.filter((s) => /^(barrio|b°|bº)\s/i.test(s));
  const rest = list.filter((s) => !nb.includes(s));
  const cities = rest.filter((s) => !DEPTS.has(fold(s)));
  const depts = rest.filter((s) => DEPTS.has(fold(s)));
  const city = cities[0] || (depts.length === 1 ? depts[0] : depts[depts.length - 1]) || null;
  const out = { city };
  const prov = depts.find((d) => d !== city && !/paraguay|regi/i.test(d));
  if (prov) out.province = prov;
  if (nb.length) out.neighborhood = nb[0];
  return out;
}

function termsOf(rec) {
  const by = {};
  for (const g of rec?._embedded?.['wp:term'] || []) for (const t of g || []) if (t?.taxonomy) (by[t.taxonomy] ||= []).push(decodeEntities(t.name));
  return by;
}

function mapListing(it, ctx) {
  const config = ctx.config || {};
  const C = countryOf(config);
  const { rec, html } = it;
  const T = html ? pageText(html) : '';
  const re = config.re || {};
  const tax = termsOf(rec);
  const t1 = (k) => (config[k] && tax[config[k]]?.length ? tax[config[k]].join(', ') : null);
  const ts = rx(config.title_strip);
  let title = stripHtml(rec?.title?.rendered) || meta(html, 'og:title') || stripHtml((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]) || null;
  if (title && ts) title = title.replace(ts, '').trim();
  const id = it.id || rec?.id || (html.match(/postid-(\d+)/) || [])[1] || it.link.replace(/\/+$/, '').split('/').pop();

  // RealHomes theme keeps the fields in property_meta
  const rh = rec?.property_meta && Object.keys(rec.property_meta).some((k) => k.startsWith('REAL_HOMES_')) ? rec.property_meta : null;
  const rv = (k) => { const v = rh?.[`REAL_HOMES_${k}`]; return Array.isArray(v) && typeof v[0] !== 'object' ? v[0] : v; };

  let priceText = grab(T, re.price);
  let price = null, currency = null;
  if (rh && rv('property_price')) { price = num(rv('property_price')); currency = parseMoney(`${rv('property_price_prefix') || ''} 1 ${rv('property_price_postfix') || ''}`, C.currency).currency; priceText = `${rv('property_price_prefix') || ''} ${rv('property_price')} ${rv('property_price_postfix') || ''}`.trim(); }
  else if (priceText) ({ price, currency } = parseMoney(priceText, C.currency));
  if (price && !currency) currency = C.currency;

  const opText = t1('op_tax') || grab(T, re.op) || '';
  const listingType = config.default_op === 'rent' ? 'rent' : config.default_op === 'sale' && !opText ? 'sale' : (isRentText(opText) || (!opText && isRentText(title)) ? 'rent' : 'sale');
  let desc = grab(T, re.desc) || stripHtml(rec?.content?.rendered) || meta(html, 'og:description') || meta(html, 'description');
  if (desc) desc = desc.replace(/\s*\|\s*/g, '\n');
  if (price && listingType === 'sale' && config.cuota_as_no_price) {
    const usd = currency === 'USD' ? price : price / (Number(ctx.pygPerUsd) || 7300);
    if (usd < 5000) { desc = [`Cuotas desde ${priceText}`, desc].filter(Boolean).join('\n'); price = null; currency = null; }
  }
  const area = (s) => { const n = num(s); return n && /\bha\b|hect/i.test(String(s)) ? Math.round(n * 10000) : n; };

  let images = [];
  if (rh) {
    const arr = [].concat(rh.REAL_HOMES_property_images || []);
    images = arr.map((o) => (o && typeof o === 'object' && o.file ? `${base(config)}/wp-content/uploads/${o.file}` : null)).filter(Boolean).filter((u) => !BAD_IMG.test(u));
  }
  if (html && config.page_images !== false) for (const u of pageImages(html, config)) if (!images.includes(u)) images.push(u);
  if (!images.length && html && config.og_image !== false) { const og = meta(html, 'og:image'); if (og && !BAD_IMG.test(og)) images.push(og); }

  let lat = null, lng = null;
  if (rh) { const loc = rh.REAL_HOMES_property_location; const o = Array.isArray(loc) ? loc[0] : loc; if (o && typeof o === 'object') { lat = o.latitude; lng = o.longitude; } else if (typeof o === 'string') [lat, lng] = o.split(','); }

  const phone = (config.use_page_phone === false ? null : whatsappFrom(html, C.prefix)) || normalizePhone(grab(T, re.phone, true), C.prefix);
  const ld = (() => { try { const m = html.match(/"articleSection"\s*:\s*(\[[^\]]*\]|"[^"]*")/); return m ? [].concat(JSON.parse(m[1])).join(', ') : null; } catch { return null; } })();
  const place = placeOf([...(config.city_tax ? tax[config.city_tax] || [] : []), ...String(grab(T, re.city) || (config.city_from_ld ? ld : '') || '').split(/\s*[,|]\s*/)]);
  const f = {
    id,
    url: it.link,
    title,
    description: desc,
    price,
    currency,
    listingType,
    propertyType: pickType([t1('type_tax'), grab(T, re.type), title, config.default_type], title),
    bedrooms: (rh && num(rv('property_bedrooms'))) || num(grab(T, re.beds)),
    bathrooms: (rh && num(rv('property_bathrooms'))) || num(grab(T, re.baths)),
    parking: (rh && num(rv('property_garage'))) || num(grab(T, re.parking)),
    coveredArea: (rh && num(rv('property_size'))) || area(grab(T, re.area)),
    landArea: (rh && num(rv('property_lot_size'))) || area(grab(T, re.land)),
    city: place.city,
    province: place.province || null,
    neighborhood: t1('zone_tax') || grab(T, re.zone) || place.neighborhood || null,
    address: (rh && rv('property_address')) || grab(T, re.address) || null,
    lat, lng,
    phone,
    images,
    extra: { wp_id: rec?.id || null, price_text: priceText || null, op_text: opText || null },
  };
  if (f.city && /\|/.test(f.city)) f.city = f.city.split('|').pop().trim();
  return siteRow(f, ctx);
}

export default { fetchPage, mapListing };
