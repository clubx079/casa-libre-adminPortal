// py3 batch (2026-12-01): generic site adapter for agency websites that publish one HTML page per
// listing (Next.js / PHP / static sites) with JSON-LD, OpenGraph meta and labelled text.
// Port of L:/wasi-scrape/tools/generic.mjs (detail parser) driven by config:
//   config.sitemaps   [url…]       sitemap.xml / sitemap index URLs whose <loc>s are listing pages
//   config.pages      [url…]       listing/search pages; "{n}" in a URL = page number (1…max_pages)
//   config.link_re    "regex"      which URLs are listing detail pages (required)
//   config.skip_re    "regex"      detail URLs to drop (e.g. duplicates)
//   config.max_pages  number       pagination cap for config.pages (default 30)
//   config.id_from    "slug"|"path"|"regex:<re>"  external id from the URL (default: last path segment)
//   config.img_re     "regex"      keep only images whose URL matches (the site's property photo host)
//   config.default_type / default_op ('sale'|'rent') / default_city / contact_phone / contact_name
//   config.foreign_re "regex"      text that marks a listing outside the country (row city → null, flagged)
// Also exports the shared helpers the other py3_* adapters use.
import { siteRow, fetchText, pool, num as kitNum, decodeEntities, stripHtml, deburr, normalizePhone, countryOf, isRentText } from './kit.js';

// ───────────── shared helpers (used by other py3_* adapters) ─────────────
export const uniq = (a) => [...new Set((a || []).filter(Boolean))];
export const abs = (h, base) => { try { const u = new URL(decodeEntities(String(h)).trim(), base); u.hash = ''; return u.href; } catch { return null; } };
export const textOf = (html) => (stripHtml(html) || '').replace(/\s+/g, ' ').trim();
export function metaTag(html, name) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i');
  const m = String(html || '').match(re);
  return m ? decodeEntities(m[1] ?? m[2] ?? '').trim() : '';
}
export function jsonLd(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1].trim()); out.push(...(Array.isArray(j) ? j : j['@graph'] ? j['@graph'] : [j])); } catch { /* skip */ }
  }
  return out;
}
export const sitemapLocs = (xml) => [...String(xml || '').matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]));

// "1.200.000" → 1200000, "65,62" → 65.62, "1,100" → 1100, "1.234,5" → 1234.5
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
export const int = (s) => { const n = num(s); return n === null ? null : Math.round(n); };

export function currencyOf(tok) {
  const t = String(tok || '').trim();
  if (/^(u\$s|us\$|usd|u\$d|\$us|u\$|d[oó]lar)/i.test(t)) return 'USD';
  if (/^(gs\.?|₲|pyg|guaran)/i.test(t)) return 'PYG';
  if (/^(eur|€)/i.test(t)) return 'EUR';
  if (t === '$') return 'USD';
  return t ? t.toUpperCase() : null;
}
const CUR_TOK = 'U\\$S|US\\$|U\\$D|\\$US|USD|U\\$|Gs\\.?|₲|PYG|EUR|€|\\$';
const NUM_TOK = '(?:\\d{1,3}(?:[.,\\s]\\d{3})+|\\d{3,})(?:[.,]\\d{1,2})?';
const PRE_RE = new RegExp(`(${CUR_TOK})\\s?(${NUM_TOK})(?!\\d|[.,]\\d)(?!\\s*(?:m²|m2|mts|metros|ha\\b|has\\b|hect|m\\b|%))`, 'gi');
const POST_RE = new RegExp(`(?<![\\d.,])(${NUM_TOK})\\s?(U\\$S|US\\$|USD|U\\$D|Gs\\.?|₲|PYG|EUR|€)(?![a-z])`, 'gi');
// First price in a text: "US$ 325.000" or "3.256.000 US$" (a number followed by m²/ha is an area).
export function findPrice(s) {
  const c = [];
  for (const m of String(s || '').matchAll(PRE_RE)) c.push({ i: m.index, text: m[0], value: num(m[2]), cur: currencyOf(m[1]) });
  for (const m of String(s || '').matchAll(POST_RE)) c.push({ i: m.index, text: m[0], value: num(m[1]), cur: currencyOf(m[2]) });
  return c.filter((x) => x.value && x.value >= 100).sort((a, b) => a.i - b.i)[0] || null;
}

// Paraguay cities / Asunción barrios found in a text (for listings whose page has no city field).
const PY_CITIES = ['Asunción', 'Luque', 'San Lorenzo', 'Lambaré', 'Fernando de la Mora', 'Mariano Roque Alonso', 'Capiatá', 'Limpio', 'Ñemby', 'Villa Elisa', 'San Antonio', 'Areguá', 'Itauguá', 'Ypacaraí', 'San Bernardino', 'Ciudad del Este', 'Hernandarias', 'Minga Guazú', 'Presidente Franco', 'Encarnación', 'Altos', 'Caacupé', 'Villarrica', 'Pedro Juan Caballero', 'Concepción', 'Coronel Oviedo', 'Itá', 'Guarambaré', 'Nueva Italia', 'Villeta', 'Atyrá', 'Emboscada', 'Piribebuy', 'Paraguarí', 'Ypané', 'J. Augusto Saldívar', 'Santa Rita', 'Salto del Guairá', 'Filadelfia', 'Loma Plata', 'General Artigas', 'Cambyretá', 'Capitán Miranda', 'Hohenau', 'Obligado', 'San Estanislao', 'Caaguazú', 'Nueva Asunción', 'Tobatí', 'Eusebio Ayala', 'Itacurubí de la Cordillera', 'Benjamín Aceval', 'Juan León Mallorquín', 'Yguazú', 'Los Cedrales', 'Carapeguá', 'Pilar', 'Ayolas', 'San Juan Bautista', 'Coronel Bogado', 'Fram', 'Natalio', 'Mbocayaty'];
const ASU_BARRIOS = ['Villa Morra', 'Carmelitas', 'Recoleta', 'Las Mercedes', 'Sajonia', 'Mburucuyá', 'Los Laureles', 'Herrera', 'Ycuá Satí', 'Manorá', 'Las Lomas', 'Mburicaó', 'Trinidad', 'Santa Teresa', 'Villa Aurelia', 'Mcal. López', 'Jara', 'Ciudad Nueva', 'Tembetary', 'Madame Lynch', 'Santo Domingo', 'Barrio Obrero', 'Vista Alegre', 'Bella Vista', 'Loma Pytã', 'San Cristóbal', 'Lomas de Mburucuyá', 'Puerto Sajonia', 'Banco San Miguel', 'Mariscal Estigarribia', 'Hipódromo', 'Pinozá', 'Ytay', 'Seminario', 'Ykua Sati'];
// city names match case-sensitively ("Altos" the city, not "techos altos"), all-caps texts case-insensitively
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const rxWord = (w, ci) => new RegExp(`(^|[^A-Za-z])${fold(w).replace(/\./g, '\\.').replace(/\s+/g, '\\s+')}([^A-Za-z]|$)`, ci ? 'i' : '');
export function findCity(...texts) {
  for (const t of texts) {
    const d = fold(t);
    if (!d.trim()) continue;
    const ci = !/[a-z]/.test(d);
    const barrio = ASU_BARRIOS.find((b) => b !== 'Bella Vista' && b !== 'San Cristóbal' && rxWord(b, ci).test(d)) || null;
    let best = null;
    for (const c of PY_CITIES) { const m = d.match(rxWord(c, ci)); if (m && (best === null || m.index < best.i || (m.index === best.i && c.length > best.c.length))) best = { c, i: m.index }; }
    if (best) return { city: best.c, neighborhood: best.c === 'Asunción' ? barrio : null };
    if (barrio) return { city: 'Asunción', neighborhood: barrio };
  }
  return { city: null, neighborhood: null };
}

export const IMG_BAD = /logo|icon|favicon|avatar|sprite|placeholder|no-?image|no-?photo|flag|marker|loader|loading|whatsapp|facebook|instagram|twitter|linkedin|youtube|tiktok|\/perfiles\/|\/empresas\/|\/agents?\/|\/asesor|\/team\/|\/staff\/|qr|badge|pixel|gravatar|emoji|\.svg(\?|$)|1x1|blank\.|spacer|captcha|maps\.googleapis|google\.com\/maps|\/flags?\/|thumbnail|-thumb|\/thumbs?\//i;
export const badImg = (u) => { try { const x = new URL(u); return IMG_BAD.test(x.pathname + x.search); } catch { return true; } };
export function pageImages(html, base) {
  const out = [];
  const push = (u0) => {
    let u = u0;
    const nx = String(u0).match(/\/_next\/image\/?\?(?:.*&)?url=([^&\s"']+)/i);   // Next.js optimizer → original
    if (nx) { try { u = decodeURIComponent(decodeEntities(nx[1])); } catch { /* keep */ } }
    const a = abs(u, base);
    if (a && /^https?:/i.test(a) && !badImg(a) && (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(a) || /\/(images?|img|fotos?|photos?|pictures?|media|uploads|storage)\//i.test(a))) out.push(a);
  };
  for (const m of String(html || '').matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const srcset = (tag.match(/\b(?:data-)?srcset\s*=\s*["']([^"']+)["']/i) || [])[1];
    const cands = ['data-src', 'data-lazy-src', 'data-original', 'data-large_image', 'data-full', 'data-zoom-image', 'data-image', 'src'].map((a) => (tag.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i')) || [])[1]).filter(Boolean).filter((x) => !/^data:/.test(x));
    if (srcset) { const big = srcset.split(/,\s+/).map((s) => s.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0]; if (big?.[0]) cands.unshift(big[0]); }
    if (cands[0]) push(cands[0]);
  }
  for (const m of String(html || '').matchAll(/<a\b[^>]+href=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/gi)) push(m[1]);
  for (const m of String(html || '').matchAll(/background(?:-image)?\s*:\s*url\(\s*["']?([^"')\s>]+\.(?:jpe?g|png|webp)(?:\?[^"')\s>]*)?)/gi)) push(m[1]);
  return uniq(out);
}

// "Label: value" pairs from the page text (Spanish real-estate vocabulary)
export function labelMap(t, numFirst = false) {
  const L = {};
  const grab = (key, re, pick = (m) => m[1]) => { if (L[key]) return; const m = t.match(re); if (m) L[key] = pick(m).trim(); };
  const N = '(\\d{1,4}(?:[.,]\\d{1,3})*)';
  if (numFirst) {   // sites that print "3 Habitaciones 2 Baños 146 m² Área"
    grab('bedrooms', /\b(\d{1,2})\s*(?:dormitorios?|habitaci[oó]n(?:es)?|dorms?\.?|bedrooms?|suites?)\b/i);
    grab('bathrooms', /\b(\d{1,2})\s*(?:baños?|banos?|bathrooms?)\b/i);
    grab('parking', /\b(\d{1,2})\s*(?:garajes?|cocheras?|estacionamientos?)\b/i);
    grab('area_m2', new RegExp(`${N}\\s*(?:m²|m2)\\s*(?:área|area|construidos?|cubiertos?)`, 'i'));
  }
  grab('bedrooms', /(?:dormitorios?|habitaciones?|dorm\.?|hab\.?|bedrooms?)\s*[:\-]?\s*(\d{1,2})\b/i);
  grab('bedrooms', /\b(\d{1,2})\s*(?:dormitorios?|habitaciones|dorms?\.?|hab\.?|bedrooms?|suites?)\b/i);
  grab('bathrooms', /(?:baños?|banos?|bathrooms?)\s*(?:completos?)?\s*[:\-]?\s*(\d{1,2})\b/i);
  grab('bathrooms', /\b(\d{1,2})\s*(?:baños?|banos|bathrooms?)\b/i);
  grab('parking', /(?:garajes?|cocheras?|estacionamientos?|parking)\s*[:\-]?\s*(\d{1,2})\b/i);
  grab('parking', /\b(\d{1,2})\s*(?:garajes?|cocheras?|estacionamientos?)\b/i);
  grab('area_m2', new RegExp(`(?:área construida|area construida|superficie construida|sup\\.? construida|superficie cubierta|metros construidos|construidos|construcci[oó]n)\\s*[:\\-]?\\s*${N}\\s*(?:m²|m2|mts2?|metros|mt2|m\\b)`, 'i'));
  grab('area_m2', new RegExp(`${N}\\s*(?:m²|m2|mts2?)\\s*(?:construidos|cubiertos|edificados|de construcci[oó]n)`, 'i'));
  grab('area_m2', new RegExp(`(?:superficie total|área total|area total|superficie|área|area|metraje)\\s*[:\\-]?\\s*${N}\\s*(?:m²|m2|mts2?|metros|mt2|m\\b)`, 'i'));
  grab('land_m2', new RegExp(`(?:terreno|área de terreno|superficie (?:del )?terreno|sup\\.? terreno|lote|superficie del lote)\\s*(?:de)?\\s*[:\\-]?\\s*${N}\\s*(m²|m2|mts2?|metros|ha|has|hectáreas|hectareas|mt2|m\\b)`, 'i'), (m) => `${m[1]} ${m[2]}`);
  grab('land_m2', new RegExp(`${N}\\s*(m²|m2|ha|hectáreas|hectareas)\\s*(?:de terreno|terreno)`, 'i'), (m) => `${m[1]} ${m[2]}`);
  grab('ref', /\b(?:c[oó]digo(?: de (?:propiedad|inmueble))?|referencia|ref\b\.?|id propiedad)\s*[:#.]?\s*([A-Z0-9\-_/]*\d[A-Z0-9\-_/]*)/i);
  grab('type', /(?:tipo de (?:inmueble|propiedad)|tipo)\s*[:\-]?\s*([A-Za-zÁÉÍÓÚáéíóúñÑ ]{3,30}?)(?=\s+(?:tipo|ubicaci|zona|barrio|ciudad|operaci|estado|precio|dormit|habitac|baños|área|superficie|descripci|asesor|caracter)|\s*$)/i);
  grab('description', /\bdescripci[oó]n(?: de la propiedad| del inmueble| general)?\s*:?\s+(.{40,3000}?)(?=\s+(?:caracter[ií]sticas|detalles|ubicaci[oó]n|amenities|contact[ao]|enviar|compartir|propiedades similares|propiedades relacionadas|mapa|asesor|consultar por)\b|$)/i);
  grab('operation', /(?:tipo de (?:negocio|operaci[oó]n)|operaci[oó]n|negocio|transacci[oó]n)\s*[:\-]?\s*(venta y alquiler|venta|alquiler|renta|anticr[eé]tico|arriendo)/i);
  grab('city', /(?:ciudad|localidad|city)\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ .'\-]{3,40}?)(?=\s+[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|\s{2}|$)/);
  grab('zone', /(?:barrio|zona)\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ0-9 .'\-]{3,40}?)(?=\s+[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|\s{2}|$)/);
  return L;
}
export function landM2(v) {
  if (!v) return null;
  const n = num(String(v).split(' ')[0]); if (n === null) return null;
  return /\b(ha|has|hect)/i.test(v) ? Math.round(n * 10000) : n;
}
const ldType = (n) => [].concat(n['@type'] || []).join(',').toLowerCase();
const ldImg = (v) => [].concat(v || []).map((i) => (typeof i === 'string' ? i : i?.url || i?.contentUrl || '')).filter(Boolean);
const first = (v) => (Array.isArray(v) ? v[0] : v);
function flattenLd(nodes) {
  const out = [];
  const walk = (n, d = 0) => {
    if (!n || typeof n !== 'object' || d > 6) return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, d + 1)); return; }
    out.push(n);
    for (const k of ['mainEntity', 'itemOffered', 'about', 'offers', 'containsPlace', '@graph']) if (n[k]) walk(n[k], d + 1);
  };
  walk(nodes);
  return out;
}
const LD_LISTING = /realestatelisting|product|offer|house|apartment|singlefamilyresidence|residence|accommodation|landform|place|realestate|individualproduct/i;

// First recognisable property type word in the texts (→ kit canonType understands it).
const TYPE_WORDS = /\b(loteamiento|fraccionamiento|terrenos?|lotes?|parcela|d[uú]plex|departamentos?|apartamentos?|depto|monoambiente|penthouse|flat|galp[oó]n|dep[oó]sito|oficinas?|local(?:es)? comercial(?:es)?|local|sal[oó]n comercial|edificio|campo|estancia|chacra|granja|quinta|condominio|barrio cerrado|casas?|chalet|residencia|vivienda|townhouse)\b/i;
export function guessType(...texts) {
  for (const t of texts) { const m = String(t || '').match(TYPE_WORDS); if (m) return m[1]; }
  return null;
}

// Parse one listing detail page → the siteRow() field object (f) plus a few raw extras.
export function parseDetail(html, url, config = {}) {
  const C = countryOf(config);
  const nodes = flattenLd(jsonLd(html));
  const listing = nodes.filter((n) => LD_LISTING.test(ldType(n)) && !/organization|realestateagent|website|webpage|breadcrumb|localbusiness$/i.test(ldType(n)));
  const L0 = listing[0] || {};
  const offer = [].concat(L0.offers || listing.find((n) => /offer/.test(ldType(n))) || [])[0] || {};
  const ps = offer.priceSpecification ? first(offer.priceSpecification) : {};
  const addr = first(L0.address || listing.map((n) => n.address).find(Boolean) || {}) || {};
  const geo = L0.geo || listing.map((n) => n.geo).find(Boolean) || {};
  let body = html.slice(Math.max(0, html.search(/<body/i)));
  if (config.body_cut_re) { const k = body.search(new RegExp(config.body_cut_re, 'i')); if (k > 0) body = body.slice(0, k); }
  const t = textOf(body.replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|li|h\d|span|td|dd|dt)>/gi, ' $&'));
  const L = labelMap(t, !!config.num_first);
  const h1 = textOf((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const titleTag = textOf((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const ogTitle = metaTag(html, 'og:title');
  const forced = config.title_from === 'h1' ? h1 : config.title_from === 'title' ? titleTag : '';
  let title = decodeEntities(forced || L0.name || ogTitle || h1 || titleTag || '').trim();
  if (config.title_re) { const m = html.match(new RegExp(config.title_re, 'i')); if (m) title = textOf(m[1]) || title; }
  if (config.title_strip) title = title.replace(new RegExp(config.title_strip, 'i'), '').trim();
  if (config.no_area) { delete L.area_m2; delete L.land_m2; }

  let price = config.no_price ? null : (offer.price ?? ps.price ?? L0.price ?? (metaTag(html, 'product:price:amount') || undefined));
  let cur = currencyOf(offer.priceCurrency || ps.priceCurrency || L0.priceCurrency || metaTag(html, 'product:price:currency') || '');
  if (!config.no_price && (price === undefined || price === null || price === '' || +price === 0)) {
    price = null;
    const ti = h1 ? t.indexOf(h1.slice(0, 30)) : -1;
    const zone = ti >= 0 ? t.slice(ti, ti + 1500) : t.slice(0, 4000);
    const pi = t.search(/precio/i);
    const m = findPrice(zone) || (pi >= 0 ? findPrice(t.slice(pi, pi + 300)) : null);
    if (m) { price = m.value; cur = cur || m.cur; }
  }
  const priceNum = typeof price === 'number' ? price : num(price);

  const imgsLd = uniq([...ldImg(L0.image), ...listing.flatMap((n) => ldImg(n.image)), ...ldImg(L0.photo)]);
  const imgsOg = [...String(html).matchAll(/<meta[^>]+(?:property|name)=["']og:image["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image["']/gi)].map((m) => decodeEntities(m[1] || m[2]));
  const imgsPage = pageImages(body, url);
  const imgRe = config.img_re ? new RegExp(config.img_re, 'i') : null;
  let images = uniq([...imgsLd, ...imgsOg, ...imgsPage].map((u) => abs(u, url))).filter((u) => u && !badImg(u));
  if (imgRe) images = images.filter((u) => imgRe.test(u));
  if (config.img_skip_re) { const sk = new RegExp(config.img_skip_re, 'i'); images = images.filter((u) => !sk.test(u)); }

  let desc = textOf(L0.description || metaTag(html, 'og:description') || metaTag(html, 'description') || '');
  if (L.description && (desc.length < 80 || (config.site_desc && desc.startsWith(config.site_desc)))) desc = textOf(L.description);
  const op = config.force_op || (() => {
    const s = [L.operation, url.replace(/^https?:\/\/[^/]+/, ''), title].filter(Boolean).join(' ');
    if (/alquiler|alquila|renta\b|arriendo/i.test(s) && !/venta/i.test(s)) return 'rent';
    if (/venta|vende/i.test(s)) return 'sale';
    if (/alquiler/i.test(desc.slice(0, 200)) && !/venta/i.test(desc.slice(0, 200))) return 'rent';
    return config.default_op || 'sale';
  })();
  const wa = (html.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\/?\?phone=|whatsapp:\/\/send\?phone=)(\+?\d{8,15})/i) || [])[1] || '';
  const tel = (html.match(/href=["']tel:([^"']+)["']/i) || [])[1] || '';
  const seller = L0.seller || offer.seller || L0.agent || {};
  const lat = geo.latitude ?? (metaTag(html, 'place:location:latitude') || null);
  const lng = geo.longitude ?? (metaTag(html, 'place:location:longitude') || null);
  const floor = L0.floorSize || listing.map((n) => n.floorSize).find(Boolean);
  let city = addr.addressLocality || L.city || null;
  let neighborhood = L.zone || null;
  if (!city) { const f = findCity(title, addr.streetAddress, desc, t.slice(0, 3000)); city = f.city; neighborhood = neighborhood || f.neighborhood; }
  // label counts above 10 are project totals ("84 departamentos", "76 unidades"), not a unit's rooms
  const cap = (v) => (v != null && Number(v) > 10 ? null : v);
  const bedrooms = cap(L0.numberOfBedrooms ?? (L0.numberOfRooms && !L.bedrooms ? L0.numberOfRooms : null) ?? int(L.bedrooms));
  L.bathrooms = cap(L.bathrooms);
  return {
    url, title, description: desc || null,
    price: priceNum, currency: priceNum ? (cur || C.currency) : null,
    listingType: op,
    propertyType: guessType(L.type, title, titleTag, url.replace(/^https?:\/\/[^/]+/, '').replace(/[-_/]/g, ' '), desc.slice(0, 300)) || config.default_type || null,
    bedrooms, bathrooms: L0.numberOfBathroomsTotal ?? L0.numberOfFullBathrooms ?? int(L.bathrooms), parking: int(L.parking) > 10 ? null : int(L.parking),
    coveredArea: num(floor?.value ?? floor) ?? num(L.area_m2), landArea: landM2(L.land_m2),
    city, neighborhood, address: addr.streetAddress || null,
    lat, lng,
    phone: (typeof seller === 'object' ? seller.telephone : '') || wa || tel.replace(/[^\d+]/g, '') || null,
    contactName: null,
    images,
    ref: L.ref || null,
    pageText: t,
  };
}

// ───────────── index: sitemaps + listing pages → detail URLs (stable order) ─────────────
const indexCache = new Map();
export async function indexUrls(config) {
  const key = JSON.stringify([config.base_url, config.urls, config.sitemaps, config.pages, config.link_re, config.skip_re]);
  const hit = indexCache.get(key);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const re = new RegExp(config.link_re, 'i');
  const skip = config.skip_re ? new RegExp(config.skip_re, 'i') : null;
  const base = config.base_url;
  const seen = new Set(); const list = [];
  const canon = (u) => { try { const x = new URL(u); x.hash = ''; x.host = x.host.replace(/^www\./, ''); x.pathname = x.pathname.replace(/\/$/, ''); return x.href; } catch { return u; } };
  const add = (u) => { if (!u || !re.test(u) || (skip && skip.test(u))) return false; const c = canon(u); if (seen.has(c)) return false; seen.add(c); list.push(u.replace(/#.*$/, '')); return true; };
  for (const u of config.urls || []) add(u);   // fixed pages (one-project sites)
  for (const sm of config.sitemaps || []) {
    const queue = [sm]; const done = new Set();
    while (queue.length && done.size < 30) {
      const u = queue.shift(); if (done.has(u)) continue; done.add(u);
      let xml = ''; try { xml = await fetchText(u); } catch { continue; }
      const locs = sitemapLocs(xml);
      if (/<sitemapindex/i.test(xml)) { queue.push(...locs); continue; }
      locs.forEach(add);
    }
  }
  for (const p of config.pages || []) {
    const paged = p.includes('{n}');
    const maxP = paged ? Number(config.max_pages) || 30 : 1;
    for (let n = 1; n <= maxP; n++) {
      let html = ''; try { html = await fetchText(p.replace('{n}', String(n))); } catch { break; }
      let added = 0;
      for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) { if (add(abs(m[1], base))) added++; }
      for (const m of html.matchAll(/["'](\/[a-z0-9_\-/]+)["']/gi)) { if (add(abs(m[1], base))) added++; }   // links inside RSC/JSON payloads
      if (!added && n > 1) break;
      if (paged && !added) break;
    }
  }
  if (config.sort !== false) list.sort();
  indexCache.set(key, { t: Date.now(), list });
  return list;
}

export function idFromUrl(url, config = {}) {
  const u = new URL(url);
  const mode = config.id_from || 'slug';
  if (String(mode).startsWith('regex:')) { const m = url.match(new RegExp(mode.slice(6), 'i')); if (m) return m[1]; }
  if (mode === 'path') return (u.pathname + u.search).replace(/^\/|\/$/g, '').replace(/[^a-zA-Z0-9]+/g, '-').slice(-100);
  const segs = u.pathname.split('/').filter(Boolean);
  return (segs[segs.length - 1] || u.host).slice(0, 100);
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await indexUrls(config);
  const win = list.slice(skip, skip + top);
  const items = await pool(win, 3, async (url) => {
    const html = await fetchText(url);
    const f = parseDetail(html, url, config);
    delete f.pageText;
    return f;
  });
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(item, ctx) {
  const config = ctx.config || {};
  const id = idFromUrl(item.url, config);
  // config.overrides: { "<url substring>": { city, neighborhood, propertyType, ... } } for facts a page
  // only shows as images (e.g. a project's location on a one-page developer site)
  const ov = Object.entries(config.overrides || {}).find(([k]) => item.url.includes(k))?.[1] || {};
  return siteRow({ ...item, ...ov, id, extra: { ref: item.ref || null } }, ctx);
}

export default { fetchPage, mapListing };
