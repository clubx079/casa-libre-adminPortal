// Venezuela agency sites — shared core + generic adapter (site_ve_core), 2026-12-01.
// Ported from the Dec 1 CSV scrape (L:/wasi-scrape/tools/generic.mjs): the site's own index
// (WP REST / WooCommerce Store API / sitemap / listing pages) in a stable order, then each
// listing's detail page parsed from JSON-LD, OpenGraph and labelled text ("Habitaciones: 3").
// Other ve_*.js adapters import the helpers below. Plain HTTP only, no keys, no geocoding.
//
// config (scrape_sources.config) — every regex is a string (JS syntax, case-insensitive; [^]* = any text):
//   cc 've', base_url, platform, contact_name, contact_phone (agency WhatsApp fallback), default_city
//   index: { mode: 'wp', post_type, query?, min_id? }                 WP REST /wp-json/wp/v2/<post_type>, id order
//          { mode: 'wc' }                                            WooCommerce /wp-json/wc/store/v1/products
//          { mode: 'sitemap', sitemaps: [url…], match }              sitemap <loc> URLs matching `match`
//          { mode: 'crawl', page_url: '…{n}…' | pages: [url, '…{n}…'], first, step, max_pages, last_re?, match }
//          (+ id_re: listing id from the URL, several groups joined; sort: 'id' = numeric id order)
//   ua              short UA for servers that drop the full Chrome UA
//   no_detail       the index record already has the fields (no detail page fetch); content_images: photos
//                   from the WP content; rest_desc: description from the WP content
//   main            page part read for labelled text ("Habitaciones: 3"); pairs (+ pairs_area, pair_alias):
//                   regex with 2 groups (label, value) for the site's own field list
//   title_re / prefer_h1 / title_strip, desc_re, price_re, op_re, addr_re (+ addr_zone_only), phone_area
//                   (+ phone_text), id_html_re: where the page shows each field
//   title_loc       "Casa en Zulia, Maracaibo - Zona" titles; title_zone: "… en <zona>" titles
//   gallery (+ gallery_only, img_match, img_skip, img_strip, keep_size) or img_re (+ img_id_re): the photos
//   force_currency  'USD' when the site labels dollar prices "Bs"/a wrong shop currency; desc_price
//   agent_phones    { "Agent Name": "58…" } when listings name the agent but show no number
//   drop_re / drop_img_re  skip pages (demo listings, stock photos); bare_area: "120 m2" with no label
import { siteRow, UA as FULL_UA, pool, decodeEntities, deburr, normalizePhone, countryOf } from './kit.js';

export { siteRow, pool, decodeEntities, deburr, normalizePhone, countryOf };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastHit = new Map();

// body → text in the page's own charset (old static sites are ISO-8859-1 / windows-1252)
function decodeBody(buf, contentType) {
  let cs = (String(contentType || '').match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = new TextDecoder('latin1').decode(buf.slice(0, 4096));
    cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  cs = String(cs || 'utf-8').toLowerCase();
  if (/^(iso-8859-1|latin1|windows-1252|cp1252|us-ascii)$/.test(cs)) cs = 'windows-1252';
  try { return new TextDecoder(cs).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

// GET → { ok, status, text, headers, url }; polite per host (≥ gapMs), retries 429/5xx/network.
export async function http(url, { ua, headers = {}, tries = 3, timeoutMs = 30000, gapMs = 350, accept, method = 'GET', body } = {}) {
  let host = '';
  try { host = new URL(url).host; } catch { return { ok: false, status: 0, text: '', headers: {}, url }; }
  let last = { ok: false, status: 0, text: '', headers: {}, url };
  for (let a = 0; a < tries; a++) {
    const wait = (lastHit.get(host) || 0) + gapMs - Date.now();
    lastHit.set(host, Date.now() + Math.max(0, wait));
    if (wait > 0) await sleep(wait);
    try {
      const res = await fetch(url, {
        method, body, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': ua || FULL_UA, Accept: accept || 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'es-419,es;q=0.9,en;q=0.7', ...headers },
      });
      const text = decodeBody(new Uint8Array(await res.arrayBuffer()), res.headers.get('content-type'));
      last = { ok: res.ok, status: res.status, text, headers: Object.fromEntries(res.headers), url: res.url || url };
      if ((res.status === 429 || res.status >= 500) && a < tries - 1) { await sleep(1500 * (a + 1)); continue; }
      return last;
    } catch (e) {
      last = { ok: false, status: 0, text: '', headers: {}, url, error: String(e?.message || e) };
      if (a < tries - 1) await sleep(1200 * (a + 1));
    }
  }
  return last;
}
export async function getText(url, opts = {}) {
  const r = await http(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status || r.error} @ ${url}`);
  return r.text;
}
export async function getJson(url, opts = {}) {
  const r = await http(url, { accept: 'application/json', ...opts });
  let json = null;
  try { json = JSON.parse(r.text.replace(/^\uFEFF/, '')); } catch { /* not json */ }
  return { ...r, json };
}

// index cache (fetchPage is called window by window): key → { t, value }
const memo = new Map();
export async function cached(key, fn, ttlMs = 15 * 60000) {
  const c = memo.get(key);
  if (c && Date.now() - c.t < ttlMs) return c.value;
  const p = fn();
  memo.set(key, { t: Date.now(), value: p });
  try { return await p; } catch (e) { memo.delete(key); throw e; }
}

// ───────────── text helpers ─────────────
export const decode = (s) => decodeEntities(String(s ?? ''));
export const text = (html) => decode(String(html || '').replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
export const textBlock = (html) => decode(String(html || '').replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
export const uniq = (a) => [...new Set((a || []).filter(Boolean))];
export const abs = (h, base) => { try { const u = new URL(decode(h).trim(), base); u.hash = ''; return u.href; } catch { return null; } };
export const baseOf = (config) => String(config.base_url || '').replace(/\/+$/, '');

// "1.200.000" → 1200000, "65,62" → 65.62, "1,100" → 1100, "1.234,5" → 1234.5, "28500.00" → 28500
export function num(s) {
  if (s === null || s === undefined || s === '') return null;
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  let t = String(s).replace(/[^\d.,]/g, '');
  if (!t || !/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf('.'), lastCom = t.lastIndexOf(',');
  if (lastDot >= 0 && lastCom >= 0) {
    const dec = lastDot > lastCom ? '.' : ',';
    t = t.split(dec === '.' ? ',' : '.').join('').replace(dec, '.');
  } else if (lastDot >= 0 || lastCom >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const parts = t.split(sep);
    const thousands = parts.length > 2 || (parts[1].length === 3 && parts[0].length <= 3 && parts[0] !== '0');
    t = thousands ? parts.join('') : parts[0] + '.' + parts.slice(1).join('');
  }
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : null;
}
// first number in a text ("159,21 – 164,22 m²" → 159.21; "3 (+1 servicio)" → 3)
export const firstNum = (s) => { const m = String(s ?? '').match(/\d[\d.,]*/); return m ? num(m[0].replace(/[.,]$/, '')) : null; };
export const int = (s) => { const n = num(s); return n === null ? null : Math.round(n); };

// currency token → ISO (Venezuela: "$", "Ref.", "REF", "USD" are US dollars; "Bs" bolívares)
export function curOf(tok, cc = 've') {
  const t = deburr(tok).replace(/\s+/g, '');
  if (!t) return null;
  if (/^(u\$s|us\$|usd|u\$d|\$us|u\$|dolar|dolares|\$|ref\.?|ref\.?\$|\$ref|referencia)$/.test(t) || /usd|dolar|ref/.test(t)) return cc === 'uy' && t === '$' ? 'UYU' : 'USD';
  if (/^(ves|bs\.?s?\.?|bs\.?d\.?|bolivares|bs\.?f\.?)$/.test(t) || /^bs/.test(t)) return cc === 'bo' ? 'BOB' : 'VES';
  if (/^(eur|€|euros?)$/.test(t)) return 'EUR';
  if (/^(gs|pyg|₲)/.test(t)) return 'PYG';
  if (/^[a-z]{3}$/.test(t)) return t.toUpperCase();
  return null;
}

const CUR_TOK = 'U\\$S|US\\$|U\\$D|\\$US|USD|U\\$|Ref\\.?\\s?\\$?|REF\\.?|Bs\\.?\\s?S?\\.?|VES|EUR|€|\\$';
const NUM_TOK = '(?:\\d{1,3}(?:[.,\\s]\\d{3})+|\\d{3,})(?:[.,]\\d{1,2})?';
const PRE_RE = new RegExp(`(${CUR_TOK})\\s?\\/?\\s?(${NUM_TOK})(?!\\d|[.,]\\d)(?!\\s*(?:m²|m2|mts|metros|ha\\b|has\\b|hect|m\\b|%))`, 'gi');
const POST_RE = new RegExp(`(?<![\\d.,])(${NUM_TOK})\\s?(U\\$S|US\\$|USD|U\\$D|Bs\\.?|VES|EUR|€|\\$|REF)(?![a-z])`, 'gi');
// first price in a text ("US$ 325.000", "$ 120.000", "Ref. 5.000", "45.000 USD"); area numbers are not prices
export function findPrice(s, cc = 've') {
  const c = [];
  for (const m of String(s || '').matchAll(PRE_RE)) c.push({ i: m.index, text: m[0], value: num(m[2]), cur: curOf(m[1], cc) });
  for (const m of String(s || '').matchAll(POST_RE)) c.push({ i: m.index, text: m[0], value: num(m[1]), cur: curOf(m[2], cc) });
  return c.filter((x) => x.value && x.value >= 50).sort((a, b) => a.i - b.i)[0] || null;
}
// "Ref. 1.500" / "$ 45.000" / "Bs 900" / "Consultar" → { price, currency }
export function money(s, cc = 've') {
  const t = decode(s);
  if (!t || /consult|convenir|a tratar|llamar/i.test(t) && !/\d{3}/.test(t)) return { price: null, currency: null };
  const f = findPrice(t, cc);
  if (f) return { price: f.value, currency: f.cur || 'USD' };
  const n = firstNum(t);
  return n && n >= 50 ? { price: n, currency: null } : { price: null, currency: null };
}

export const isRent = (...t) => t.some((x) => /\b(alquiler|alquila|alquilo|arriendo|renta|rento|for rent|rent|arrendamiento|alquilar)\b/i.test(String(x || '')));
export const isSale = (...t) => t.some((x) => /\b(venta|vende|vendo|se vende|for sale|sale|comprar|vendemos)\b/i.test(String(x || '')));
// operation from (most reliable first) texts: 'rent' | 'sale' | null
export function opOf(...texts) {
  for (const t of texts) {
    if (!t) continue;
    const r = isRent(t), s = isSale(t);
    if (r && !s) return 'rent';
    if (s && !r) return 'sale';
    if (r && s) {
      const s0 = String(t).search(/\b(venta|vende|vendo|sale)\b/i), r0 = String(t).search(/\b(alquiler|alquila|alquilo|arriendo|renta|rent)\b/i);
      return r0 >= 0 && (s0 < 0 || r0 < s0) ? 'rent' : 'sale';
    }
  }
  return null;
}
const TYPES = ['penthouse', 'townhouse', 'town house', 'duplex', 'dúplex', 'apartamento', 'apartaestudio', 'departamento', 'casa', 'quinta', 'anexo', 'chalet', 'cabaña', 'terreno', 'parcela', 'lote', 'local comercial', 'local', 'oficina', 'consultorio', 'galpón', 'galpon', 'depósito', 'deposito', 'nave industrial', 'edificio', 'hotel', 'posada', 'finca', 'hacienda', 'granja', 'habitación', 'habitacion', 'fondo de comercio', 'estacionamiento', 'apto', 'cubículo', 'cubiculo', 'mansión', 'mansion', 'villa', 'ph', 'apartamentos', 'casas', 'terrenos', 'locales', 'oficinas', 'galpones', 'multicentro', 'centro comercial', 'comercial', 'industrial'];
const TYPE_AS = { 'mansión': 'casa', mansion: 'casa', villa: 'casa', ph: 'penthouse', apartamentos: 'apartamento', casas: 'casa', terrenos: 'terreno', locales: 'local comercial', oficinas: 'oficina', galpones: 'galpon', multicentro: 'local comercial', 'fondo de comercio': 'local comercial', 'centro comercial': 'local comercial', comercial: 'local comercial', industrial: 'galpon', 'town house': 'townhouse', anexo: 'apartamento', 'cubículo': 'oficina', cubiculo: 'oficina', 'habitación': 'habitacion' };
export function typeOf(...texts) {
  for (const t of texts) {
    if (!t) continue;
    const s = String(t).toLowerCase().replace(/[-_]/g, ' ');
    for (const w of TYPES) if (new RegExp(`(^|[^a-záéíóúñ])${w}(s|es)?([^a-záéíóúñ]|$)`, 'i').test(s)) return TYPE_AS[w] || w;
  }
  return null;
}

// ───────────── page extractors ─────────────
export function jsonLd(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1].trim()); out.push(...(Array.isArray(j) ? j : j['@graph'] ? j['@graph'] : [j])); } catch { /* skip */ }
  }
  const flat = [];
  const walk = (n, d = 0) => {
    if (!n || typeof n !== 'object' || d > 6) return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, d + 1)); return; }
    flat.push(n);
    for (const k of ['mainEntity', 'itemOffered', 'about', 'offers', 'containsPlace', '@graph']) if (n[k]) walk(n[k], d + 1);
  };
  walk(out);
  return flat;
}
export const ldType = (n) => [].concat(n?.['@type'] || []).join(',').toLowerCase();
export function metaTags(html) {
  const og = {};
  for (const m of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const k = (tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const v = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (!k || v === undefined) continue;
    if (k === 'og:image') (og[k] ||= []).push(decode(v)); else if (!(k in og)) og[k] = decode(v);
  }
  return og;
}
export const h1Of = (html) => text((String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
export const titleOf = (html) => text((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');

// "Label: value" pairs from page text (Spanish real-estate vocabulary)
export function labelMap(t) {
  const L = {};
  const grab = (key, re, pick = (m) => m[1]) => { if (L[key]) return; const m = t.match(re); if (m) L[key] = pick(m).trim(); };
  const N = '(\\d{1,4}(?:[.,]\\d{1,3})*)';
  const W = {
    bedrooms: '(?:dormitorios?|habitaci[oó]n(?:es)?|cuartos|dorm\\.?|hab\\.?|bedrooms?|rec[aá]maras?)',
    bathrooms: '(?:baños?|banos?|bathrooms?)',
    parking: '(?:garajes?|cocheras?|estacionamientos?|puestos? de estacionamiento|parqueos?|garage|parking)',
  };
  for (const [k, w] of Object.entries(W)) {
    grab(k, new RegExp(`${w}(?:\\s*completos?)?\\s*:\\s*(\\d{1,2})\\b`, 'i'));                       // "Habitaciones: 3"
    grab(k, new RegExp(`\\b(\\d{1,2})\\s*${w}`, 'i'));                                                // "3 habitaciones"
    grab(k, new RegExp(`${w}\\s*-?\\s*(\\d{1,2})\\b(?!\\s*(?:m2|m²|mts|metros|[.,]\\d))`, 'i'));     // "Habitaciones 3"
  }
  grab('area', new RegExp(`(?:área construida|area construida|área de construcci[oó]n|area de construcci[oó]n|construcci[oó]n|metros construidos|superficie construida|área total|area total|superficie|tamaño de la propiedad|área|area|metraje|tamaño)\\s*[:\\-]?\\s*${N}\\s*(?:m²|m2|mts2?|metros|mt2|m\\b)`, 'i'));
  grab('area', new RegExp(`${N}\\s*(?:m²|m2|mts2?|mt2)\\s*(?:construidos|de construcci[oó]n|totales|[áa]rea (?:total|construida|[úu]til))`, 'i'));
  grab('land', new RegExp(`(?:terreno|área de terreno|area de terreno|área del terreno|superficie del terreno|parcela)\\s*[:\\-]?\\s*${N}\\s*(m²|m2|mts2?|metros|mt2|ha|has|hect[aá]reas|m\\b)`, 'i'), (m) => `${m[1]} ${m[2]}`);
  grab('land', new RegExp(`${N}\\s*(m²|m2|mts2?|ha|hect[aá]reas)\\s*(?:de terreno|terreno)`, 'i'), (m) => `${m[1]} ${m[2]}`);
  grab('ref', /\b(?:c[oó]digo(?: de (?:propiedad|inmueble))?|referencia|ref\b\.?|id propiedad|cod\b\.?)\s*[:#.]?\s*([A-Z0-9\-_/]*\d[A-Z0-9\-_/]*)/i);
  grab('type', /(?:tipo de (?:inmueble|propiedad)|tipo)\s*[:\-]?\s*([A-Za-zÁÉÍÓÚáéíóúñÑ ]{3,30}?)(?=\s+(?:tipo|ubicaci|zona|barrio|ciudad|operaci|estado|precio|dormit|habitac|baños|área|superficie|$))/i);
  grab('operation', /(?:tipo de (?:negocio|operaci[oó]n)|operaci[oó]n|negocio|transacci[oó]n|estatus|status)\s*[:\-]?\s*(venta y alquiler|venta|alquiler|renta|arriendo|for sale|for rent)/i);
  grab('city', /(?:[Cc]iudad|[Mm]unicipio|[Ll]ocalidad|[Cc]ity)\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ .'\-]{3,40}?)(?=\s+[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|\s{2}|$)/);
  grab('zone', /(?:[Uu]rbanizaci[oó]n|[Uu]rb.|[Ss]ector|[Zz]ona|[Bb]arrio|[Nn]eighborhood)\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ0-9 .'\-]{3,40}?)(?=\s+[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|\s{2}|$)/);
  grab('state', /(?:[Ee]stado|[Ss]tate)\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ .'\-]{3,30}?)(?=\s+[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|\s{2}|$)/);
  return L;
}
export function landM2(v) {
  if (!v) return null;
  const n = num(String(v).split(' ')[0]);
  if (n === null) return null;
  return /\b(ha|has|hect)/i.test(v) ? Math.round(n * 10000) : n;
}

const IMG_BAD = /logo|icon|favicon|avatar|sprite|placeholder|no-?image|no-?photo|flag|marker|loader|loading|whatsapp[-_]?(?:icon|logo|btn|button|float)|wa[-_]icon|facebook|instagram|twitter|linkedin|youtube|tiktok|\/agents?\/|\/asesor|\/team\/|\/staff\/|banner|qr[-_.]|badge|pixel|gravatar|emoji|\.svg(\?|$)|\.gif(\?|$)|1x1|blank\.|spacer|captcha|maps\.googleapis|google\.com\/maps|\/flags?\/|watermark|marca-?de-?agua|cropped-|\/plugins\//i;
// tested on the path only: a host like asesoriainmobiliaria.com.ve must not look like an "/asesor" photo
export const isBadImg = (u) => { const s = String(u || ''); return IMG_BAD.test(s.replace(/^https?:\/\/[^/]+/i, '')) || /maps\.googleapis|google\.com\/maps/i.test(s); };
// WP resized copy → original ("foto-768x576.jpg" → "foto.jpg"), Jetpack i0.wp.com → origin
export function fullSize(u) {
  let x = String(u || '').trim();
  const jet = x.match(/^https?:\/\/i\d\.wp\.com\/(.+?)(\?.*)?$/i);
  if (jet) x = `https://${jet[1]}`;
  x = x.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|avif)(?:\?|$))/i, '').replace(/-scaled(?=\.(?:jpe?g|png|webp)(?:\?|$))/i, '-scaled');
  return x;
}
// <img>/<a>/data-* photo URLs inside `html` (largest srcset entry), filtered by cfg.img_match / img_skip
export function pageImages(html, base, cfg = {}) {
  const out = [];
  const okRe = cfg.img_match ? new RegExp(cfg.img_match, 'i') : null;
  const skipRe = cfg.img_skip ? new RegExp(cfg.img_skip, 'i') : null;
  const push = (u0) => {
    let u = decode(u0);
    const nx = u.match(/\/_next\/image\/?\?(?:.*&)?url=([^&\s]+)/i);
    if (nx) { try { u = decodeURIComponent(nx[1]); } catch { /* keep */ } }
    const a = abs(u, base);
    if (!a || !/^https?:/i.test(a) || isBadImg(a)) return;
    if (okRe ? !okRe.test(a) : !(/\.(jpe?g|png|webp|avif)(\?|$)/i.test(a) || /\/(images?|img|fotos?|photos?|media|uploads|storage)\//i.test(a))) return;
    if (skipRe && skipRe.test(a)) return;
    const full = cfg.keep_size ? a : fullSize(a);
    out.push(cfg.img_strip ? full.replace(new RegExp(cfg.img_strip, "i"), "") : full);   // img_strip: size suffix of resized copies
  };
  const h = String(html || '');
  for (const m of h.matchAll(/<a\b[^>]+href=["']([^"']+\.(?:jpe?g|png|webp|avif)(?:\?[^"']*)?)["']/gi)) push(m[1]);
  for (const m of h.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const srcset = (tag.match(/\b(?:data-)?srcset\s*=\s*["']([^"']+)["']/i) || [])[1];
    const cands = ['data-zoom', 'data-full', 'data-large_image', 'data-src', 'data-lazy-src', 'data-original', 'data-image', 'src']
      .map((a) => (tag.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i')) || [])[1]).filter((x) => x && !/^data:/.test(x));
    if (srcset) { const big = srcset.split(',').map((s) => s.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0]; if (big?.[0]) cands.unshift(big[0]); }
    if (cands[0]) push(cands[0]);
  }
  for (const m of h.matchAll(/(?:data-(?:bg|background|image|src|full|thumb|zoom)\s*=\s*|background(?:-image)?\s*:\s*url\()\s*["']?([^"')\s>]+\.(?:jpe?g|png|webp)(?:\?[^"')\s>]*)?)/gi)) push(m[1]);
  return uniq(out);
}
// the page part between regex `re` group 1 (or the whole page)
export const region = (html, re, fallback = '') => { if (!re) return html; const m = String(html).match(new RegExp(re, 'i')); return m ? (m[1] ?? m[0]) : fallback; };

// phones on a page: WhatsApp button first, then tel: links (country-normalized)
export function phonesOf(html, cc = 've') {
  const P = countryOf({ cc }).prefix;
  const wa = [...String(html || '').matchAll(/(?:wa\.me\/|api\.whatsapp\.com\/send\/?\?phone=|whatsapp:\/\/send\?phone=|web\.whatsapp\.com\/send\?phone=)\+?(\d[\d%20 -]{7,18})/gi)].map((m) => normalizePhone(m[1].replace(/%20/g, ''), P));
  const tel = [...String(html || '').matchAll(/href=["']tel:([^"']+)["']/gi)].map((m) => normalizePhone(decode(m[1]), P));
  return uniq([...wa, ...tel]);
}
// first Venezuelan mobile written in a text ("0414-123.45.67", "+58 412 1234567") → "58414…"
export function mobileIn(s) {
  const m = String(s || '').match(/(?:\+?58[\s.-]?)?\(?0?(4(?:12|14|16|24|26|22))\)?[\s.-]?(\d{3})[\s.-]?(\d{2})[\s.-]?(\d{2})(?!\d)/);
  return m ? `58${m[1]}${m[2]}${m[3]}${m[4]}` : null;
}
export const pickMobile = (list, cc = 've') => (cc === 've' ? (list || []).find((p) => /^584/.test(p)) : null) || (list || [])[0] || null;

// ───────────── generic detail parser ─────────────
// page chrome that carries numbers/words unrelated to the listing (search forms, menus, footers)
// (a <form> is dropped only when it is a search/filter form: some CMS wrap the whole listing in a form)
export const stripChrome = (h) => String(h || '')
  .replace(/<(select|nav|footer|header|noscript|script|style)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<form\b[\s\S]*?<\/form>/gi, (f) => (/buscar|search|filtr|<select/i.test(f) && !/descripci/i.test(f) ? ' ' : f));
const LD_LISTING = /realestatelisting|product|offer|house|apartment|singlefamilyresidence|residence|accommodation|landform|place|realestate|individualproduct|apartmentcomplex/i;
// Label/value pairs from the page: cfg.pairs = regex with 2 groups (label, value), e.g.
// '<li><strong>([^<]+)</strong>([^]*?)</li>'. → [[label, value], …] (text)
export function pairsOf(html, re, alias = {}) {
  if (!re) return [];
  return [...String(html || '').matchAll(new RegExp(re, 'gi'))].map((m) => {
    let k = text(m[1]).replace(/[:\s]+$/, ''), v = text(m[2]).replace(/^[:\s]+/, '');
    // label was a css slug ("metros-cuadrados") and the value reads "M² : 146" → label "M²", value "146"
    const mm = v.match(/^([^:]{1,30}?)\s*:\s*(.+)$/);
    if (mm && /^[a-z0-9_-]+$/.test(k)) { k = mm[1]; v = mm[2]; }
    return [alias[k] || k, v];   // pair_alias: {"fa-bed": "Habitaciones", …} for icon-labelled lists
  }).filter(([k, v]) => k && v);
}
// field from pairs by deburred-label regex
export const pairGet = (pairs, re, not) => { for (const [k, v] of pairs) { const d = deburr(k); if (re.test(d) && !(not && not.test(d))) return v; } return null; };
const hasLetters = (s) => /[a-záéíóúñ]{3}/i.test(String(s || ''));

// Venezuelan states (for "Urb. X, Ciudad, 6050, Estado, Venezuela" address lines)
export const VE_STATES = /^(estado |edo\.? )?(amazonas|anzoategui|apure|aragua|barinas|bolivar|carabobo|cojedes|delta amacuro|falcon|guarico|lara|merida|miranda|monagas|nueva esparta|portuguesa|sucre|tachira|trujillo|vargas|la guaira|yaracuy|zulia|distrito capital|distrito federal|dtto\.? capital)$/;
// "Urbanización La Estancia, El Tigre, 6050, Anzoátegui, Venezuela" → { neighborhood, city, province, address }
export function splitAddress(s) {
  const parts = String(s || '').split(/\s*[,|·•]\s*/).map((x) => x.trim()).filter((x) => x && !/^venezuela$/i.test(x) && !/^\d{4,5}$/.test(x));
  if (!parts.length) return {};
  const province = parts.find((x) => VE_STATES.test(deburr(x))) || null;
  const rest = parts.filter((x) => x !== province && !/^(parroquia|municipio)\b/i.test(x));
  return { address: String(s).trim().slice(0, 200), province, city: rest.length ? rest[rest.length - 1] : null, neighborhood: rest.length > 1 ? rest[0] : null };
}

export function parseGeneric(html, url, cfg = {}) {
  const cc = cfg.cc || 've';
  const nodes = jsonLd(html);
  const listing = nodes.filter((n) => LD_LISTING.test(ldType(n)) && !/organization|realestateagent|website|webpage|breadcrumb|localbusiness$|imageobject/i.test(ldType(n)));
  const L0 = listing[0] || {};
  const offer = [].concat(L0.offers || listing.find((n) => /offer/.test(ldType(n))) || [])[0] || {};
  const addr = [].concat(L0.address || listing.map((n) => n.address).find(Boolean) || {})[0] || {};
  const geo = L0.geo || listing.map((n) => n.geo).find(Boolean) || {};
  const og = metaTags(html);
  const body = String(html).slice(Math.max(0, String(html).search(/<body/i)));
  const main = stripChrome(cfg.main ? region(html, cfg.main, body) : body);
  const pairs = pairsOf(cfg.pairs_area ? region(html, cfg.pairs_area, html) : html, cfg.pairs, cfg.pair_alias || {});
  const t = text(main);
  const L = labelMap([...pairs.map(([k, v]) => `${k}: ${v}`), t].join(' · '));
  const P = (re, not) => pairGet(pairs, re, not);
  const h1 = h1Of(main) || h1Of(html);
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let title = cfg.title_re ? text(region(html, cfg.title_re)) : '';
  if (!title) title = text(cfg.prefer_h1 ? (h1 || og['og:title'] || L0.name) : (L0.name || og['og:title'] || h1 || titleOf(html)));
  for (const site of [og['og:site_name'], cfg.contact_name].filter(Boolean)) title = title.replace(new RegExp(`\\s*[|–—-]\\s*${esc(site)}\\s*$`, 'i'), '').trim();
  title = title.replace(/\s+[—–-]\s*(?:US)?\$\s?[\d.,]+\s*$/i, '').trim();   // "Casa en Polvero — $270.000"
  title = title.replace(/\s+en\s*$/i, '').trim();   // "Casa en " (the site left the place empty)
  if (cfg.title_strip) title = title.replace(new RegExp(cfg.title_strip, 'i'), '').trim();   // e.g. " - PGM Bienes Raices"

  let price = offer.price ?? offer.lowPrice ?? L0.price ?? og['product:price:amount'];
  let currency = curOf(offer.priceCurrency || L0.priceCurrency || og['product:price:currency'] || '', cc);
  if (price != null && price !== '' && !(num(price) > 0)) price = null;
  const pPrice = P(/^(precio|price|valor|monto)/);
  if (pPrice) { const mm = money(pPrice, cc); if (mm.price) { price = mm.price; currency = mm.currency; } else if (/consult|convenir/i.test(pPrice)) price = null; }
  if ((price == null || price === '') && !pPrice) {
    const ti = h1 ? t.indexOf(h1.slice(0, 30)) : -1;
    const zone = cfg.price_re ? text(region(html, cfg.price_re)) : (ti >= 0 ? t.slice(ti, ti + 1500) : t.slice(0, 4000));
    const f = findPrice(zone, cc) || (!cfg.price_re && /precio/i.test(t) ? findPrice(t.slice(t.search(/precio/i), t.search(/precio/i) + 300), cc) : null);
    if (f) { price = f.value; currency = f.cur; }
  }
  const imgsLd = uniq([].concat(L0.image || [], ...listing.map((n) => n.image || [])).map((i) => (typeof i === 'string' ? i : i?.url || i?.contentUrl || '')).filter(Boolean));
  // img_re: regex whose group 1 is a photo URL (e.g. data-gallery-src="…"); else the gallery region's images
  const gal = cfg.img_re ? uniq([...String(html).matchAll(new RegExp(cfg.img_re, "gi"))].map((m) => abs(m[1], url)).filter((u) => u && !isBadImg(u)))
    : cfg.gallery ? pageImages(region(html, cfg.gallery), url, cfg) : [];
  const images = uniq(gal.length ? gal : cfg.gallery_only ? [] : [...imgsLd.map(fullSize), ...(og['og:image'] || []).map(fullSize), ...(imgsLd.length >= 2 ? [] : pageImages(main, url, cfg))]).filter((u) => !isBadImg(u));

  const ldPick = (k) => { for (const n of listing) { const v = n[k]; if (v != null && v !== "" && typeof v !== "object") return num(v); } return null; };
  const floor = L0.floorSize || listing.map((n) => n.floorSize).find(Boolean);
  const lot = listing.map((n) => n.lotSize).find(Boolean);
  const phoneHtml = cfg.phone_area ? region(html, cfg.phone_area, html) : html;
  let phones = phonesOf(phoneHtml, cc);
  if (!phones.length && cfg.phone_text) phones = [mobileIn(text(phoneHtml))].filter(Boolean);   // "Phone: +58 414 …" written as text
  const desc = textBlock(decode(cfg.desc_re ? region(html, cfg.desc_re) : (P(/^descripcion/) || L0.description || og['og:description'] || og.description || '')));   // (decoded twice: some sites double-encode)
  let ad = cfg.addr_re ? splitAddress(text(region(html, cfg.addr_re))) : {};
  if (cfg.addr_zone_only && ad.city && !ad.neighborhood) ad = { ...ad, neighborhood: ad.city, city: null };   // "Parral · Carabobo": a zone of the agency city
  const opText = cfg.op_re ? text(region(html, cfg.op_re)) : null;
  const pZone = (cfg.addr_re && ad.neighborhood) || P(/^(zona|urbanizacion|sector|barrio|ubicacion)$/) || ad.neighborhood;
  const pType = P(/^tipo( de (inmueble|propiedad))?$/);
  const pOp = P(/operacion|negocio|estatus|^status|^estado del inmueble|^modalidad/);
  return {
    title,
    description: desc || null,
    price: num(price), currency: num(price) ? (currency || null) : null,
    listingType: opOf(/LeaseOut/i.test(offer.businessFunction || "") ? "alquiler" : /Sell/i.test(offer.businessFunction || "") ? "venta" : null, opText, pOp, pType, L.operation, title, url.replace(/^https?:\/\/[^/]+/, ''), cfg.op_from_text ? t.slice(0, 1500) : null),
    propertyType: (pType && pType.replace(/\b(en )?(venta|alquiler)\b/gi, '').trim()) || L.type || typeOf(title, url.replace(/^https?:\/\/[^/]+/, '')) || (/apartment/.test(ldType(L0)) ? 'apartamento' : /singlefamily|house/.test(ldType(L0)) ? 'casa' : null),
    bedrooms: int(firstNum(P(/^(habitaciones|dormitorios|cuartos|recamaras|habs?\.?)$/))) ?? ldPick("numberOfBedrooms") ?? ldPick("numberOfRooms") ?? int(L.bedrooms),
    bathrooms: int(firstNum(P(/^banos( completos)?$/))) ?? ldPick("numberOfBathroomsTotal") ?? ldPick("numberOfFullBathrooms") ?? int(L.bathrooms),
    parking: int(firstNum(P(/estacionamiento|puestos|garaje|parking/))) ?? int(L.parking),
    coveredArea: firstNum(P(/constru|contru|^area( total| util| privada)?$|superficie( cubierta| construida)?$|^metros|^tamano|^m2|^m²|^mts/, /terreno|^ano |antig|year|fecha/)) ?? num(floor?.value ?? floor) ?? num(L.area)
      ?? (cfg.bare_area ? firstNum((t.match(/(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:m²|m2|mts2?|mt2)(?![a-z])/i) || [])[1]) : null),
    landArea: landM2(P(/terreno|parcela|lote/) ? `${firstNum(P(/terreno|parcela|lote/))} ${/\bha|hect/i.test(P(/terreno|parcela|lote/)) ? 'ha' : 'm2'}` : null) ?? landM2(L.land),
    city: P(/^(ciudad|municipio|localidad)$/) || ad.city || (cfg.addr_zone_only ? null : addr.addressLocality) || L.city || null,
    // (a zoning word — "Residencial", "Comercial" — is not a neighborhood)
    neighborhood: [pZone, L.zone].find((z) => hasLetters(z) && !/^(residencial|comercial|industrial|mixt[ao]|tur[ií]stic[ao]|agr[ií]cola|urbana?|rural)\b/i.test(String(z).trim())) || null,
    province: P(/^(estado|provincia)$/) || ad.province || addr.addressRegion || L.state || null,
    address: P(/^direccion$/) || ad.address || addr.streetAddress || null,
    lat: geo.latitude ?? og['place:location:latitude'] ?? null,
    lng: geo.longitude ?? og['place:location:longitude'] ?? null,
    phone: pickMobile(phones, cc),
    images,
    ref: P(/codigo|^ref|^id( de)? (inmueble|propiedad)/) || L.ref || null,
    _labels: L,
    _pairs: pairs.length,
    // not for sale/rent any more, or a listing abroad (some VE agencies also list Miami/Panamá)
    _drop: (pOp && /alquilad[oa]|vendid[oa]|reservad[oa]/i.test(pOp)) ? 'not_available'
      : (P(/^pais$/) && !/venezuela/i.test(deburr(P(/^pais$/)))) ? 'abroad' : null,
  };
}

// ───────────── index modes ─────────────
export function wpUrl(base, route, params = {}) {
  const q = new URLSearchParams(params).toString();
  return `${base}/wp-json/${route}${q ? '?' + q : ''}`;
}
// every record of a WP REST collection, oldest id first (stable order), with term names resolved
export async function wpAllRecords(config, route, params = {}) {
  const base = baseOf(config);
  const out = [];
  let tp = 1;
  for (let page = 1; page <= tp && page <= 200; page++) {
    const r = await getJson(wpUrl(base, route, { per_page: 100, page, orderby: 'id', order: 'asc', ...params }), { ua: config.ua, timeoutMs: 90000 });
    if (!Array.isArray(r.json)) { if (page === 1) throw new Error(`WP REST ${route}: HTTP ${r.status || r.error}`); break; }
    tp = +r.headers['x-wp-totalpages'] || (r.json.length === 100 ? tp + 1 : tp);
    out.push(...r.json);
    if (!r.json.length) break;
  }
  return out;
}
export async function wpTermNames(config, taxonomies) {
  const base = baseOf(config);
  const names = {};
  for (const tx of taxonomies) {
    for (let page = 1; page <= 20; page++) {
      const r = await getJson(wpUrl(base, `wp/v2/${tx}`, { per_page: 100, page, _fields: 'id,name,parent' }), { ua: config.ua });
      if (!Array.isArray(r.json)) break;
      for (const x of r.json) names[`${tx}:${x.id}`] = decode(x.name);
      if (r.json.length < 100) break;
    }
  }
  return names;
}
export const termsOf = (rec, names, tx) => (Array.isArray(rec?.[tx]) ? rec[tx] : []).map((id) => names[`${tx}:${id}`]).filter(Boolean);

export async function sitemapUrls(config, sitemaps, matchRe) {
  const seen = new Set();
  const out = [];
  const visit = async (sm, d = 0) => {
    if (d > 2 || seen.has(sm)) return;
    seen.add(sm);
    const r = await http(sm, { ua: config.ua });
    if (!r.ok) return;
    const locs = [...r.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/gi)].map((m) => decode(m[1]));
    if (/<sitemapindex/i.test(r.text)) { for (const l of locs) await visit(l, d + 1); return; }
    for (const l of locs) if (!matchRe || new RegExp(matchRe, 'i').test(l)) out.push(l);
  };
  for (const s of sitemaps) await visit(s);
  return uniq(out);
}
// listing pages page_url with {n} (first..) until a page adds no new detail links
// (or every url of `pages` once: category pages that each list part of the catalogue)
// last_re: regex whose group 1 is a page number in the first page's pager → the pages 2..last are then
// fetched 3 at a time (big catalogues on slow sites), links kept in page order.
export async function crawlUrls(config, { page_url, pages, first = 1, max_pages = 200, match, step = 1, last_re }) {
  const re = new RegExp(match, 'gi');
  const out = [];
  const seen = new Set();
  const take = (txt, base) => { for (const m of String(txt || '').matchAll(re)) { const u = abs(m[1] ?? m[0], base); if (u && !seen.has(u)) { seen.add(u); out.push(u); } } };
  if (page_url && last_re && page_url.includes('{n}')) {
    const url1 = page_url.split('{n}').join(String(first));
    const r1 = await http(url1, { ua: config.ua });
    if (!r1.ok) return out;
    take(r1.text, url1);
    const last = Math.min(first + (max_pages - 1) * step, Math.max(first, ...[...r1.text.matchAll(new RegExp(last_re, 'gi'))].map((m) => Number(m[1]) || 0)));
    const nums = [];
    for (let n = first + step; n <= last; n += step) nums.push(n);
    const texts = await pool(nums, 3, async (n) => { const u = page_url.split('{n}').join(String(n)); const r = await http(u, { ua: config.ua }); return r.ok ? [r.text, u] : null; });
    for (const x of texts) if (x) take(x[0], x[1]);
    return out;
  }
  if (Array.isArray(pages)) {
    for (const tpl of pages) {
      // a page with {n} is paginated: n = first, first+step, … until a page adds no new link
      for (let n = first, k = 0; k < (tpl.includes('{n}') ? max_pages : 1); n += step, k++) {
        const url = tpl.split('{n}').join(String(n));
        const r = await http(url, { ua: config.ua });
        if (!r.ok) break;
        let added = 0;
        for (const m of r.text.matchAll(re)) { const u = abs(m[1] ?? m[0], r.url || url); if (u && !seen.has(u)) { seen.add(u); out.push(u); added++; } }
        if (!added) break;
      }
    }
    return out;
  }
  for (let n = first, k = 0; k < max_pages; n += step, k++) {
    const url = page_url.split('{n}').join(String(n));
    const r = await http(url, { ua: config.ua });
    if (!r.ok) break;
    let added = 0;
    for (const m of r.text.matchAll(re)) {
      const u = abs(m[1] ?? m[0], url);
      if (u && !seen.has(u)) { seen.add(u); out.push(u); added++; }
    }
    if (!added || !page_url.includes('{n}')) break;
  }
  return out;
}

// ───────────── the generic adapter ─────────────
const WP_TAX_GUESS = /type|tipo|categor|status|estatus|action|operac|city|ciudad|area|zona|state|estado|municip|location|ubicac|neighbo|sector|feature/i;
async function genericIndex(config) {
  const ix = config.index || {};
  const base = baseOf(config);
  return cached(`ve_core:${base}:${JSON.stringify(ix)}`, async () => {
    if (ix.mode === 'wp') {
      // min_id: the theme's demo listings came first on some sites (skip them)
      const recs = (await wpAllRecords(config, `wp/v2/${ix.post_type}`, { ...(ix.query || {}) })).filter((r) => !ix.min_id || r.id >= ix.min_id);
      const taxes = uniq(recs.flatMap((r) => Object.keys(r).filter((k) => Array.isArray(r[k]) && r[k].length && typeof r[k][0] === 'number' && WP_TAX_GUESS.test(k) && !/^(categories|tags)$/.test(k) || (ix.taxonomies || []).includes(k))));
      const names = taxes.length ? await wpTermNames(config, taxes) : {};
      return recs.map((r) => ({ id: String(r.id), url: r.link, rec: r, terms: Object.fromEntries(taxes.map((t) => [t, termsOf(r, names, t)])) }));
    }
    if (ix.mode === 'wc') {
      const recs = await wpAllRecords(config, 'wc/store/v1/products', { orderby: 'date', order: 'asc', ...(ix.query || {}) });
      return recs.map((r) => ({ id: String(r.id), url: r.permalink, wc: r }));
    }
    if (ix.mode === 'sitemap') {
      const urls = await sitemapUrls(config, ix.sitemaps || [`${base}/sitemap.xml`], ix.match);
      return urls.map((u) => ({ id: idFromUrl(u, ix.id_re), url: u }));
    }
    if (ix.mode === 'crawl') {
      const urls = await crawlUrls(config, ix);
      const list = urls.map((u) => ({ id: idFromUrl(u, ix.id_re), url: u }));
      // newest-first listing pages shift when a listing is added: sort by the numeric id for a stable order
      return ix.sort === "id" ? list.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0)) : list;
    }
    throw new Error('ve_core: config.index.mode must be wp | wc | sitemap | crawl');
  });
}
export function idFromUrl(u, re) {
  if (re) { const m = String(u).match(new RegExp(re, 'i')); if (m) return m.slice(1).filter(Boolean).join('-'); }   // several groups → joined (region-id)
  try { const p = new URL(u); return (p.pathname + p.search).replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9]+/g, '-').slice(-90) || 'home'; } catch { return String(u); }
}

function wcFields(it, cc) {
  const p = it.prices || {};
  const mu = +p.currency_minor_unit || 0;
  const price = p.price ? +p.price / 10 ** mu : null;
  const cats = (it.categories || []).map((c) => decode(c.name));
  const attrs = (it.attributes || []).map((a) => `${a.name}: ${(a.terms || []).map((t) => decode(t.name)).join(', ')}`);
  const desc = textBlock(it.description || it.short_description || '');
  const L = labelMap([text(it.description || ''), ...attrs].join(' '));
  return {
    title: decode(it.name || ''), description: desc, price, currency: price ? curOf(p.currency_code || p.currency_symbol, cc) : null,
    listingType: opOf(L.operation, cats.join(' '), it.name, it.permalink), propertyType: L.type || typeOf(cats.join(' '), it.name) || cats[0] || null,
    bedrooms: int(L.bedrooms), bathrooms: int(L.bathrooms), parking: int(L.parking), coveredArea: num(L.area), landArea: landM2(L.land),
    city: L.city || null, neighborhood: L.zone || null, province: L.state || null,
    images: (it.images || []).map((i) => i.src).filter(Boolean).map(fullSize), ref: it.sku || null, _labels: L,
  };
}
const OP_WORD = /^(en |para (la )?)?(alquiler|venta|renta|arriendo|for sale|for rent|venta\/alquiler)$/i;
function wpFields(x, cc, cfg = {}) {
  const r = x.rec;
  const T = (re) => Object.entries(x.terms || {}).filter(([k]) => re.test(k)).flatMap(([, v]) => v);
  const content = r.content?.rendered || '';
  const L = labelMap(text(content));
  const title = text(r.title?.rendered || '');
  return {
    title, description: textBlock(content) || null,
    listingType: opOf(T(/status|estatus|action|operac|offer|oferta/i).join(' '), T(/./).filter((n) => OP_WORD.test(n)).join(' '), (r.class_list || []).filter((c) => /status|operac|offer|oferta|action/i.test(c)).join(' ').replace(/[-_]/g, ' '), title, r.link),
    propertyType: T(/type|tipo|categor/i).find((n) => !OP_WORD.test(n)) || typeOf(title, r.link),
    city: T(/city|ciudad|municip|location|ubicac/i)[0] || null,
    neighborhood: T(/area|zona|neighbo|sector/i)[0] || null,
    province: T(/state|estado/i)[0] || null,
    bedrooms: int(L.bedrooms), bathrooms: int(L.bathrooms), parking: int(L.parking), coveredArea: num(L.area), landArea: landM2(L.land),
    images: cfg.content_images ? pageImages(content, r.link, { img_match: cfg.img_match || "wp-content/uploads/", img_skip: cfg.img_skip }) : [], _labels: L,
  };
}
// merge: first non-empty wins
export function merge(...objs) {
  const out = {};
  for (const o of objs) for (const [k, v] of Object.entries(o || {})) {
    const empty = (z) => z === null || z === undefined || z === '' || (Array.isArray(z) && !z.length) || (typeof z === 'number' && !Number.isFinite(z));
    if (empty(out[k]) && !empty(v)) out[k] = v;
  }
  return out;
}

async function fetchPage(config, filters, skip, top) {
  const list = await genericIndex(config);
  const cc = config.cc || 've';
  const win = list.slice(skip, skip + top);
  const items = await pool(win, 3, async (x) => {
    const pre = x.wc ? wcFields(x.wc, cc) : x.rec ? wpFields(x, cc, config) : {};
    if (config.no_detail || !x.url) return { ...x, f: pre };
    const r = await http(x.url, { ua: config.ua });
    if (!r.ok) return x.wc || x.rec ? { ...x, f: pre } : null;
    const d = parseGeneric(r.text, x.url, config);
    if (d._drop || (config.drop_re && new RegExp(config.drop_re, 'i').test(r.text))) return null;
    // theme demo listings (stock photos) are not the agency's properties
    if (config.drop_img_re && d.images.length && d.images.every((u) => new RegExp(config.drop_img_re, 'i').test(u))) return null;
    // img_id_re: group 1 of the listing URL = the photo folder id; photos of other (similar) listings are dropped
    if (config.img_id_re) { const fid = (x.url.match(new RegExp(config.img_id_re, 'i')) || [])[1]; if (fid) d.images = d.images.filter((u) => u.includes(`/${fid}/`)); }
    // REST/Store fields win for structure (type, city, op); detail page for numbers/photos/phone
    const hid = config.id_html_re ? (r.text.match(new RegExp(config.id_html_re, "i")) || [])[1] : null;   // the page's own post/listing id
    // rest_desc: the WP record's own content is the listing text (the page's meta description is site-wide)
    return { ...x, id: hid || x.id, f: merge({ listingType: pre.listingType, propertyType: pre.propertyType, city: pre.city, neighborhood: pre.neighborhood, title: pre.title, images: pre.images, price: pre.price, currency: pre.currency, description: config.rest_desc ? pre.description : null }, d, pre) };
  });
  return { total: list.length, items: items.filter(Boolean) };
}

export function finish(f, config) {
  const cc = config.cc || 've';
  const out = { ...f };
  // desc_price: the price is only written in the listing text ("Alquiler: US$2.200 …")
  if (!out.price && config.desc_price && out.description) { const p = findPrice(String(out.description).slice(0, 800), cc); if (p) { out.price = p.value; out.currency = p.cur; } }
  if (config.force_currency && out.price) out.currency = config.force_currency;
  if (out.price && !out.currency) out.currency = config.default_currency || (cc === 've' ? 'USD' : null);
  if (out.price && out.price < 50) out.price = null;   // "1", "0.00" placeholders
  // siteRow converts only US$ and the country's own currency; a € (or other) price would get a wrong US$ value
  if (out.price && out.currency && out.currency !== 'USD' && out.currency !== countryOf({ cc }).currency) { out.extra = { ...(out.extra || {}), price_shown: `${out.currency} ${out.price}` }; out.price = null; out.currency = null; }
  out.images = uniq((out.images || []).map(String)).filter((u) => !isBadImg(u));
  if (!out.listingType) out.listingType = opOf(out.title, out.url, out.description) || 'sale';
  // the agent's mobile written in the listing text ("Contacto: 0414-123.45.67") when the page has no phone link
  if (!out.phone && cc === 've' && out.description) out.phone = mobileIn(out.description);
  // agent_phones: { "Adriana Ardila": "58412…" } — the agent named in the listing ("Encargado: …") → the
  // number on that agent's own page of the same site
  if (!out.phone && config.agent_phones && out.description) {
    const d = deburr(out.description);
    for (const [name, ph] of Object.entries(config.agent_phones)) if (d.includes(deburr(name))) { out.phone = ph; break; }
  }
  // title_loc: "Oficina en Zulia, Maracaibo - La Paragua" → state Zulia, city Maracaibo, zone La Paragua
  if (config.title_loc && out.title) {
    const m = String(out.title).match(/\ben\s+([^,]{3,40}),\s*([^-–]{2,40}?)(?:\s+[-–]\s+(.{2,60}))?$/i);
    if (m) { out.province = out.province || m[1].trim(); out.city = m[2].trim(); out.neighborhood = out.neighborhood || (m[3] ? m[3].trim() : null); }
  }
  // "Venta de Apartamento en el Márquez de Guatire" → neighborhood "Márquez de Guatire" (sites with no location field)
  if (config.title_zone && !out.neighborhood && out.title) {
    const m = String(out.title).match(/\ben\s+(?:(?:el|la|los|las|urb\.?|urbanizaci[oó]n|sector)\s+)?([^,–|()]{3,60})$/i);
    if (m && !/^(venta|alquiler)$/i.test(m[1].trim())) out.neighborhood = m[1].trim();
  }
  // the app's type words only (a site label like "Mansión en Alto Hatillo" → casa)
  // (a label we cannot place, like "de" or a project name, is dropped rather than stored as a type)
  out.propertyType = typeOf(out.propertyType) || typeOf(out.title) || typeOf(String(out.description || '').slice(0, 300)) || 'otro';
  // "MP. VALENCIA" / "EDO. CARABOBO" → "Valencia" / "Carabobo"
  const tidy = (s) => {
    if (!s) return s;
    let x = String(s).replace(/^(mp|mun|municipio|edo|estado|parroquia)\.?\s+/i, '').trim();
    if (x === x.toUpperCase() && /[A-ZÁÉÍÓÚÑ]{3}/.test(x)) x = x.toLowerCase().replace(/(^|[\s(-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase());
    return x || null;
  };
  out.city = tidy(out.city); out.neighborhood = tidy(out.neighborhood); out.province = tidy(out.province);
  return out;
}

function mapListing(it, { source, config, pygPerUsd }) {
  const f = finish({ ...it.f, id: it.f?.ref && config.id_from_ref ? it.f.ref : it.id, url: it.url }, config);
  return siteRow(f, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
