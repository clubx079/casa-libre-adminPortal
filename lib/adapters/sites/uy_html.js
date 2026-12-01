// uy batch (2026-12-01): generic adapter for Uruguayan agency websites that publish one HTML page per listing.
// Port of the Dec 1 L:/wasi-scrape/tools/generic.mjs method (sitemap / listing pages → detail HTML with
// JSON-LD, OpenGraph meta and labelled text), driven by config:
//   config.sitemaps   [url…]     sitemap.xml URLs whose <loc>s include the listing pages
//   config.pages      [url…]     listing pages; "{n}" = page number (1…max_pages); walking stops when a page adds nothing
//   config.link_re    "regex"    which URLs are listing detail pages (required)
//   config.id_re      "regex"    group 1 = the external id from the URL (default: last number in the path, else the slug)
//   config.sort       'id_desc' (default, numeric ids) | 'url' | 'none' — the stable index order
//   config.img_re     "regex"    keep only images whose URL matches (the site's property photo host / path)
//   config.max_pages  number     (default 60) · config.gap_ms  pause between index pages (default 300)
//   config.default_type / default_op ('sale'|'rent') / default_city / contact_phone / contact_name
// Uruguay money: "U$S"/"USD"/"US$" = dollars, "$U"/"$"/"UYU" = pesos. Map pins only when the page itself has them
// (JSON-LD geo, Leaflet/Google map calls) and inside Uruguay.
// Also exports the shared helpers the other uy_* adapters use.
import { siteRow, fetchText, pool, decodeEntities, stripHtml, deburr, canonType, isRentText } from './kit.js';

// ───────────── shared helpers ─────────────
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uniq = (a) => [...new Set((a || []).filter(Boolean))];
export const abs = (h, base) => { try { const u = new URL(decodeEntities(String(h)).trim(), base); u.hash = ''; return u.href; } catch { return null; } };
export const textOf = (html) => (stripHtml(String(html || '').replace(/<(svg|noscript)[\s\S]*?<\/\1>/gi, ' ')) || '').replace(/\s+/g, ' ').trim();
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
  let t = String(s).replace(/\s*(?:m2|m²|mt2|mts2?|metros?|ha|has|hás)\b[\s\S]*$/i, '').replace(/[^\d.,]/g, '');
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
// "PUNTA CARRETAS" → "Punta Carretas" (all-caps place names only)
export const tidyName = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t && t === t.toUpperCase() && /[A-ZÁÉÍÓÚÑ]{3}/.test(t) ? t.toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|Las|Los|Y|En)\b/g, (w) => w.toLowerCase()).replace(/^([a-z])/, (c) => c.toUpperCase()) : t || null; };
export const int = (s) => { const n = num(s); return n === null ? null : Math.round(n); };

// Uruguayan currency tokens
export function uyCurrency(tok) {
  const t = String(tok || '').trim().toUpperCase();
  if (!t) return null;
  if (/U\$S|US\$|USD|U\$D|\$US|^U\$|DOLAR|DÓLAR|^US$/.test(t)) return 'USD';
  if (/\$U|UYU|UY\$|PESO|^\$$/.test(t)) return 'UYU';
  return null;
}
const CUR = 'U\\$S|US\\$|U\\$D|USD|U\\$|\\$U|UYU|UY\\$|\\$';
const NUMT = '(?:\\d{1,3}(?:[.,\\s]\\d{3})+|\\d{3,})(?:[.,]\\d{1,2})?';
const PRE_RE = new RegExp(`(${CUR})\\s?(${NUMT})(?!\\d|[.,]\\d)(?!\\s*(?:m²|m2|mts|metros|ha\\b|has\\b|hect|%))`, 'gi');
const POST_RE = new RegExp(`(?<![\\d.,])(${NUMT})\\s?(U\\$S|US\\$|USD|UYU)(?![a-z])`, 'gi');
// All prices in a text, in order: [{ i, value, currency, text }]
export function pricesIn(s) {
  const c = [];
  for (const m of String(s || '').matchAll(PRE_RE)) c.push({ i: m.index, text: m[0], value: num(m[2]), currency: uyCurrency(m[1]) });
  for (const m of String(s || '').matchAll(POST_RE)) c.push({ i: m.index, text: m[0], value: num(m[1]), currency: uyCurrency(m[2]) });
  return c.filter((x) => x.value && x.value >= 100).sort((a, b) => a.i - b.i);
}
export const findPrice = (s) => pricesIn(s)[0] || null;
// 1111111 / 9999999 style "consultar" placeholders
export const placeholderPrice = (v) => v != null && /^(1{5,}|9{6,}|12345\d*)$/.test(String(Math.round(Number(v))));

// Uruguay bounding box (drops theme default pins such as Miami or 0,0)
export const inUy = (lat, lng) => { const A = Number(String(lat ?? '').trim()), O = Number(String(lng ?? '').trim()); return Number.isFinite(A) && Number.isFinite(O) && A < -30 && A > -35.2 && O < -53 && O > -58.6 && !(O < -57.3 && A < -34.5) && !(O < -56.8 && A < -34.75); };   // the last two drop Buenos Aires / the river
// Map pin printed by the page itself: JSON-LD geo is handled by the caller; here Leaflet / Google Maps calls.
export function pagePin(html) {
  // JSON-LD blocks are skipped here: they often carry the agency's own office pin (RealEstateAgent / Organization)
  const s = String(html || '').replace(/<script[^>]+application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi, ' ');
  const pats = [
    /L\.marker\(\s*\[\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,2}\.\d{3,})\s*\]/,
    /setView\(\s*\[\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,2}\.\d{3,})\s*\]/,
    /LatLng\(\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,2}\.\d{3,})\s*\)/,
    /center\s*:\s*\[\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,2}\.\d{3,})\s*\]/,
    /["']?lat(?:itude)?["']?\s*[:=]\s*["']?(-?\d{1,2}\.\d{3,})["']?\s*,\s*["']?(?:lng|lon|long|longitude)["']?\s*[:=]\s*["']?(-?\d{1,2}\.\d{3,})/i,
    /data-lat(?:itude)?=["'](-?\d{1,2}\.\d{3,})["'][^>]*data-(?:lng|lon|long|longitude)=["'](-?\d{1,2}\.\d{3,})["']/i,
  ];
  for (const re of pats) { const m = s.match(re); if (m && inUy(m[1], m[2])) return [Number(m[1]), Number(m[2])]; }
  return [null, null];
}

export const IMG_BAD = /logo|icon|favicon|avatar|sprite|placeholder|no-?image|no-?photo|flag|marker|loader|loading|whatsapp|facebook|instagram|twitter|linkedin|youtube|tiktok|\/perfiles\/|\/empresas\/|\/agents?\/|\/asesor|\/team\/|\/staff\/|qr|badge|pixel|gravatar|emoji|\.svg(\?|$)|1x1|blank\.|spacer|captcha|maps\.googleapis|google\.com\/maps|\/flags?\/|banner|header|footer|fondo|background/i;
export function pageImages(html, base) {
  const out = [];
  const push = (u0) => {
    let u = u0;
    const nx = String(u0).match(/\/_next\/image\/?\?(?:.*&)?url=([^&\s"']+)/i);   // Next.js optimizer → original
    if (nx) { try { u = decodeURIComponent(decodeEntities(nx[1])); } catch { /* keep */ } }
    const a = abs(u, base);
    if (a && /^https?:/i.test(a) && !IMG_BAD.test(a) && (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(a) || /\/(images?|img|fotos?|photos?|pictures?|media|uploads|storage)\//i.test(a))) out.push(a);
  };
  for (const m of String(html || '').matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const srcset = (tag.match(/\b(?:data-)?srcset\s*=\s*["']([^"']+)["']/i) || [])[1];
    const cands = ['data-src', 'data-lazy-src', 'data-original', 'data-large_image', 'data-full', 'data-zoom-image', 'data-image', 'src'].map((a) => (tag.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i')) || [])[1]).filter(Boolean).filter((x) => !/^data:/.test(x));
    if (srcset) { const big = srcset.split(/,\s+/).map((s) => s.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0]; if (big?.[0]) cands.unshift(big[0]); }
    if (cands[0]) push(cands[0]);
  }
  for (const m of String(html || '').matchAll(/<a\b[^>]+href=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/gi)) push(m[1]);
  for (const m of String(html || '').matchAll(/(?:data-(?:bg|background|image|src|full|img)\s*=\s*["']|background(?:-image)?\s*:\s*url\(\s*["']?)([^"')\s>]+\.(?:jpe?g|png|webp)(?:\?[^"')\s>]*)?)/gi)) push(m[1]);
  return uniq(out);
}

// Spanish "Label: value" facts from page text
export function labelMap(t) {
  const L = {};
  const grab = (key, re) => { if (L[key] != null) return; const m = t.match(re); if (m) L[key] = m[1].trim(); };
  const N = '(\\d{1,5}(?:[.,]\\d{1,3})*)';
  grab('bedrooms', /\b(?:dormitorios?(?:\s*\/\s*habitaciones)?|habitaciones|dorms?\.?)(?!\s*(?:en\s*)?(?:suite|de\s*servicio))\s*:\s*(\d{1,2})\b/i);
  grab('bedrooms', /\b(\d{1,2})\s*(?:dormitorios?|habitaciones|dorms?\.?)(?!\s*(?:en\s*)?(?:suite|de\s*servicio))\b/i);
  grab('bedrooms', /\b(?:dormitorios?(?:\s*\/\s*habitaciones)?|habitaciones|dorms?\.?)(?!\s*(?:en\s*)?(?:suite|de\s*servicio))\s+(\d{1,2})\b(?!\s*(?:m2|m²|mts|m\b|\)|%|,\d|\.\d))/i);
  grab('bathrooms', /\b(?:baños?|banos?)\s*:\s*(\d{1,2})\b/i);
  grab('bathrooms', /\b(\d{1,2})\s*(?:baños?|banos?)\b/i);
  grab('bathrooms', /\b(?:baños?|banos?)\s+(\d{1,2})\b(?!\s*(?:m2|m²|mts|m\b|\)|%|,\d|\.\d))/i);
  grab('parking', /\b(?:garajes?|garages?|cocheras?|estacionamientos?)\s*:?\s*(\d{1,2})\b/i);
  grab('area', new RegExp(`(?:sup(?:erficie)?\\.?\\s*(?:construida|edificada|cubierta|propia|interior|habitable)|metros\\s*(?:construidos|edificados)|m2\\s*edificados|área\\s*(?:construida|edificada))\\s*:?\\s*${N}`, 'i'));
  grab('land', new RegExp(`(?:sup(?:erficie)?\\.?\\s*(?:del\\s*)?(?:terreno|solar|predio)|terreno|solar|área\\s*(?:del\\s*)?terreno)\\s*:?\\s*${N}\\s*(?:m|ha|há|hect)`, 'i'));
  grab('total', new RegExp(`(?:sup(?:erficie)?\\.?\\s*total|superficie|metros\\s*totales|área\\s*total)\\s*:?\\s*${N}\\s*m`, 'i'));
  grab('ref', /\b(?:ref(?:erencia)?\.?|c[oó]d(?:igo)?\.?|id)\s*[:#.]?\s*([A-Z]{0,4}-?\d{1,7})\b/i);
  grab('type', /\btipo(?:\s*de\s*(?:propiedad|inmueble))?\s*:?\s*(apartamento|casa|terreno|local|oficina|chacra|campo|galp[oó]n|dep[oó]sito|edificio|cochera|garaje|ph|solar|monoambiente)/i);
  grab('city', /\b(?:ciudad|localidad)\s*:\s*([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ .'-]{2,30}?)(?=\s{1,}[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|$|\s*\|)/);
  grab('zone', /\b(?:barrio|zona)\s*:\s*([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ .'-]{2,30}?)(?=\s{1,}[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|$|\s*\|)/);
  grab('dept', /\bdepartamento\s*:\s*([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ .'-]{2,30}?)(?=\s{1,}[A-ZÁÉÍÓÚ][a-záéíóú]+\s*:|$|\s*\|)/);
  return L;
}

// The first text that names a known property type → its canon word (never a whole title)
const KNOWN_TYPES = new Set(['loteamiento', 'terreno', 'dúplex', 'departamento', 'depósito', 'oficina', 'local comercial', 'edificio', 'campo', 'condominio', 'casa']);
export function knownType(...texts) {
  for (const t of texts) {
    if (!t) continue;
    const c = canonType(t);
    if (c && KNOWN_TYPES.has(c)) return c;
    const d = deburr(t);
    const m = d.match(/\b(apartamentos?|aptos?|monoambientes?|casas?|terrenos?|solar(?:es)?|lotes?|chacras?|campos?|locales?|oficinas?|galpon(?:es)?|depositos?|edificios?|penthouse|duplex|ph)\b/);
    if (m) { const c2 = canonType(m[1] === 'ph' ? 'casa' : m[1]); if (c2 && KNOWN_TYPES.has(c2)) return c2; }
  }
  return null;
}

// Operation from free text: 'sale' | 'rent' | null
export function opOf(...texts) {
  const t = deburr(texts.filter(Boolean).join(' '));
  const sale = /\bventa\b|\bvende|for sale|en-venta|\/venta/.test(t);
  const rent = /alquiler|alquila|arriendo|for rent|en-alquiler|\/alquiler|temporada|temporario/.test(t);
  if (sale && !rent) return 'sale';
  if (rent && !sale) return 'rent';
  if (sale && rent) return t.search(/\bventa\b|\bvende/) <= t.search(/alquil/) ? 'sale' : 'rent';
  return null;
}

// Uruguay departments + common localities (location fallback from titles / text)
export const UY_DEPTS = ['Montevideo', 'Canelones', 'Maldonado', 'Rocha', 'Colonia', 'San José', 'Florida', 'Lavalleja', 'Durazno', 'Flores', 'Soriano', 'Río Negro', 'Paysandú', 'Salto', 'Artigas', 'Rivera', 'Tacuarembó', 'Cerro Largo', 'Treinta y Tres'];
export const UY_PLACES = ['Punta del Este', 'La Barra', 'José Ignacio', 'Manantiales', 'Piriápolis', 'Punta Ballena', 'Pinares', 'San Carlos', 'Pan de Azúcar', 'Ciudad de la Costa', 'Solymar', 'Lagomar', 'El Pinar', 'Shangrilá', 'Atlántida', 'Las Piedras', 'La Paz', 'Pando', 'Salinas', 'Parque del Plata', 'Colonia del Sacramento', 'Carmelo', 'Nueva Helvecia', 'Juan Lacaze', 'La Paloma', 'La Pedrera', 'Punta del Diablo', 'Chuy', 'Mercedes', 'Fray Bentos', 'Young', 'Minas', 'Trinidad', 'Melo', 'Rivera', 'Salto', 'Paysandú', 'Tacuarembó', 'Florida', 'Durazno', 'Canelones', 'Maldonado', 'Rocha', 'Montevideo', 'Carrasco', 'Pocitos', 'Punta Carretas', 'Malvín', 'Buceo', 'Cordón', 'Centro', 'Prado', 'Parque Rodó', 'Ciudad Vieja', 'Tres Cruces', 'La Blanqueada', 'Punta Gorda', 'Unión', 'Aguada', 'Palermo', 'Barrio Sur', 'Parque Batlle', 'Villa Biarritz', 'Cerro', 'Sayago', 'Colón', 'Brazo Oriental', 'Atahualpa', 'Jacinto Vera', 'La Comercial', 'Goes', 'Reducto', 'Belvedere', 'Peñarol', 'Maroñas', 'Piedras Blancas', 'Manga', 'Paso Molino', 'Capurro', 'Bella Vista', 'Larrañaga', 'Mercado Modelo', 'Las Acacias', 'Puerto del Buceo', 'Carrasco Norte', 'Malvín Norte', 'Cordón Sur', 'Pocitos Nuevo', 'La Tahona', 'Barra de Carrasco', 'Parque Miramar', 'San José de Carrasco', 'Médanos de Solymar', 'Lomas de Solymar', 'Colinas de Solymar', 'El Tesoro', 'Playa Mansa', 'Playa Brava', 'Península', 'Aidy Grill', 'Beverly Hills', 'Cantegril', 'Roosevelt', 'San Rafael', 'Lugano', 'Golf', 'Rincón del Indio', 'Mansa', 'Brava', 'Portezuelo', 'Solanas', 'Sauce de Portezuelo', 'Ocean Park', 'Punta Colorada', 'Playa Verde', 'Playa Hermosa', 'Bella Vista', 'Las Flores', 'Balneario Buenos Aires', 'Chihuahua', 'Laguna del Sauce', 'Pueblo Garzón', 'Garzón', 'Pueblo Edén', 'Barra de Maldonado', 'El Chorro', 'Montoya', 'La Juanita', 'Santa Mónica', 'Laguna Garzón', 'Carmelo'];
const MVD_BARRIOS = new Set(['carrasco', 'cerrito', 'cerrito de la victoria', 'carrasco este', 'carrasco sur', 'malvin sur', 'buceo norte', 'pocitos viejo', 'punta carretas sur', 'pocitos', 'punta carretas', 'malvin', 'buceo', 'cordon', 'centro', 'prado', 'parque rodo', 'ciudad vieja', 'tres cruces', 'la blanqueada', 'punta gorda', 'union', 'aguada', 'palermo', 'barrio sur', 'parque batlle', 'villa biarritz', 'cerro', 'sayago', 'colon', 'brazo oriental', 'atahualpa', 'jacinto vera', 'la comercial', 'goes', 'reducto', 'belvedere', 'penarol', 'maronas', 'piedras blancas', 'manga', 'paso molino', 'capurro', 'larranaga', 'mercado modelo', 'las acacias', 'puerto del buceo', 'carrasco norte', 'malvin norte', 'cordon sur', 'pocitos nuevo', 'parque batlle', 'villa espanola', 'la figurita', 'arroyo seco', 'bella vista', 'la teja', 'nuevo paris', 'tres ombues', 'villa dolores', 'centro sur', 'barrio sur', 'punta de rieles', 'flor de maronas', 'ituzaingo', 'castro', 'perez castellanos', 'villa munoz', 'figurita', 'la blanqueada', 'cordon norte', 'prado norte', 'aires puros', 'paso de la arena', 'casabo', 'lezica', 'colon', 'melilla', 'casavalle', 'conciliacion', 'mercado modelo']);
const PDE_ZONES = new Set(['peninsula', 'playa mansa', 'playa brava', 'mansa', 'brava', 'aidy grill', 'beverly hills', 'cantegril', 'roosevelt', 'san rafael', 'lugano', 'golf', 'rincon del indio', 'pinares', 'el tesoro', 'la barra', 'manantiales', 'jose ignacio', 'punta ballena', 'montoya', 'el chorro', 'la juanita', 'parada', 'marly', 'chiverta', 'tio tom', 'las delicias', 'laguna del diario', 'punta piedras', 'solanas', 'portezuelo', 'barra de maldonado', 'la arbolada', 'los aromos', 'cantamar', 'ocean park', 'punta del este', 'puerto', 'el placer']);
export const isMvdBarrio = (z) => MVD_BARRIOS.has(deburr(z));
export const isPdeZone = (z) => PDE_ZONES.has(deburr(z));
// A zone name alone → { city, neighborhood }
export function placeOf(zone, fallbackCity = null) {
  const z = String(zone || '').replace(/\s+/g, ' ').trim();
  if (!z) return { city: fallbackCity || null, neighborhood: null };
  if (UY_DEPTS.some((d) => deburr(d) === deburr(z)) && deburr(z) !== 'florida') return { city: z, neighborhood: null };
  if (isMvdBarrio(z)) return { city: 'Montevideo', neighborhood: z };
  if (isPdeZone(z) && deburr(z) !== 'punta del este') return { city: 'Punta del Este', neighborhood: z };
  return { city: z, neighborhood: null };
}
// "Pocitos Montevideo" / "Salinas Canelones" / "Maldonado Maldonado" (zone + department) → { city, neighborhood, province }
export function zoneDept(s, fallbackCity = null) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return { city: fallbackCity, neighborhood: null, province: null };
  for (const d of UY_DEPTS) {
    const dd = deburr(d), tt = deburr(t);
    if (tt === dd) return { city: d, neighborhood: null, province: d };
    if (tt.endsWith(' ' + dd)) {
      const zone = t.slice(0, t.length - d.length).replace(/[\s,/-]+$/, '').trim();
      if (dd === 'montevideo') return { city: 'Montevideo', neighborhood: zone || null, province: 'Montevideo' };
      if (dd === 'maldonado' && isPdeZone(zone) && deburr(zone) !== 'punta del este') return { city: 'Punta del Este', neighborhood: zone, province: d };
      return { city: zone || d, neighborhood: null, province: d };
    }
  }
  return { ...placeOf(t, fallbackCity), province: null };
}

// First known place named in a text
export function findPlace(...texts) {
  for (const t of texts) {
    const d = deburr(t);
    if (!d) continue;
    let best = null;
    for (const c of UY_PLACES) { const re = new RegExp(`(^|[^a-z])${deburr(c).replace(/\s+/g, '\\s+')}([^a-z]|$)`); const m = d.match(re); if (m && (best === null || m.index < best.i || (m.index === best.i && c.length > best.c.length))) best = { c, i: m.index }; }
    if (best) return placeOf(best.c);
  }
  return { city: null, neighborhood: null };
}

export const waFrom = (html) => (String(html || '').match(/(?:wa\.me\/|api\.whatsapp\.com\/send\/?\?phone=|whatsapp:\/\/send\?phone=)\+?(\d{8,15})/i) || [])[1] || null;
export const telFrom = (html) => (String(html || '').match(/href=["']tel:([+\d\s().-]{8,20})["']/i) || [])[1] || null;

// ───────────── index (sitemap / listing pages) ─────────────
const idxCache = new Map();
export function idFromUrl(url, config) {
  if (config.id_re) { const m = String(url).match(new RegExp(config.id_re)); if (m) return m[1]; }
  const p = (() => { try { return new URL(url).pathname; } catch { return String(url); } })();
  const nums = [...p.matchAll(/(\d{2,})/g)].map((m) => m[1]);
  if (nums.length) return nums[nums.length - 1];
  return p.replace(/\/+$/, '').split('/').pop().slice(0, 80);
}
export async function buildIndex(config, { extract } = {}) {
  const key = JSON.stringify([config.base_url, config.sitemaps, config.pages, config.link_re]);
  const c = idxCache.get(key);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const base = String(config.base_url || '').replace(/\/+$/, '') + '/';
  const linkRe = new RegExp(config.link_re, 'i');
  const skipRe = config.skip_re ? new RegExp(config.skip_re, 'i') : null;
  const found = new Map();   // id → url
  const add = (u) => {
    const a = abs(u, base);
    if (!a || !linkRe.test(a) || (skipRe && skipRe.test(a))) return false;
    const url = a.replace(/^http:/, 'https:');
    const id = idFromUrl(url, config);
    if (!id || found.has(id)) return false;
    found.set(id, url);
    return true;
  };
  const gap = Number(config.gap_ms ?? 300);
  for (const sm of config.sitemaps || []) {
    try {
      const xml = await fetchText(sm);
      const locs = sitemapLocs(xml);
      const subs = locs.filter((l) => /\.xml(\?|$)/i.test(l));
      for (const l of locs) add(l);
      for (const s of subs.slice(0, 20)) { try { for (const l of sitemapLocs(await fetchText(s))) add(l); } catch { /* skip */ } await sleep(gap); }
    } catch { /* sitemap missing */ }
  }
  const maxPages = Number(config.max_pages || 60);
  for (const tpl of config.pages || []) {
    for (let n = 1; n <= (tpl.includes('{n}') ? maxPages : 1); n++) {
      let html;
      try { html = await fetchText(tpl.replace('{n}', String(n))); } catch { break; }
      let added = 0;
      const hrefs = extract ? extract(html) : [...html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)].map((m) => m[1]);
      for (const h of hrefs) if (add(h)) added++;
      if (!added) break;
      if (gap) await sleep(gap);
    }
  }
  let list = [...found.entries()].map(([id, url]) => ({ id, url }));
  const sort = config.sort || 'id_desc';
  if (sort === 'id_desc') list.sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0) || String(a.url).localeCompare(String(b.url)));
  else if (sort === 'url') list.sort((a, b) => String(a.url).localeCompare(String(b.url)));
  idxCache.set(key, { t: Date.now(), list });
  return list;
}

// ───────────── generic detail parser ─────────────
const LD_LISTING = /realestatelisting|product|offer|residence|house|apartment|singlefamilyresidence|accommodation|place|landform|lodgingbusiness/i;
const ldType = (n) => [].concat(n?.['@type'] || []).join(',').toLowerCase();
function flattenLd(nodes) {
  const out = [];
  const walk = (n, d = 0) => { if (!n || typeof n !== 'object' || d > 4) return; if (Array.isArray(n)) { n.forEach((x) => walk(x, d + 1)); return; } if (n['@type']) out.push(n); for (const k of ['mainEntity', 'about', 'itemOffered', '@graph']) if (n[k]) walk(n[k], d + 1); };
  walk(nodes);
  return out;
}
const ldImg = (v) => [].concat(v || []).flatMap((x) => (typeof x === 'string' ? [x] : x?.url || x?.contentUrl ? [x.url || x.contentUrl] : []));

export function parseGeneric(html, ref, config = {}) {
  const base = String(config.base_url || ref.url);
  const nodes = flattenLd(jsonLd(html));
  const listing = nodes.filter((n) => LD_LISTING.test(ldType(n)) && !/organization|realestateagent|website|webpage|breadcrumb|localbusiness$/i.test(ldType(n)));
  const L0 = listing[0] || {};
  const offer = [].concat(L0.offers || listing.find((n) => /offer/.test(ldType(n))) || [])[0] || {};
  const geo = L0.geo || listing.map((n) => n.geo).find(Boolean) || {};
  const addr = [].concat(L0.address || listing.map((n) => n.address).find(Boolean) || [])[0] || {};
  const cut = config.cut_re ? new RegExp(config.cut_re, 'i') : /propiedades\s+similares|similares|tambi[eé]n te puede interesar|otras propiedades|<footer/i;
  const body0 = html.slice(Math.max(0, html.search(/<body/i)));
  const ci = body0.search(cut);
  const body = ci > 2000 ? body0.slice(0, ci) : body0;
  const t = textOf(body);
  const L = labelMap(t);
  const h1 = textOf((body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const ogTitle = metaTag(html, 'og:title');
  const titleTag = textOf((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const title = decodeEntities(h1 || L0.name || ogTitle || titleTag).replace(/\s+/g, ' ').trim();
  // price: JSON-LD offer → meta → text near the title
  let price = num(offer.price ?? offer.priceSpecification?.price ?? L0.price);
  let currency = uyCurrency(offer.priceCurrency || offer.priceSpecification?.priceCurrency || '') || null;
  if (!price) {
    const pm = metaTag(html, 'product:price:amount');
    if (pm) { price = num(pm); currency = uyCurrency(metaTag(html, 'product:price:currency')); }
  }
  if (!price) {
    const ti = h1 ? t.indexOf(h1.slice(0, 30)) : -1;
    const zone = ti >= 0 ? t.slice(Math.max(0, ti - 300), ti + 1500) : t.slice(0, 4000);
    const p = findPrice(zone) || (/precio/i.test(t) ? findPrice(t.slice(t.search(/precio/i), t.search(/precio/i) + 300)) : null);
    if (p) { price = p.value; currency = p.currency; }
  }
  if (placeholderPrice(price)) price = null;
  // images
  const imgRe = config.img_re ? new RegExp(config.img_re, 'i') : null;
  const imgsLd = uniq([...ldImg(L0.image), ...listing.flatMap((n) => ldImg(n.image)), ...ldImg(L0.photo)]);
  const ogImgs = [...html.matchAll(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/gi)].map((m) => decodeEntities(m[1]));
  let images = uniq([...imgsLd, ...ogImgs, ...pageImages(body, base)].map((u) => abs(u, base)).filter(Boolean));
  if (imgRe) images = images.filter((u) => imgRe.test(u));
  images = images.filter((u) => !IMG_BAD.test(u));
  // pin
  let [lat, lng] = inUy(geo.latitude, geo.longitude) ? [Number(geo.latitude), Number(geo.longitude)] : pagePin(html);
  // place
  let city = addr.addressLocality || L.city || null;
  let neighborhood = L.zone || (addr.addressRegion && isMvdBarrio(String(addr.addressRegion).trim()) ? String(addr.addressRegion).trim() : null);
  if (!city && neighborhood) ({ city, neighborhood } = placeOf(neighborhood, config.default_city));
  if (!city) { const f = findPlace(title, (L0.description || '').slice(0, 200)); city = f.city; neighborhood = neighborhood || f.neighborhood; }
  if (city && !neighborhood && isMvdBarrio(city)) { neighborhood = city; city = 'Montevideo'; }
  const description = stripHtml(L0.description || '') || (() => { const d = (body.match(/<div[^>]+(?:class|id)=["'][^"']*(?:descrip|description)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1]; return d ? stripHtml(d) : null; })() || metaTag(html, 'og:description') || metaTag(html, 'description') || null;
  // operation: structured data / URL / title, else the badge next to the title ("Alquiler · Casa", "$U 23.000 / mes")
  const ti0 = h1 ? t.indexOf(h1.slice(0, 30)) : -1;
  const near = ti0 >= 0 ? t.slice(Math.max(0, ti0 - 200), ti0 + h1.length + 300) : '';
  const listingType = opOf(L0.category, String(offer.businessFunction || '').replace(/.*#/, '').replace(/LeaseOut/i, 'alquiler').replace(/Sell/i, 'venta'), ref.url, title, ogTitle)
    || opOf(near) || (/\/\s*mes\b/i.test(near) ? 'rent' : null) || config.default_op || 'sale';
  const area = num(L0.floorSize?.value ?? L0.floorSize) ?? num(L.area) ?? num(L.total);
  return {
    id: ref.id,
    url: ref.url,
    title,
    description,
    price,
    currency: price ? (currency || config.default_currency || 'USD') : null,
    listingType,
    propertyType: L.type || knownType(title) || ({ apartment: 'departamento', house: 'casa', singlefamilyresidence: 'casa', residence: 'casa' })[ldType(L0).split(',')[0]] || config.default_type || title,
    bedrooms: num(L0.numberOfBedrooms ?? L0.numberOfRooms) ?? int(L.bedrooms),
    bathrooms: num(L0.numberOfBathroomsTotal ?? L0.numberOfFullBathrooms) ?? int(L.bathrooms),
    parking: int(L.parking),
    coveredArea: area,
    landArea: num(L.land),
    city,
    neighborhood,
    address: addr.streetAddress || null,
    lat, lng,
    phone: waFrom(body) || null,
    images,
    extra: { ref: L.ref || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await buildIndex(config);
  const win = list.slice(skip, skip + top);
  const items = await pool(win, Math.min(3, Number(config.concurrency || 3)), async (ref) => parseGeneric(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(item, ctx) {
  const it = { ...item };
  if (ctx?.config?.no_page_phone) it.phone = null;
  if (!canonType(it.propertyType) && ctx?.config?.default_type) it.propertyType = ctx.config.default_type;
  if (it.listingType !== 'rent' && it.listingType !== 'sale') it.listingType = isRentText(it.title) ? 'rent' : 'sale';
  return siteRow(it, ctx);
}

export default { fetchPage, mapListing };
