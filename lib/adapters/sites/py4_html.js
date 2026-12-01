// Site adapter: generic HTML agency / developer sites (WordPress themes, Wix, Webflow, one-page project sites).
// One adapter, configured per site. Index (stable order, deduped):
//   config.index = {
//     urls:      ['https://…/proyecto-a/', …]            fixed project pages (tiny developer sites)
//     pages:     ['https://…/propiedades/', …]           listing/index pages to collect detail links from
//     page_tpl:  'https://…/propiedades/page/{n}/'       paginated index (n = 2…max_pages, stops when no new link)
//     sitemaps:  ['https://…/property-sitemap.xml', …]   sitemap(s) (sitemap indexes are followed)
//     link_re:   'https://site\\.com/propiedades/[^/]+/$' which links are listings (matched on absolute URLs)
//     exclude_re: '…'                                    links to drop
//   }
// Detail: title (og:title / h1, minus config.title_strip_re), the body text as labelled lines
// (Precio / Dormitorios / Baños / Superficie / Tipo / Ciudad / Barrio …), photos from the page's own <img>/<a>
// (full-size WordPress originals, no logos/icons), WhatsApp from the page, map pin only from the site's own map
// embed / JSON-LD / data attributes. Per-page overrides: config.overrides = { '<url>': { city, propertyType, … } }.
//   config = { cc, base_url, platform, contact_phone, contact_name, default_city, default_type, listing_type,
//              index, text_start_re, text_end_re, img_include_re, img_exclude_re, title_strip_re, min_images,
//              price_mode: 'labelled' | 'any' | 'none', overrides, id_mode: 'slug' | 'url' }
import { siteRow, fetchText, pool, decodeEntities, stripHtml, parseMoney, whatsappFrom, normalizePhone, countryOf, canonType, num, deburr } from './kit.js';

const cache = new Map();
const B = (config) => String(config.base_url || '').replace(/\/+$/, '');
const rx = (s, f = 'i') => (s ? new RegExp(s, f) : null);

function absUrl(u, base) {
  try { return new URL(decodeEntities(u), base).href; } catch { return null; }
}

async function sitemapUrls(url, depth = 0) {
  let xml;
  try { xml = await fetchText(url); } catch { return []; }
  const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]).trim());
  if (/<sitemapindex/i.test(xml) && depth < 2) {
    const out = [];
    for (const l of locs) out.push(...await sitemapUrls(l, depth + 1));
    return out;
  }
  return locs;
}

function linksIn(html, base) {
  return [...html.matchAll(/href\s*=\s*["']([^"'#]+)(?:#[^"']*)?["']/gi)].map((m) => absUrl(m[1], base)).filter(Boolean);
}

async function buildIndex(config) {
  const key = B(config) + JSON.stringify(config.index || {});
  const c = cache.get(key);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const ix = config.index || {};
  const linkRe = rx(ix.link_re), exRe = rx(ix.exclude_re);
  const ok = (u) => (!linkRe || linkRe.test(u)) && !(exRe && exRe.test(u));
  const seen = new Set();
  const list = [];
  const add = (u, extra = {}) => {
    const k = (config.section_split || /[?&]page_id=/.test(u) ? u.replace(/\/+(?=$|#)/, '') : u.replace(/[?#].*$/, '').replace(/\/+$/, '')).toLowerCase();
    if (!u || seen.has(k)) return false;
    seen.add(k); list.push({ url: u, ...extra }); return true;
  };
  for (const u of ix.urls || []) add(typeof u === 'string' ? u : u.url, typeof u === 'string' ? {} : u);
  for (const sm of ix.sitemaps || []) for (const u of await sitemapUrls(sm)) if (ok(u)) add(u);
  for (const p of ix.pages || []) {
    try { const h = await fetchText(p); for (const u of linksIn(h, p)) if (ok(u)) add(u); } catch { /* skip page */ }
  }
  if (ix.page_tpl) {
    for (let n = 2; n <= (ix.max_pages || 50); n++) {
      let h;
      try { h = await fetchText(ix.page_tpl.replace('{n}', n)); } catch { break; }
      let added = 0;
      for (const u of linksIn(h, ix.page_tpl.replace('{n}', n))) if (ok(u) && add(u)) added++;
      if (!added) break;
    }
  }
  cache.set(key, { t: Date.now(), list });
  return list;
}

// ── text helpers ──
function lines(html) {
  const body = html.slice(Math.max(0, html.search(/<body/i)));
  return decodeEntities(body.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, '\n'))
    .split('\n').map((s) => s.replace(/[​‎ ]/g, ' ').replace(/\s+/g, ' ').replace(/^[*\s]+|[*\s]+$/g, '').trim()).filter((s) => s && !/^[-]+$/.test(s));
}
function cut(arr, startRe, endRe) {
  let a = arr;
  if (startRe) { const i = a.findIndex((l) => startRe.test(l)); if (i >= 0) a = a.slice(i); }
  if (endRe) { const j = a.findIndex((l, k) => k > 0 && endRe.test(l)); if (j > 0) a = a.slice(0, j); }
  return a;
}
// "Dormitorios: 3" | "Dormitorios" "3" | "3" "Dormitorios" | "3 dormitorios"
function labelled(L, re, { maxLen = 40, valueRe = null } = {}) {
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    // one-line "Label: value" (or "Label 3"): needs a colon or a value that starts with a digit,
    // so "Ciudad del Este" / "Zona residencial…" are not read as label + value
    const m0 = l.match(new RegExp(`^(?:${re.source})\\s*(:)?\\s*(.{1,${maxLen}})$`, 'i'));
    const m = m0 && (m0[1] || /^\d/.test(m0[2])) ? [m0[0], m0[2]] : null;
    const ok = (v) => v && (!valueRe || valueRe.test(v));
    if (m && m[1] && !/^:$/.test(m[1].trim()) && ok(m[1].replace(/^:\s*/, '').trim())) return m[1].replace(/^:\s*/, '').trim();
    if (new RegExp(`^(?:${re.source})\\s*:?$`, 'i').test(l)) {
      let n = L[i + 1]; if (n === ':' ) n = L[i + 2];
      if (n && n.length <= maxLen && ok(n.replace(/^:\s*/, '').trim())) return n.replace(/^:\s*/, '').trim();
    }
  }
  return null;
}
function countOf(L, wordRe, labelRe) {
  const lab = labelled(L, labelRe, { maxLen: 12, valueRe: /^\d/ });
  if (lab && /^\d{1,2}\b/.test(lab)) return Number(lab.match(/^\d+/)[0]);
  for (let i = 0; i < L.length; i++) {
    if (/^\d{1,2}$/.test(L[i]) && L[i + 1] && new RegExp(`^(?:${wordRe.source})$`, 'i').test(L[i + 1])) return Number(L[i]);
  }
  const all = L.join(' | ');
  const m = all.match(new RegExp(`\\b(\\d{1,2})\\s*(?:${wordRe.source})\\b`, 'i'));
  return m ? Number(m[1]) : null;
}
function areaOf(L, labelRe) {
  const lab = labelled(L, labelRe, { maxLen: 30, valueRe: /^\d/ });
  const v = lab && lab.match(/(\d[\d.,]*)\s*(m2|m²|mts|metros|ha|hect)?/i);
  if (v) { const n = num(v[1]); if (n) return /ha|hect/i.test(v[2] || '') ? n * 10000 : n; }
  return null;
}

// ── Paraguay places (city in title / text when the site has no city field) ──
const PY_CITIES = ['Asunción', 'Luque', 'San Lorenzo', 'Lambaré', 'Fernando de la Mora', 'Mariano Roque Alonso', 'Limpio', 'Capiatá', 'Ñemby', 'Villa Elisa', 'San Antonio', 'Itauguá', 'Areguá', 'Ypacaraí', 'San Bernardino', 'Ciudad del Este', 'Hernandarias', 'Presidente Franco', 'Minga Guazú', 'Encarnación', 'Concepción', 'Pedro Juan Caballero', 'Coronel Oviedo', 'Caacupé', 'Villarrica', 'Pilar', 'Paraguarí', 'Itá', 'Guarambaré', 'Villeta', 'Altos', 'Emboscada', 'Katueté', 'Salto del Guairá', 'Filadelfia', 'Loma Plata', 'Caaguazú', 'Horqueta', 'Hohenau', 'Obligado', 'Bella Vista', 'Cambyretá', 'Atyrá', 'Tobatí', 'Piribebuy', 'Eusebio Ayala', 'Colonia Independencia', 'Santaní', 'Nueva Italia', 'Ypané', 'J. Augusto Saldívar', 'Benjamín Aceval'];
const ASU_BARRIOS = ['Villa Morra', 'Recoleta', 'Carmelitas', 'Las Lomas', 'Sajonia', 'Mburucuyá', 'Herrera', 'Ycuá Satí', 'Manorá', 'Los Laureles', 'Trinidad', 'Barrio Jara', 'Mburicaó', 'Hipódromo', 'Obrero', 'Santa Ana', 'Villa Aurelia', 'Mcal. Estigarribia', 'Molas López', 'Madame Lynch', 'Las Mercedes', 'San Cristóbal', 'Ciudad Nueva', 'Tembetary', 'Loma Pytá', 'Ytay', 'Bernardino Caballero', 'Nazareth', 'San Vicente', 'Pinozá', 'Tacumbú', 'Vista Alegre', 'Villa Aurelia', 'Mburucuya', 'Centro'];
const LUQUE_BARRIOS = ['Laurelty', 'Mora Cue', 'Mora Cué'];
const SL_BARRIOS = [];
const foldRe = (s) => deburr(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
function placeIn(text, config) {
  if (String(config.cc || 'py').toLowerCase() !== 'py' || !text) return {};
  const t = deburr(text);
  for (const c of PY_CITIES) if (new RegExp(`(^|[^a-z])${foldRe(c)}([^a-z]|$)`).test(t)) {
    if (c === 'Asunción') { const b = ASU_BARRIOS.find((x) => new RegExp(`(^|[^a-z])${foldRe(x)}([^a-z]|$)`).test(t)); return { city: c, neighborhood: b || null }; }
    return { city: c };
  }
  if (/asuncen/.test(t)) return { city: 'Asunción' };
  const b = ASU_BARRIOS.find((x) => x !== 'Centro' && new RegExp(`(^|[^a-z])${foldRe(x)}([^a-z]|$)`).test(t));
  if (b) return { city: 'Asunción', neighborhood: b };
  const lq = LUQUE_BARRIOS.find((x) => new RegExp(`(^|[^a-z])${foldRe(x)}([^a-z]|$)`).test(t));
  if (lq) return { city: 'Luque', neighborhood: lq };
  void SL_BARRIOS;
  return {};
}

// ── images ──
const IMG_BAD = /logo|icon|favicon|whatsapp(?![-_ ]?(?:image|img|foto))|sprite|placeholder|avatar|gravatar|flag|banner-|\/emoji|loader|spinner|arrow|btn|boton|button|qr[-_]|\.svg(\?|$)|\.gif(\?|$)|pixel|facebook|instagram|youtube|tiktok|linkedin|mapa-|map\.|googleapis|maps\.gstatic|b3multimedia|\/flags?\//i;
function fullSize(u) {
  return u.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)(?:\?|$))/i, '').replace(/\/elementor\/thumbs\/([^/]+?)-[a-z0-9]{20,}(\.(?:jpe?g|png|webp))/i, '/$1$2');
}
function imagesIn(html, pageUrl, config) {
  const inc = rx(config.img_include_re), exc = rx(config.img_exclude_re);
  let region = html;
  if (config.img_region_start) { const i = html.search(rx(config.img_region_start)); if (i >= 0) region = region.slice(i); }
  if (config.img_region_end) { const j = region.search(rx(config.img_region_end)); if (j > 0) region = region.slice(0, j); }
  region = region.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|noscript)[\s\S]*?<\/\1>/gi, ' ');
  const out = [];
  const push = (raw) => {
    if (!raw || /^data:/.test(raw)) return;
    let u = absUrl(raw.trim().split(/\s+/)[0], pageUrl);
    if (!u || !/^https?:/i.test(u)) return;
    u = config.keep_size ? u : fullSize(u);
    if (!/\.(jpe?g|png|webp|avif)(\?|$)/i.test(u) && !/wixstatic\.com\/media|static\.tokkobroker|\/uploads?\//i.test(u)) return;
    if (IMG_BAD.test(u) || (exc && exc.test(u)) || (inc && !inc.test(u))) return;
    out.push(u);
  };
  for (const m of region.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    if (/\b(?:width|height)=["']?([1-9]\d?)["'\s/>]/i.test(tag) && !/srcset/i.test(tag)) continue;   // tiny icons
    const srcset = (tag.match(/\b(?:data-)?srcset\s*=\s*["']([^"']+)["']/i) || [])[1];
    let best = null;
    if (srcset) best = srcset.split(',').map((s) => s.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0]?.[0];
    const cands = ['data-orig-file', 'data-large-file', 'data-large_image', 'data-full', 'data-src', 'data-lazy-src', 'data-original', 'src'].map((a) => (tag.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i')) || [])[1]).filter((x) => x && !/^data:/.test(x));
    push(cands[0] && /data-(orig|large|full)/i.test(tag) ? cands[0] : best || cands[0]);
  }
  for (const m of region.matchAll(/<a\b[^>]+href=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/gi)) push(m[1]);
  if (config.img_scan_re) for (const m of html.matchAll(new RegExp(config.img_scan_re, 'gi'))) push(m[0]);
  for (const m of region.matchAll(/background(?:-image)?\s*:\s*url\(\s*["']?([^"')]+\.(?:jpe?g|png|webp)[^"')]*)["']?\s*\)/gi)) push(decodeEntities(m[1]));
  // Wix: static.wixstatic.com/media/<id>~mv2.jpg/v1/fill/… → the original file
  const fixed = out.map((u) => u.replace(/(https:\/\/static\.wixstatic\.com\/media\/[^/]+?\.(?:jpe?g|png|webp))\/v1\/.*$/i, '$1'));
  const seen = new Set();
  return fixed.filter((u) => { const k = u.replace(/\?.*$/, '').replace(/-scaled(?=\.)/, '').toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

function jsonLd(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); const walk = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); out.push(n); if (n['@graph']) walk(n['@graph']); }; walk(j); } catch { /* bad json */ }
  }
  return out;
}
function geoIn(html) {
  const ld = jsonLd(html).find((n) => n.geo && n.geo.latitude);
  if (ld) return [ld.geo.latitude, ld.geo.longitude];
  let m = html.match(/google\.com\/maps\/embed[^"']*?!2d(-?\d+\.\d+)!3d(-?\d+\.\d+)/i);
  if (m) return [m[2], m[1]];
  m = html.match(/maps\.google\.[a-z.]+\/maps\?[^"']*?[?&;](?:q|ll)=(-?\d+\.\d{3,}),\s*(-?\d+\.\d{3,})/i) || html.match(/google\.com\/maps[^"']*?[?&;](?:q|ll|query)=(-?\d+\.\d{3,})(?:,|%2C)\s*(-?\d+\.\d{3,})/i) || html.match(/google\.com\/maps\/[^"']*@(-?\d+\.\d{3,}),(-?\d+\.\d{3,})/i);
  if (m) return [m[1], m[2]];
  m = html.match(/data-lat(?:itude)?=["'](-?\d+\.\d+)["'][^>]*data-(?:lng|lon|long|longitude)=["'](-?\d+\.\d+)["']/i);
  if (m) return [m[1], m[2]];
  m = html.match(/["'](?:lat|latitude)["']\s*:\s*["']?(-2\d\.\d{4,})["']?\s*,\s*["'](?:lng|lon|longitude)["']\s*:\s*["']?(-5\d\.\d{4,})/i);
  if (m) return [m[1], m[2]];
  return [null, null];
}

const meta = (html, k) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, 'i')) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, 'i')); return m ? decodeEntities(m[1]).trim() : null; };

// parseMoney + "220.000$" / "u$s 95.000" (no Gs.) → USD in Paraguay
function money(raw, C, bare) {
  const m = parseMoney(raw, C.currency);
  // a bare "230.000" (no symbol) → the site's usual currency (config.bare_currency)
  if (m.price && bare && !/\$|us|gs|₲|guaran|d[oó]lar|pyg|bs|uyu/i.test(raw)) m.currency = bare;
  if (m.price && m.currency === C.currency && C.currency !== 'USD' && /\$|usd|d[oó]lar/i.test(raw) && !/gs\.?|₲|guaran/i.test(raw)) m.currency = 'USD';
  return { ...m, raw };
}
// canonical type from a free text ("DPTO", "Depto.", "Duplex"…) or null when it is not a real type
const CANON = ['casa', 'departamento', 'terreno', 'dúplex', 'oficina', 'local comercial', 'depósito', 'loteamiento', 'campo', 'edificio', 'condominio'];
function typeOf(s) {
  if (!s) return null;
  const t = canonType(String(s).replace(/\bdptos?\b\.?/gi, 'departamento ').replace(/\bsal[oó]n\b/gi, 'local'));
  return CANON.includes(t) ? t : null;
}

function parseDetail(html, ref, config) {
  const C = countryOf(config);
  const byPath = Object.entries(config.path_overrides || {}).filter(([p]) => ref.url.includes(p)).reduce((a, [, v]) => ({ ...a, ...v }), {});
  const ov = { ...byPath, ...(config.overrides?.[ref.url] || {}), ...(ref.override || {}) };
  const strip = rx(config.title_strip_re);
  const h1 = stripHtml((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const titleTag = stripHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const slugTitle = decodeURIComponent(new URL(ref.url).pathname).replace(/\/+$/, '').split('/').pop().replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  let title = ov.title || (config.title_from === 'h1' ? h1 : config.title_from === 'title' ? titleTag : config.title_from === 'slug' ? `${config.title_prefix || ''}${slugTitle}` : null) || meta(html, 'og:title') || h1 || stripHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  if (title) title = String(title).replace(/\s+/g, ' ').trim();
  if (title && strip) title = title.replace(strip, '').trim();
  const all = lines(html);
  const L = cut(all, rx(ov.text_start_re || config.text_start_re), rx(ov.text_end_re || config.text_end_re));
  const text = L.join(' | ');

  // price
  const money_ = (raw) => money(raw, C, config.bare_currency);
  let mny = { price: null, currency: null };
  if (ov.price !== undefined) mny = { price: ov.price, currency: ov.currency || C.currency };
  else if ((config.price_mode || 'labelled') !== 'none') {
    const lab = (config.price_label_re && labelled(L, rx(config.price_label_re), { maxLen: 40, valueRe: /\d/ })) || labelled(L, /precio(?: de venta| venta| alquiler)?|valor|price/, { maxLen: 40, valueRe: /\d/ });
    if (lab) mny = money_(lab);
    if (!mny.price) {
      // "550,000,000 | Gs." / "US$ | 120.000" split across lines
      for (let i = 0; i < L.length && !mny.price; i++) {
        if (/^(us\$|u\$s|usd|gs\.?|₲)$/i.test(L[i]) && /^\d[\d.,]{3,}$/.test(L[i + 1] || '')) mny = { ...money_(`${L[i]} ${L[i + 1]}`), raw: `${L[i]} ${L[i + 1]} ${L[i + 2] || ''}` };
        else if (/^\d[\d.,]{3,}$/.test(L[i]) && /^(us\$|u\$s|usd|gs\.?|₲)$/i.test(L[i + 1] || '')) mny = { ...money_(`${L[i + 1]} ${L[i]}`), raw: `${L[i - 1] || ''} ${L[i]} ${L[i + 1]}` };
      }
    }
    if (!mny.price && config.price_mode === 'any') {
      const m = text.match(/(?:US\$|U\$S|USD|Gs\.?|₲)\s*\d[\d.,]{3,}(?:\s*\/\s*mes)?|\d[\d.,]{3,}\s*(?:US\$|USD|Gs\.?|guaran[ií]es|d[oó]lares)(?:\s*\/\s*mes)?/i);
      if (m) mny = { ...money_(m[0].replace(/guaran[ií]es/i, 'Gs').replace(/d[oó]lares/i, 'USD')), raw: text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 10) };
    }
  }
  // operation
  const opLines = L.slice(0, 40).filter((l) => /^(en )?(alquiler|venta)$/i.test(l));
  const opLine = opLines.find((l) => /venta/i.test(l)) || opLines[0] || '';
  const opText = `${ov.listingType || ''} ${ref.url} ${title} ${opLine} ${labelled(L, /estado|status|operaci[oó]n|tipo de operaci[oó]n/, { maxLen: 30 }) || ''}`;
  const listingType = ov.listingType || config.listing_type || (/alquil|rent\b|arriendo/i.test(opText) && !/venta|vend/i.test(title || '') ? 'rent' : 'sale');
  const typeLab = labelled(L, /tipo(?: de propiedad| de inmueble)?|categor[ií]a|property type|propiedad|inmueble/, { maxLen: 30, valueRe: /^[a-zà-ü]/i });
  // project pages (config.no_specs): marketing text, no unit specs → type from override/default only, no counts
  const NS = !!config.no_specs;
  const propertyType = ov.propertyType || (NS ? null : typeOf(typeLab) || typeOf(title) || typeOf(ref.url.replace(/[-_/]/g, ' '))) || config.default_type || null;

  const bedrooms = ov.bedrooms ?? (NS ? null : countOf(L, /dormitorios?|habitaci[oó]n(?:es)?|dorm\.?|recamaras?|cuartos?/, /dormitorios?|habitaciones?|dorm\.?/));
  const bathrooms = ov.bathrooms ?? (NS ? null : countOf(L, /baños?|banos?/, /baños?|banos?/));
  const parking = NS ? null : countOf(L, /cocheras?|garajes?|estacionamientos?|garages?/, /cocheras?|garajes?|estacionamientos?|garage/);
  const coveredArea = ov.coveredArea ?? (NS ? null : areaOf(L, /superficie construida|sup\.? construida|construidos?|área construida|area construida|superficie cubierta|área total|area total|área|area|superficie|tamaño|m2 construidos/));
  const landArea = ov.landArea ?? (NS ? null : areaOf(L, /superficie del? terreno|sup\.? del? terreno|terreno|área de lote|area de lote|lote|superficie total|sup\.? total|medidas del terreno/));

  // a monthly installment ("Gs. 1.800.000/mes", "cuotas desde") is not a sale price
  if (mny.price && listingType === 'sale' && mny.raw && /\/\s*mes|mensual|cuota/i.test(mny.raw)) mny = { price: null, currency: null };

  // place
  const lineField = (spec) => {
    for (const s of [].concat(spec || [])) {
      const re = rx(s.after || s.before || s.match);
      const i = L.findIndex((l) => re.test(l));
      if (i < 0) continue;
      const v = (s.match ? L[i] : L[s.after ? i + (s.skip || 1) : i - (s.skip || 1)] || '').replace(/^[,\s]+|[,\s]+$/g, '');
      if (v && v.length <= 40 && !/^\d|:$/.test(v)) return v;
    }
    return null;
  };
  let cityLab = lineField(config.line_fields?.city) || (NS ? null : labelled(L, /ciudad|localidad|city/, { maxLen: 30 }));
  let nbFromCity = null;
  if (cityLab && /\/|\s[-–]\s/.test(cityLab)) { [cityLab, nbFromCity] = cityLab.split(/\s*\/\/?\s*|\s+[-–]\s+/).map((x) => x.trim()); const isCity = (x) => PY_CITIES.some((c) => deburr(c) === deburr(x)); if (nbFromCity && isCity(nbFromCity) && !isCity(cityLab)) [cityLab, nbFromCity] = [nbFromCity, cityLab]; }
  const nbLab = NS ? null : labelled(L, /barrio|zona|neighborhood/, { maxLen: 30 });
  const ld = jsonLd(html).find((n) => n.address && typeof n.address === 'object' && n.address.addressLocality);
  let city = ov.city || cityLab || ld?.address?.addressLocality || null;
  let neighborhood = ov.neighborhood || lineField(config.line_fields?.neighborhood) || nbFromCity || nbLab || null;
  const street = lineField(config.line_fields?.address);
  if (city) { const p = placeIn(city, config); if (p.city) { city = p.city; neighborhood = neighborhood || p.neighborhood || null; } }
  if (!city) {
    const p = placeIn(title, config);
    const p2 = p.city || NS ? p : placeIn(L.slice(0, 60).join(' | '), config);   // project pages: menus name other projects' barrios
    city = p2.city || null; neighborhood = neighborhood || p2.neighborhood || null;
  }
  if (!city && config.default_city) { const p = placeIn(config.default_city, config); city = p.city || config.default_city; }
  if (city === 'Asunción' && !neighborhood) neighborhood = placeIn(`asuncion ${title}`, config).neighborhood || null;
  const [lat, lng] = ov.lat ? [ov.lat, ov.lng] : (config.no_pin ? [null, null] : geoIn(html));

  // description
  const descLab = (() => { const i = L.findIndex((l) => /^(descripci[oó]n|description|detalles|sobre el proyecto|el proyecto)\s*:?$/i.test(l)); return i >= 0 ? L.slice(i + 1, i + 40).join('\n') : null; })();
  const description = ov.description || (descLab && descLab.length > 60 ? descLab : null) || meta(html, 'og:description') || meta(html, 'description') || (() => {
    // no description field: start at the title line, else at the first real sentence (skips menus)
    let t0 = L.findIndex((l) => title && l.toLowerCase() === String(title).toLowerCase());
    if (t0 < 0) t0 = L.findIndex((l) => l.length >= 60);
    return L.slice(Math.max(0, t0), Math.max(0, t0) + 40).join('\n');
  })();

  // project status shown at the top of the page ("Totalmente vendido", "100% vendido") → not for sale any more
  if (config.sold_re && rx(config.sold_re).test(String(description || '').slice(0, 250))) return null;

  let images = ov.images || imagesIn(html, ref.url, config);
  if (!images.length) { const og = meta(html, 'og:image'); if (og && !IMG_BAD.test(og)) images = [config.keep_size ? og : fullSize(og)]; }
  const okPhone = (p) => (p && (C.prefix !== '595' || /^595\d{8,9}$/.test(p)) ? p : null);   // PY: 595 + 8–9 digits
  const phone = ov.phone || okPhone(whatsappFrom(html, C.prefix)) || (config.phone_from_tel ? okPhone(normalizePhone((html.match(/href=["']tel:([^"']+)["']/i) || [])[1], C.prefix)) : null);

  const slug = decodeURIComponent(new URL(ref.url).pathname).replace(/\/+$/, '').split('/').pop() || new URL(ref.url).hostname;
  const id = ov.id || (config.id_mode === 'url' ? ref.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '') : `${slug}${new URL(ref.url).hash ? '-' + new URL(ref.url).hash.slice(1) : ''}`).slice(0, 120);
  return {
    id, url: ref.url, title, description: description ? String(description).slice(0, 6000) : null,
    price: mny.price, currency: mny.currency, listingType, propertyType,
    bedrooms, bathrooms, parking, coveredArea, landArea,
    city, neighborhood, lat, lng, phone, images,
    address: street ? [street, neighborhood, city].filter(Boolean).join(', ') : null,
    extra: { page: ref.url },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await buildIndex(config);
  const win = list.slice(skip, skip + top);
  const items = await pool(win, Math.min(3, config.concurrency || 3), async (ref) => {
    const html = await fetchText(ref.url.replace(/#.*$/, ''), { headers: config.headers || {} });
    if (config.gone_re && rx(config.gone_re).test(html)) return null;
    // one-page sites with one section per project: <url>#<section id> → only that section's HTML
    const hash = (ref.url.match(/#(.+)$/) || [])[1];
    if (hash && config.section_split) {
      const ids = (config.index?.urls || []).map((u) => (String(u.url || u).match(/#(.+)$/) || [])[1]).filter(Boolean);
      const at = html.search(new RegExp(`id=["']${hash}["']`));
      if (at >= 0) {
        let end = html.length;
        for (const o of ids) { if (o === hash) continue; const j = html.search(new RegExp(`id=["']${o}["']`)); if (j > at && j < end) end = j; }
        const head = html.slice(0, html.search(/<body/i) + 1 || 0);
        return parseDetail(`${head}<body>${html.slice(at, end)}</body>`, ref, config);
      }
    }
    return parseDetail(html, ref, config);
  });
  return { total: list.length, items: items.filter(Boolean) };
}

const mapListing = (item, ctx) => siteRow(item, ctx);

export default { fetchPage, mapListing };
