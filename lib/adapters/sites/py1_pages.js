// py1_pages — generic "index page → detail page" adapter for small agency / developer sites whose
// listings are plain server-rendered pages (WordPress pages, Astro, Laravel, PHP...). Configured per
// site; also exports the shared HTML helpers the other py1_* adapters use.
//
// config:
//   base_url        site root
//   index_urls      pages that link every listing (default [base_url]); stable order = page order
//   link_re         regex (string) a detail URL must match (absolute URL, same host)
//   link_exclude_re regex (string) to drop matches (categories, pagination...)
//   img_re          regex (string) an image URL must match to count as a property photo (default wp uploads)
//   img_exclude_re  extra regex of images to drop
//   content_start / content_end  optional text markers to cut the page's main content
//   title_strip_re  regex removed from the title (site name suffix...)
//   default_type, default_city, listing_type ('sale'|'rent'), contact_phone, contact_name
//   detect_price    true → take the first "US$ n" / "Gs. n" / "₲ n" amount in the content as the price
import { siteRow, fetchText, pool, stripHtml, decodeEntities, parseMoney, canonType, isRentText, whatsappFrom, countryOf, num, deburr } from './kit.js';

// ---------- shared helpers ----------
const CACHE = new Map();
export async function cached(key, fn, ttl = 10 * 60 * 1000) {
  const c = CACHE.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn();
  CACHE.set(key, { t: Date.now(), v });
  return v;
}
export const abs = (h, base) => { try { const u = new URL(decodeEntities(String(h)).trim(), base); u.hash = ''; return u.href; } catch { return null; } };
export const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
export function meta(html, name) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i');
  const m = String(html || '').match(re);
  return m ? decodeEntities(m[1] || m[2] || '').trim() : '';
}
export function jsonLd(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1].trim()); out.push(...(Array.isArray(j) ? j : j['@graph'] ? j['@graph'] : [j])); } catch { /* skip */ }
  }
  return out;
}
export const tagText = (html, tag) => { const m = String(html || '').match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')); return m ? (stripHtml(m[1]) || '').replace(/\s+/g, ' ').trim() : ''; };
export const plain = (html) => (stripHtml(String(html || '').replace(/<(head|nav|header|footer|noscript|svg|form)\b[\s\S]*?<\/\1>/gi, ' ')) || '');
export const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// WordPress thumbnail → full size (foo-300x200.jpg → foo.jpg; -scaled kept)
export const fullWp = (u) => String(u).replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|gif)(?:\?|$))/i, '');
const BAD_IMG = /logo|favicon|icon|sprite|placeholder|whatsapp|wpp|avatar|flag|bandera|loader|spinner|\.svg(\?|$)|\.gif(\?|$)|blank\.|pixel|marker|pin\.|mapa?[-_.]|banner-?footer|cropped-/i;
const THUMB = /elementor\/thumbs\//i;   // Elementor resized copies: used only when the page has nothing else
// Image URLs on a page (src, data-src, srcset biggest, background-image, <a href> to images)
export function pageImages(html, base, { include = /\.(jpe?g|png|webp)(\?|$)/i, exclude = null, wp = true } = {}) {
  const h = String(html || '');
  const raw = [];
  // Elementor background slideshows / galleries keep their photos in data-settings JSON ("url":"https:\/\/…")
  for (const m of h.matchAll(/(?:&quot;|")url(?:&quot;|"):(?:&quot;|")(https?:\\?\/\\?\/[^"&]+?\.(?:jpe?g|png|webp))(?:&quot;|")/gi)) raw.push(m[1].replace(/\\\//g, '/'));
  for (const m of h.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const ss = tag.match(/\b(?:data-)?srcset=["']([^"']+)["']/i);
    if (ss) {
      const best = ss[1].split(',').map((p) => p.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0];
      if (best) raw.push(best[0]);
    }
    for (const a of tag.matchAll(/\b(?:data-src|data-lazy-src|data-original|data-large_image|src)=["']([^"']+)["']/gi)) raw.push(a[1]);
  }
  for (const m of h.matchAll(/background(?:-image)?\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) raw.push(m[1]);
  for (const m of h.matchAll(/<a\b[^>]+href=["']([^"']+\.(?:jpe?g|png|webp))["']/gi)) raw.push(m[1]);
  for (const m of h.matchAll(/data-(?:bg|background|image|full|zoom-image)=["']([^"']+\.(?:jpe?g|png|webp)[^"']*)["']/gi)) raw.push(m[1]);
  const out = [];
  const thumbs = [];
  const seen = new Set();
  for (let u of raw) {
    if (!u || /^data:/i.test(u)) continue;
    u = abs(u, base);
    if (!u || !/^https?:/i.test(u)) continue;
    if (wp) u = fullWp(u);
    if (!include.test(u) || BAD_IMG.test(u) || (exclude && exclude.test(u))) continue;
    const k = u.replace(/^https?:\/\/(www\.)?/, '');
    if (seen.has(k)) continue;
    seen.add(k);
    (THUMB.test(u) ? thumbs : out).push(u);
  }
  return out.length ? out : thumbs;
}
// All same-host links of a page matching a regex, in page order, deduped.
export function links(html, base, re, exclude) {
  const host = hostOf(base);
  const out = [];
  const seen = new Set();
  for (const m of String(html || '').matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) {
    const u = abs(m[1], base);
    if (!u || hostOf(u) !== host) continue;
    const k = u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    if (seen.has(k)) continue;
    if (re && !re.test(u)) continue;
    if (exclude && exclude.test(u)) continue;
    seen.add(k);
    out.push(u);
  }
  return out;
}
// "3 dormitorios", "2 baños", "120 m²" from free text
export function textNums(t) {
  const s = String(t || '');
  const pick = (re) => { const m = s.match(re); return m ? num(m[1]) : null; };
  return {
    bedrooms: pick(/(\d{1,2})\s*(?:dormitorios?|dorm\.?|habitaciones|habitación|hab\.|recámaras|suites?)\b/i),
    bathrooms: pick(/(\d{1,2})\s*(?:baños?|banos?)\b/i),
    parking: pick(/(\d{1,2})\s*(?:cocheras?|estacionamientos?|garajes?)\b/i),
    covered: pick(/(?:sup(?:erficie)?\.?\s*(?:construida|cubierta|edificada)|área construida|construcci[oó]n)\s*:?\s*([\d.,]+)\s*m/i),
    land: pick(/(?:sup(?:erficie)?\.?\s*(?:del?\s*)?(?:terreno|lote)|terreno(?: de)?|lote(?: de)?|superficie(?: total)?(?: de)?)\s*:?\s*([\d.,]+)\s*m(?:2|²|ts|\b)/i),
  };
}
const MONEY_RE = /(US\$|U\$S|USD|u\$d|Gs\.?|₲)\s*([\d][\d.,]{3,})/i;
export const firstMoney = (t, cur = 'PYG') => { const m = String(t || '').match(MONEY_RE); return m ? parseMoney(m[0], cur) : { price: null, currency: null }; };

// First property-type keyword found in the texts → canon type (null when none).
const TYPE_RE = /\b(loteamiento|fraccionamiento|urbanizacion|terrenos?|lotes?|parcelas?|duplex|departamentos?|apartamentos?|deptos?|monoambientes?|penthouse|galpon(?:es)?|depositos?|oficinas?|locales? comerciales?|local|salon comercial|edificio|estancia|campo|chacra|granja|quinta|condominio|barrio cerrado|casas?|residencias?|vivienda|townhouses?)\b/;
export function typeOf(...texts) {
  for (const t of texts) {
    const d = deburr(t).replace(/residencias? en altura|torre residencial/g, 'departamentos');
    const m = d.match(TYPE_RE);
    if (!m) continue;
    const c = canonType(m[1].replace('urbanizacion', 'loteamiento'));
    // "Edificio residencial con departamentos…" sells the units
    return c === 'edificio' && /departamento|dpto|monoambiente|unidades|dormitorio/.test(d) ? 'departamento' : c;
  }
  return null;
}

// Paraguay towns/cities, longest first (used only to read a city out of the site's own text).
export const PY_CITIES = ['Mariano Roque Alonso', 'Fernando de la Mora', 'Pedro Juan Caballero', 'Presidente Franco', 'Ciudad del Este', 'Mariscal Estigarribia', 'Juan Leon Mallorquin', 'Benjamin Aceval', 'Capitan Miranda', 'San Juan Bautista', 'Salto del Guaira', 'Coronel Oviedo', 'San Bernardino', 'Eusebio Ayala', 'Minga Guazu', 'Hernandarias', 'Villa Elisa', 'San Lorenzo', 'San Antonio', 'Encarnacion', 'Concepcion', 'Villarrica', 'Caaguazu', 'Paraguari', 'Carapegua', 'Guarambare', 'Emboscada', 'Nueva Italia', 'Limpio', 'Lambare', 'Asuncion', 'Capiata', 'Itaugua', 'Aregua', 'Ypacarai', 'Ypane', 'Caacupe', 'Luque', 'Nemby', 'Villeta', 'Altos', 'Atyra', 'Tobati', 'Piribebuy', 'Pilar', 'Ayolas', 'Filadelfia', 'Loma Plata', 'Santa Rita', 'Hohenau', 'Obligado', 'Bella Vista', 'Cambyreta', 'Katuete', 'San Pedro', 'Itacurubi', 'Ita', 'Yaguaron', 'Escobar', 'Sapucai', 'Coronel Bogado', 'Tomas Romero Pereira', 'Santani', 'Horqueta', 'Belen', 'Puerto Casado', 'Valenzuela', 'Arroyos y Esteros', 'Juan Augusto Saldivar', 'J. Augusto Saldivar', 'J A Saldivar', 'Areguá'];
const CITY_NAMES = { Asuncion: 'Asunción', Lambare: 'Lambaré', Capiata: 'Capiatá', Itaugua: 'Itauguá', Aregua: 'Areguá', Areguá: 'Areguá', Ypacarai: 'Ypacaraí', Ypane: 'Ypané', Caacupe: 'Caacupé', Nemby: 'Ñemby', Encarnacion: 'Encarnación', Concepcion: 'Concepción', Caaguazu: 'Caaguazú', Paraguari: 'Paraguarí', Carapegua: 'Carapeguá', Guarambare: 'Guarambaré', 'Minga Guazu': 'Minga Guazú', 'Salto del Guaira': 'Salto del Guairá', 'Capitan Miranda': 'Capitán Miranda', 'Benjamin Aceval': 'Benjamín Aceval', Atyra: 'Atyrá', Tobati: 'Tobatí', Ita: 'Itá', Yaguaron: 'Yaguarón', Sapucai: 'Sapucai', Cambyreta: 'Cambyretá', Katuete: 'Katueté', Itacurubi: 'Itacurubí', Belen: 'Belén', Santani: 'San Estanislao', 'Juan Augusto Saldivar': 'J. Augusto Saldívar', 'J. Augusto Saldivar': 'J. Augusto Saldívar', 'J A Saldivar': 'J. Augusto Saldívar', 'Tomas Romero Pereira': 'Tomás Romero Pereira', 'Juan Leon Mallorquin': 'Juan León Mallorquín' };
export function findCity(...texts) {
  for (const t of texts) {
    const d = ' ' + deburr(t).replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    for (const c of PY_CITIES) {
      const k = ' ' + deburr(c) + ' ';
      // street names ("Avda. Eusebio Ayala", "calle San Lorenzo", "Mcal. Estigarribia") are not the city
      for (let i = d.indexOf(k); i >= 0; i = d.indexOf(k, i + 1)) {
        if (!/(?:^| )(?:av|avda|avenida|calle|c|esq|esquina|ruta|mcal|mariscal|gral|general|tte|cnel|dr|pje|pasaje|barrio|bo|y) $/.test(d.slice(Math.max(0, i - 12), i + 1))) return CITY_NAMES[c] || c;
      }
    }
    // well-known Asunción barrios / Gran Asunción zones named without the city
    for (const [k, city] of BARRIOS) if (d.includes(' ' + k + ' ')) return city;
  }
  return null;
}
const BARRIOS = [['barrio mariscal', 'Asunción'], ['ycua sati', 'Asunción'], ['ykua sati', 'Asunción'], ['villa morra', 'Asunción'], ['recoleta', 'Asunción'], ['carmelitas', 'Asunción'], ['las mercedes', 'Asunción'], ['mburucuya', 'Asunción'], ['los laureles', 'Asunción'], ['manora', 'Asunción'], ['sajonia', 'Asunción'], ['villa aurelia', 'Asunción'], ['las carmelitas', 'Asunción'], ['mburicao', 'Asunción'], ['trinidad', 'Asunción'], ['surubi i', 'Mariano Roque Alonso'], ['surubii', 'Mariano Roque Alonso']];
// Fetch a window of an index list with bounded concurrency; returns { total, items } (failed → dropped).
export async function windowed(list, skip, top, fn, conc = 3) {
  const win = list.slice(skip, skip + top);
  const items = await pool(win, Math.min(conc, 3), fn);
  return { total: list.length, items: items.filter(Boolean) };
}
export const reOf = (s, flags = 'i') => (s instanceof RegExp ? s : s ? new RegExp(s, flags) : null);
export const idFromUrl = (u) => { try { const x = new URL(u); return (x.pathname + x.search).replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().slice(0, 90) || 'home'; } catch { return String(u); } };
export const cut = (html, start, end) => {
  let h = String(html || '');
  if (start) { const i = h.indexOf(start); if (i >= 0) h = h.slice(i); }
  if (end) { const j = h.indexOf(end); if (j > 0) h = h.slice(0, j); }
  return h;
};

// ---------- generic page adapter ----------
async function indexList(config) {
  const base = config.base_url;
  return cached('py1_pages:' + base + JSON.stringify(config.index_urls || []), async () => {
    const re = reOf(config.link_re);
    const ex = reOf(config.link_exclude_re);
    const out = [];
    const seen = new Set();
    const cardCity = {};   // config.card_city_re: (name)(city) read from the index cards' text (" | " between lines)
    for (const iu of config.index_urls || [base]) {
      const html = await fetchText(iu);
      if (config.card_city_re) for (const m of plain(html).replace(/\n/g, ' | ').matchAll(reOf(config.card_city_re, 'gi'))) cardCity[m[1].trim().toLowerCase()] = m[2].trim();
      for (const u of links(cut(html, config.index_start, config.index_end), iu, re, ex)) {
        const k = u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ url: u, cardCity });
      }
    }
    return out;
  });
}

export function parsePage(html, url, config, cardCity = {}) {
  const C = countryOf(config);
  const main = cut(html, config.content_start, config.content_end);
  const h1 = tagText(main, 'h1');
  let title = config.title_from === 'og' ? meta(html, 'og:title') || h1 : config.title_from === 'title' ? tagText(html, 'title') || h1 : h1 || meta(html, 'og:title') || tagText(html, 'title');
  if (config.title_strip_re) title = title.replace(reOf(config.title_strip_re), '').trim();
  title = oneLine(title);
  if (config.title_prefix && !title.toLowerCase().startsWith(config.title_prefix.toLowerCase())) title = `${config.title_prefix} ${title}`;
  const text = plain(main);
  // description = the page text from the title on (cut at config.desc_end_re), og:description first when it adds something
  const anchor = title && text.includes(title) ? title : h1;
  const at = anchor ? text.indexOf(anchor) : -1;
  let body = at >= 0 ? text.slice(at + anchor.length) : text;
  const endRe = reOf(config.desc_end_re);
  if (endRe) { const m = body.match(endRe); if (m) body = body.slice(0, m.index); }
  if (config.desc_strip_re) body = body.replace(reOf(config.desc_strip_re, 'gi'), ' ');
  body = body.trim().slice(0, 3000);
  const ogd = meta(html, 'og:description');
  let desc = [ogd && !body.includes(ogd.slice(0, 40)) ? ogd : null, body].filter(Boolean).join('\n') || ogd || '';
  if (config.desc_strip_re) desc = desc.replace(reOf(config.desc_strip_re, 'gi'), ' ').replace(/[ \t]{2,}/g, ' ').trim();
  desc = desc || null;
  const locLine = (text.match(/Ubicaci[oó]n\s*:?\s*\n\s*([^\n]{3,140})/i) || [])[1] || '';
  const imgs = pageImages(main.replace(/<(head|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' '), url, { include: reOf(config.img_re) || /wp-content\/uploads\/.*\.(jpe?g|png|webp)/i, exclude: reOf(config.img_exclude_re) });
  const og = meta(html, 'og:image');
  if (og && !imgs.length && !/logo/i.test(og)) imgs.push(fullWp(og));
  const n = textNums(text);
  const money = config.detect_price ? firstMoney(text, C.currency) : { price: null, currency: null };
  return {
    id: idFromUrl(url), url, title, description: desc,
    price: money.price, currency: money.currency,
    listingType: config.listing_type || (isRentText(title) ? 'rent' : 'sale'),
    propertyType: (config.type_from_title !== false && typeOf(title)) || (config.type_from_text !== false && typeOf((desc || '').slice(0, 600))) || config.default_type || typeOf(text.slice(0, 2000)) || null,
    bedrooms: n.bedrooms, bathrooms: n.bathrooms, parking: n.parking, coveredArea: n.covered, landArea: n.land,
    city: cardCity[title.toLowerCase()] || findCity(title, locLine, body.slice(0, 1500)) || config.default_city || findCity(text) || null,
    phone: whatsappFrom(html, C.prefix) || null,
    images: imgs,
  };
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await indexList(config);
    return windowed(list, skip, top, async (it) => parsePage(await fetchText(it.url), it.url, config, it.cardCity));
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
