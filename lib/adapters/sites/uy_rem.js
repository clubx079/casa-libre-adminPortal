// uy batch (2026-12-01): WordPress + "Real Estate Manager" (rem_property) agency sites, e.g. santestevan.com.
// Index: the site's own WP REST /wp-json/wp/v2/properties (ids, ordered by id desc — stable; X-WP-Total = catalogue).
// Detail: the listing page (title, price "$ 30.000 Pesos Uruguayos" / "U$S …", "Alquiler Casas" badges,
// "Label : value" details: Superficie Edificada / Terreno, Dormitorios, Baños, Zona, Ciudad, Referencia) and the
// photos attached to the post (REST /wp/v2/media?parent=<id>), minus the agency's promo cards (config.img_skip_re).
// Config: { cc:'uy', base_url, rest_root?, img_skip_re?, contact_phone, contact_name, default_city }
import { siteRow, fetchText, fetchJson, pool, stripHtml, decodeEntities, UA } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, opOf, sleep, textOf, pagePin, placeOf, knownType, tidyName } from './uy_html.js';

const cache = new Map();
const root = (config) => (config.rest_root || `${String(config.base_url).replace(/\/+$/, '')}/wp-json/`).replace(/\/?$/, '/');

async function index(config) {
  const r = root(config);
  const c = cache.get(r);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const res = await fetch(`${r}wp/v2/${config.rest_base || 'properties'}?per_page=100&page=${page}&orderby=id&order=desc&_fields=id,link`, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) { if (page === 1) throw new Error(`rem: HTTP ${res.status}`); break; }
    const arr = await res.json();
    if (!Array.isArray(arr) || !arr.length) break;
    out.push(...arr.map((x) => ({ id: String(x.id), url: x.link })));
    if (page >= (Number(res.headers.get('x-wp-totalpages')) || 1)) break;
    await sleep(300);
  }
  cache.set(r, { t: Date.now(), list: out });
  return out;
}

const DEFAULT_SKIP = 'logo|copia|cartel|garant|sura-|porto-web|cican|miembro|uruguay-natural|banner|placeholder|/anda[-.]|/placa-';

async function parse(ref, config) {
  const h = await fetchText(ref.url);
  const bi = h.search(/<body/i);
  const t = textOf(h.slice(bi > 0 ? bi : 0).replace(/<!--[\s\S]*?-->/g, ' '));
  const title = textOf((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '') || decodeEntities((h.match(/<title>([^<]*)/i) || [])[1] || '').replace(/\s*[-|–].*$/, '');
  const ti = title ? t.indexOf(title.slice(0, 25)) : -1;
  const head = t.slice(ti >= 0 ? ti + title.length : 0, (ti >= 0 ? ti + title.length : 0) + 400);
  const pm = head.match(/(U\$S|US\$|USD|\$U|UYU|\$)\s*([\d][\d.,]*)\s*(Pesos Uruguayos|D[oó]lares[^ ]*)?/i);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const currency = pm ? (/d[oó]lar/i.test(pm[3] || '') ? 'USD' : /pesos/i.test(pm[3] || '') ? 'UYU' : uyCurrency(pm[1])) : null;
  const lab = (re) => { const m = t.match(new RegExp(`${re}\\s*:\\s*([^:]{1,60}?)(?=\\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?: [a-záéíóúñ]+){0,3}\\s:|\\s+Más detalles|\\s+Ubicación de|\\s+Red de|$)`)); return m ? m[1].trim() : ''; };
  const zone = lab('Zona'), city = lab('Ciudad');
  const place = city ? { city: tidyName(city), neighborhood: zone && zone !== city ? tidyName(zone) : null } : placeOf(zone, config.default_city);
  const badge = (t.match(/\b(Venta|Alquiler(?: temporario| de temporada)?)\s+(Casas?|Apartamentos?|Terrenos?|Locales?|Oficinas?|Chacras?|Campos?|Galpones?|Garajes?|Cocheras?|Edificios?|Monoambientes?|Dep[oó]sitos?)\b/i) || []);
  const skip = new RegExp(config.img_skip_re || DEFAULT_SKIP, 'i');
  let images = [];
  try {
    const media = await fetchJson(`${root(config)}wp/v2/media?parent=${ref.id}&per_page=50&_fields=id,source_url,media_type`);
    images = (media || []).filter((m) => !m.media_type || m.media_type === 'image').sort((a, b) => a.id - b.id).map((m) => m.source_url).filter((u) => /^https?:/.test(u) && !skip.test(u));
  } catch { /* page images below */ }
  // keep the page slider's order; the slider also shows promo cards, so only this post's own uploads are kept
  const slider = [...new Set([...h.matchAll(/class="skip-lazy rem-slider-image" src="([^"]+)"/g)].map((m) => m[1]))].filter((u) => !skip.test(u));
  if (images.length) { const own = new Set(images); images = [...slider.filter((u) => own.has(u)), ...images.filter((u) => !slider.includes(u))]; }
  else images = slider;
  const di = t.indexOf(badge[0] || '\u0000');
  const desc = di >= 0 ? t.slice(di + badge[0].length, t.search(/\sReferencia\s*:/) > di ? t.search(/\sReferencia\s*:/) : di + 2000).trim() : null;
  const [lat, lng] = pagePin(h);
  return {
    id: ref.id,
    url: ref.url,
    title,
    description: desc || null,
    price,
    currency: price ? (currency || 'USD') : null,
    listingType: opOf(badge[1], title) || 'sale',
    propertyType: badge[2] || knownType(title) || title,
    bedrooms: int(lab('Dormitorios')),
    bathrooms: int(lab('Baños')),
    parking: int(lab('Garajes?|Cocheras?')),
    coveredArea: num(lab('Superficie Edificada')) || num(lab('Superficie Total')) || null,
    landArea: num(lab('Superficie Terreno')) || null,
    city: place.city,
    neighborhood: place.neighborhood,
    lat, lng,
    phone: null,
    images,
    extra: { ref: lab('Referencia') || null, estado: lab('Estado') || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, (ref) => parse(ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
