// Generic, config-driven HTML adapter for agency / developer websites without an API (batch py2, 2026-12-01).
// One engine, one config per site. Every regex in the config is a plain string (compiled with flags 'i').
//
// config.index — how the catalogue is enumerated (always a STABLE order; detail pages fetched only for the window):
//   { sitemaps: [url…] }                       → <loc> URLs of the sitemap(s) (sitemap indexes are followed)
//   { pages: [url with {page}…], page_start, max_pages } → listing pages fetched until one adds no new link
//   { lists: [url…] }                          → listing pages without pagination
//   { urls: [url…] }                           → a fixed list (one-page project sites, project pages)
//   + link_re (which links / <loc>s are listing pages), exclude_re, order: 'sort' (default) | 'site' | 'id'
// config.id_re      regex on the listing URL, group 1 = external id (default: last path segment)
// config.start_re / cut_re   the detail HTML is cut to [first start_re match, first cut_re match) before parsing
//                   (drops headers, "similar listings", footers so their prices / photos never leak in)
// config.re         { field: regex on the page TEXT (one line per block, '\n' separated), group 1 = value }
// config.hre        { field: regex on the page HTML, group 1 = value (HTML stripped) }
//   fields: title, price, op, type, beds, baths, parking, area, land, city, nb, address, desc, code, phone,
//           lat, lng, agent
// config.skip_re    regex on the text: listing dropped when it matches (e.g. VENDIDO)
// config.img_re     regex an image URL must match (default: same-site jpg/jpeg/png/webp)
// config.img_exclude_re, config.img_strip_size (WordPress "-300x200" suffix → full size), config.img_rewrite [[from,to]]
// config.lang_url   GET once (redirect: manual) and send back its cookies (e.g. a /locale/es language switch)
// config.default_type / default_op ('sale'|'rent') / default_city / title_strip_re / beds_max_null (hotels)
import { siteRow, fetchText, pool, stripHtml, decodeEntities, parseMoney, num, isRentText, normalizePhone, whatsappFrom, countryOf, UA } from './kit.js';

const RX = (s, f = 'i') => (s ? new RegExp(s, f) : null);
const uniq = (a) => [...new Set(a.filter(Boolean))];

// Paraguay cities (most frequent first) — used only when the page gives no labelled city.
// Names that are also common words / project names (Altos, Pilar, Trinidad, Bella Vista…) are left out on purpose;
// config.cities adds site-specific ones, config.no_city_detect keeps config.default_city.
const PY_CITIES = ['Nueva Asunción', 'Asunción', 'Ciudad del Este', 'Encarnación', 'San Lorenzo', 'Luque', 'Lambaré', 'Fernando de la Mora', 'Mariano Roque Alonso',
  'Limpio', 'Capiatá', 'Ñemby', 'Villa Elisa', 'San Antonio', 'Itauguá', 'Areguá', 'Ypacaraí', 'San Bernardino', 'Caacupé',
  'Hernandarias', 'Minga Guazú', 'Presidente Franco', 'Cambyretá', 'Pedro Juan Caballero', 'Coronel Oviedo', 'Villarrica', 'Concepción',
  'Paraguarí', 'Santa Rita', 'Filadelfia', 'Guarambaré', 'Villeta', 'Emboscada', 'Hohenau',
  'Salto del Guairá', 'Caaguazú', 'Santaní', 'Loma Pytã', 'San Juan del Paraná', 'Carmen del Paraná',
  'Capitán Miranda', 'Coronel Bogado', 'Mayor Otaño', 'Edelira', 'J. Augusto Saldívar', 'Itapé', 'Tobatí', 'Piribebuy', 'Eusebio Ayala', 'Atyrá',
  'Ypané', 'Mbocayaty', 'Juan León Mallorquín', 'Puerto Casado', 'Ayolas', 'San Ignacio', 'Itacurubí', 'Benjamín Aceval', 'Villa Hayes', 'Loma Grande'];
const deb = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function cityIn(...texts) {
  for (const t of texts) {
    const d = deb(t);
    if (!d) continue;
    for (const c of PY_CITIES) if (new RegExp(`(^|[^a-z])${deb(c)}([^a-z]|$)`).test(d)) return c;
    if (/(^|[^a-z])cde([^a-z]|$)/.test(d)) return 'Ciudad del Este';
  }
  return null;
}

function pageText(html) {
  return decodeEntities(decodeEntities(String(html || '')
    .replace(/<(script|style|svg|noscript|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d|tr|td|th|dt|dd|span|a|label|button|section|article|header|footer|ul|ol|figure|figcaption|strong|b)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')))
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((s) => s.trim()).filter((s) => s && s !== '-->' && s !== '<!--').join('\n');
}
const meta = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i'))
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i'));
  return m ? decodeEntities(m[1]).trim() : null;
};

// every image-looking URL in the HTML (src, data-*, srcset, href, url(), JSON strings), absolute
function imageUrls(html, base) {
  const out = [];
  const add = (u) => {
    if (!u) return;
    u = decodeEntities(String(u).trim().replace(/\\\//g, '/')).replace(/^['"]|['"]$/g, '');
    if (!u || /^data:/i.test(u)) return;
    try { out.push(new URL(u, base).href); } catch { /* ignore */ }
  };
  for (const m of html.matchAll(/\s(?:src|data-src|data-lazy-src|data-original|data-bg|data-image|data-full|data-large|data-zoom-image|data-img|href|content|poster)\s*=\s*["']([^"']+?\.(?:jpe?g|png|webp|avif)(?:\?[^"']*)?)["']/gi)) add(m[1]);
  for (const m of html.matchAll(/\s(?:srcset|data-srcset)\s*=\s*["']([^"']+)["']/gi)) {
    const parts = m[1].split(',').map((p) => p.trim().split(/\s+/)).filter((p) => p[0]);
    parts.sort((a, b) => (parseInt(b[1], 10) || 0) - (parseInt(a[1], 10) || 0));
    if (parts[0]) add(parts[0][0]);
  }
  for (const m of html.matchAll(/url\(\s*(['"]?)([^'")]+?\.(?:jpe?g|png|webp|avif)(?:\?[^'")]*)?)\1\s*\)/gi)) add(m[2]);
  for (const m of html.matchAll(/["'](https?:(?:\\?\/){2}[^"'\s<>]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'\s<>]*)?)["']/gi)) add(m[1]);
  return out;
}
const BAD_IMG = /(logo|icon|favicon|sprite|avatar|whats|wsp|flag|bandera|placeholder|sin-foto|no-image|noimage|loader|spinner|marker|pin\.|mapa?[-_.]|banner-|btn|boton|arrow|flecha|facebook|instagram|twitter|youtube|tiktok|linkedin|gravatar|qr[-_.]|emoji)/i;

function cleanImages(urls, config, pageUrl) {
  const host = (() => { try { return new URL(pageUrl).host.replace(/^www\./, ''); } catch { return ''; } })();
  const pid = config.id_re ? (pageUrl.match(RX(config.id_re)) || [])[1] : null;
  const inc = RX(config.img_re && pid ? config.img_re.split('{id}').join(pid) : config.img_re);
  const exc = RX(config.img_exclude_re);
  let list = urls.filter((u) => {
    if (inc) { if (!inc.test(u)) return false; } else {
      let h = ''; try { h = new URL(u).host.replace(/^www\./, ''); } catch { return false; }
      if (h !== host) return false;
      if (!/\.(jpe?g|png|webp|avif)(\?|$)/i.test(u)) return false;
    }
    if (exc && exc.test(u)) return false;
    if (!config.img_allow_bad && BAD_IMG.test(u.split('/').slice(-1)[0])) return false;
    return true;
  });
  if (config.img_strip_size) list = list.map((u) => u.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|avif)(?:\?|$))/i, '').replace(/-scaled(?=\.(?:jpe?g|png|webp)(?:\?|$))/i, '-scaled'));
  for (const [from, to] of config.img_rewrite || []) list = list.map((u) => u.replace(new RegExp(from, 'i'), to));
  return uniq(list);
}

// ───────────────────────────── index ─────────────────────────────
const cookieJar = new Map();
async function cookiesFor(config) {
  if (!config.lang_url) return null;
  if (cookieJar.has(config.lang_url)) return cookieJar.get(config.lang_url);
  let c = null;
  try {
    const res = await fetch(config.lang_url, { redirect: 'manual', headers: { 'User-Agent': config.ua || UA }, signal: AbortSignal.timeout(25000) });
    const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
    c = set.map((s) => s.split(';')[0]).join('; ') || null;
  } catch { c = null; }
  cookieJar.set(config.lang_url, c);
  return c;
}
async function get(url, config) {
  const headers = {};
  if (config.ua) headers['User-Agent'] = config.ua;
  const ck = await cookiesFor(config);
  if (ck) headers.Cookie = ck;
  return fetchText(url, { headers, timeoutMs: 40000 });
}

function linksIn(html, base) {
  const out = [];
  for (const m of html.matchAll(/\shref\s*=\s*["']([^"'#]+)["']/gi)) {
    try { const u = new URL(decodeEntities(m[1]).trim(), base); u.hash = ''; out.push(u.href); } catch { /* ignore */ }
  }
  for (const m of html.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) out.push(decodeEntities(m[1]));
  return out;
}

async function index(config) {
  const ix = config.index || {};
  const linkRe = RX(ix.link_re);
  const excRe = RX(ix.exclude_re);
  const keep = (u) => (!linkRe || linkRe.test(u)) && !(excRe && excRe.test(u));
  const clean = (u) => { try { const x = new URL(u); x.hash = ''; if (ix.strip_query) x.search = ''; return x.href; } catch { return u; } };
  const norm = (u) => clean(u).replace(/\/$/, '');        // dedupe key (with / without trailing slash)
  const found = [];                                        // URLs as the site links them (no needless redirects)
  const seen = new Set();
  const push = (u) => { const n = norm(u); if (!seen.has(n) && keep(n + (ix.trailing_slash ? '/' : ''))) { seen.add(n); found.push(clean(u)); return true; } return false; };

  if (ix.urls) for (const u of ix.urls) { const n = norm(u); if (!seen.has(n)) { seen.add(n); found.push(clean(u)); } }
  if (ix.sitemaps) {
    const queue = [...ix.sitemaps]; const done = new Set();
    while (queue.length && done.size < 30) {
      const sm = queue.shift(); if (done.has(sm)) continue; done.add(sm);
      let xml; try { xml = await get(sm, config); } catch { continue; }
      for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
        const u = decodeEntities(m[1]);
        if (/<sitemapindex/i.test(xml) || /sitemap[^/]*\.xml(\?|$)/i.test(u)) { if (!ix.sitemap_re || RX(ix.sitemap_re).test(u)) queue.push(u); } else push(u);
      }
    }
  }
  for (const l of ix.lists || []) {
    let html; try { html = await get(l, config); } catch { continue; }
    for (const u of linksIn(html, l)) push(u);
  }
  for (const tpl of ix.pages || []) {
    const start = ix.page_start ?? 1;
    for (let p = start; p < start + (ix.max_pages || 40); p++) {
      let html; try { html = await get(tpl.replace('{page}', String(p)), config); } catch { break; }
      let added = 0;
      for (const u of linksIn(html, tpl)) if (push(u)) added++;
      if (!added) break;
    }
  }
  let list = found;
  const idRe = RX(config.id_re);
  if ((ix.order || 'sort') === 'sort') list = [...found].sort();
  else if (ix.order === 'id' && idRe) list = [...found].sort((a, b) => Number((a.match(idRe) || [])[1]) - Number((b.match(idRe) || [])[1]));
  return list;
}

// ───────────────────────────── detail ─────────────────────────────
function cutHtml(html, config) {
  let h = html;
  const s = RX(config.start_re);
  if (s) { const m = h.match(s); if (m) h = h.slice(m.index); }
  const c = RX(config.cut_re);
  if (c) { const m = h.slice(200).match(c); if (m) h = h.slice(0, m.index + 200); }
  return h;
}

async function detail(url, config) {
  let full;
  try { full = await get(url, config); } catch { return null; }
  const html = cutHtml(full, config);
  const text = pageText(html);
  const fullText = pageText(full);
  if (config.skip_re && RX(config.skip_re).test(text)) return null;
  const re = config.re || {}, hre = config.hre || {};
  const pick = (k) => {
    for (const r of [].concat(re[k] || [])) { const m = text.match(RX(r)); if (m && (m[1] ?? m[0])) return (m[1] ?? m[0]).trim(); }
    for (const r of [].concat(hre[k] || [])) { const m = full.match(RX(r)); if (m && (m[1] ?? m[0])) return stripHtml(m[1] ?? m[0]); }
    return null;
  };
  // JSON-LD (Product / RealEstateListing / Residence …)
  const ld = [];
  for (const m of full.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1].trim()); (Array.isArray(j) ? j : j['@graph'] || [j]).forEach((x) => ld.push(x)); } catch { /* ignore */ }
  }
  const ldMain = ld.find((x) => /product|realestate|residence|house|apartment|offer|place|accommodation/i.test([].concat(x['@type'] || []).join(','))) || null;
  const ldImgs = ldMain ? [].concat(ldMain.image || ldMain.photo || []).map((i) => (typeof i === 'string' ? i : i?.url || i?.contentUrl)).filter(Boolean) : [];

  const tTag = stripHtml((full.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const tH1 = stripHtml((full.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
  let title = pick('title') || (config.title_source === 'title' ? tTag : config.title_source === 'h1' ? tH1 : null)
    || meta(full, 'og:title') || tH1 || tTag;
  if (title) title = title.replace(/\s+/g, ' ').trim();
  if (title && config.title_strip_re) title = title.replace(RX(config.title_strip_re), '').trim();
  // sites whose pages carry no usable name: config.title_map { "<last path segment>": "Name" }
  const seg = (() => { try { return new URL(url).pathname.split('/').filter(Boolean).pop() || ''; } catch { return ''; } })();
  if (config.title_map && config.title_map[seg]) title = config.title_map[seg];
  const desc = pick('desc') || (ldMain?.description ? String(ldMain.description) : null) || meta(full, 'og:description') || meta(full, 'description');

  let lat = pick('lat'), lng = pick('lng');
  if (!config.no_geo && (lat == null || lng == null)) {
    const g = full.match(/[?&;](?:q|ll|center|query)=(-\d{1,2}\.\d{4,}),\s*(-\d{1,3}\.\d{4,})/)
      || full.match(/\blat(?:itude)?["']?\s*[:=]\s*["']?(-\d{1,2}\.\d{4,})["']?[\s\S]{0,80}?\b(?:lng|lon|long|longitude)["']?\s*[:=]\s*["']?(-\d{1,3}\.\d{4,})/i)
      || full.match(/LatLng\(\s*(-\d{1,2}\.\d{4,})\s*,\s*(-\d{1,3}\.\d{4,})\s*\)/)
      || full.match(/data-lat(?:itude)?=["'](-\d{1,2}\.\d{4,})["'][^>]*data-(?:lng|lon|longitude)=["'](-\d{1,3}\.\d{4,})["']/i);
    if (g) { lat = g[1]; lng = g[2]; }
  }
  const imgsAll = uniq([...(config.no_og_image ? [] : [meta(full, 'og:image')]), ...ldImgs, ...imageUrls(html, url)]);
  return {
    url,
    title, desc,
    text: text.slice(0, 20000),
    price: pick('price'), op: pick('op'), type: pick('type'),
    beds: pick('beds'), baths: pick('baths'), parking: pick('parking'),
    area: pick('area'), land: pick('land'),
    city: pick('city'), nb: pick('nb'), address: pick('address'),
    code: pick('code'), agent: pick('agent'),
    phone: pick('phone') || whatsappFrom(html, countryOf(config).prefix) || whatsappFrom(full, countryOf(config).prefix),
    lat, lng,
    images: cleanImages(imgsAll, config, url),
    _ft: config.city_from_full ? fullText.slice(0, 4000) : null,
  };
}

// English / Portuguese type words → Spanish (kit.canonType speaks Spanish)
function typeEs(s) {
  if (!s) return s;
  const d = deb(s);
  const map = [[/^area$|^superficie$/, 'terreno'], [/\bapartments?\b|\bflats?\b|\bcondos?\b/, 'departamento'], [/penthouse/, 'departamento'], [/\bhouses?\b|\bhomes?\b|\bcasas?\b|sobrado|residenc/, 'casa'],
    [/ch[aá]cara|chacara/, 'quinta'], [/fazenda|estancia|farm|ranch/, 'campo'], [/\bland\b|\blot\b|lote|terreno|\bplot\b/, 'terreno'],
    [/office|sala comercial|escritorio/, 'oficina'], [/warehouse|galpao|deposito|galpon/, 'depósito'], [/hotel|hospedagem|posada|pousada/, 'hotel'],
    [/commercial|comercio|store|shop|local/, 'local comercial'], [/building|predio|edificio/, 'edificio'], [/duplex/, 'dúplex']];
  for (const [re, v] of map) if (re.test(d)) return v;
  return s;
}
const firstNum = (s) => { if (s == null) return null; const m = String(s).match(/\d[\d.,]*/); return m ? num(m[0].replace(/[.,]$/, '')) : null; };
function area(s) {
  if (s == null) return null;
  const m = String(s).match(/\d[\d.,]*/); if (!m) return null;
  let t = m[0].replace(/[.,]$/, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');      // 1.620 → 1620
  else t = t.replace(',', '.');                                           // 44,5 → 44.5
  let n = Number(t);
  if (/hect[áa]reas?|\bhas?\b|\bhect\b/i.test(String(s).slice(m.index + m[0].length, m.index + m[0].length + 14))) n = Math.round(n * 10000);
  return Number.isFinite(n) && n > 0 ? n : null;
}
// a canonical type named in a title ("Casa en …", "Dpto. 2 dorm.") — null when the title names none
const TITLE_TYPE = /(departamento|dpto|depto|apartamento|monoambiente|penthouse|d[úu]plex|casa|chalet|residencia|terreno|lote|hect[áa]reas?|quinta|chacra|campo|estancia|local comercial|local|sal[óo]n comercial|oficina|galp[óo]n|dep[óo]sito|edificio|hotel)/i;
function titleType(title) {
  const m = String(title || '').match(TITLE_TYPE);
  if (!m) return null;
  const w = m[1].toLowerCase();
  if (/^hect/.test(w)) return 'terreno';
  if (/^dpto|^depto/.test(w)) return 'departamento';
  return w;
}

export default {
  async fetchPage(config, filters, skip = 0, top = 50) {
    const all = await index(config);
    const win = all.slice(skip, skip + top);
    const items = (await pool(win, Math.min(3, config.concurrency || 3), (u) => detail(u, config))).filter(Boolean);
    return { total: all.length, items };
  },
  mapListing(it, { source, config, pygPerUsd }) {
    const C = countryOf(config);
    const idRe = RX(config.id_re);
    let id = (idRe && (it.url.match(idRe) || [])[1]) || null;
    if (!id && config.id_from_code && it.code) id = it.code;
    if (!id) { try { id = decodeURIComponent(new URL(it.url).pathname).split('/').filter(Boolean).pop() || new URL(it.url).host; } catch { id = it.url; } }
    id = String(id).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 90);

    let { price, currency } = parseMoney(it.price, C.currency);
    // some CRMs store a dollar amount under a Gs. label ("Gs. 120000" for US$ 120.000)
    if (config.pyg_small_is_usd && currency === 'PYG' && price && price < 1000000) currency = 'USD';
    const opText = `${it.op || ''}`;
    const listingType = /alquil|rent|arriendo|aluguel|loca[cç]/i.test(opText) && !/venta|venda|sale|sell/i.test(opText.split(/[\n,·|/]/)[0]) ? 'rent'
      : /venta|venda|sale|sell/i.test(opText) ? 'sale'
        : config.default_op || (isRentText(it.title) ? 'rent' : 'sale');
    const t = it.text || '';
    const beds = firstNum(it.beds) ?? firstNum((t.match(/(\d{1,2})\s*(?:dormitorios?|dorm\b|dorms?\.|habitaciones|suites?\b)/i) || [])[1]);
    const baths = firstNum(it.baths) ?? firstNum((t.match(/(\d{1,2})\s*baños?\b/i) || [])[1]);
    const ptypeRaw = (config.type_from_title && titleType(it.title)) || typeEs(it.type) || titleType(it.title) || config.default_type || null;
    if (it.city && (/consultar|confirmar|^n\/?a$|^-+$|ubicaci[óo]n/i.test(it.city) || it.city.length > 60)) it.city = null;
    const extra = config.cities || [];
    const cityX = (...xs) => cityIn(...xs) || xs.map((x) => extra.find((c) => deb(x).includes(deb(c)))).find(Boolean) || null;
    const city = (it.city && cityX(it.city)) || it.city
      || (config.no_city_detect ? null : cityX(it.address, it.nb, it.title, t.slice(0, 1500), it._ft)) || config.default_city || null;
    const bigBeds = beds != null && beds > 10 && config.beds_max_null;
    return siteRow({
      id,
      url: it.url,
      title: it.title,
      description: it.desc,
      price, currency,
      listingType,
      propertyType: ptypeRaw,
      bedrooms: bigBeds ? null : beds,
      bathrooms: bigBeds ? null : baths,
      parking: firstNum(it.parking),
      coveredArea: area(it.area),
      landArea: area(it.land),
      city: city ? city.replace(/\s+/g, ' ').trim() : null,
      neighborhood: it.nb || null,
      address: it.address || null,
      lat: it.lat, lng: it.lng,
      phone: normalizePhone(it.phone, C.prefix) || null,
      contactName: it.agent ? `${it.agent} · ${config.contact_name || source.name}` : null,
      images: it.images,
      extra: { code: it.code || null, op_text: it.op || null, type_text: it.type || null, price_text: it.price || null },
    }, { source, config, pygPerUsd });
  },
};
