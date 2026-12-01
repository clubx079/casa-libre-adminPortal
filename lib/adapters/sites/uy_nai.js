// uy batch (2026-12-01): Uruguayan agency sites built on the NAI CRM web (photos on publico.nai.com.uy/<agency>/p/,
// detail pages /propiedad/<id>, listing pages /propiedades/<Venta|Alquiler>/U$S/…/Página-N or /propiedades?page=N):
// yasminecoccaro.com, inmobiliariamarchesano.com.uy, entorno.uy, pointer.com.uy (several templates, same data).
// Index: the site's own listing pages (config.pages, "{n}" = page number), every /propiedad/<id> link, ordered by
// id desc (stable). Details only for the requested window.
// Detail: title (h1/h3/og:title), price + operation (price next to "Venta"/"Alquiler"; "$U"/"$" = pesos, "U$S" = dollars),
// facts (Dormitorios/Habitaciones, Baños, Superficie…), zone (ubicación / "en <Zona>"), photos = this listing's own
// publico.nai.com.uy/<agency>/p/<id>_N.jpg files, map pin from the page's Leaflet marker (only when inside Uruguay).
// Config: { cc:'uy', base_url, pages:[…], contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml, deburr, canonType } from './kit.js';
import { buildIndex, textOf, metaTag, num, int, pricesIn, placeholderPrice, labelMap, opOf, placeOf, findPlace, pagePin, isMvdBarrio } from './uy_html.js';

const EXCL = /gastos|contribuci|impuesto|expensas|desde|primaria|ggcc|g\.c\.|mantenimiento|\bgge\b|garaje opcional/i;

function pickPrice(t) {
  const ps = pricesIn(t).map((p) => {
    const before = t.slice(Math.max(0, p.i - 30), p.i), after = t.slice(p.i + p.text.length, p.i + p.text.length + 25);
    const near = `${before} | ${after}`;
    const a = after.slice(0, 14), b = before.slice(-14);
    const opIn = (x) => (/venta|vende/i.test(x) ? 'sale' : /alquil/i.test(x) ? 'rent' : null);
    const op = opIn(a) || opIn(b);
    return { ...p, op, excluded: EXCL.test(before.slice(-25)) && !op, near };
  }).filter((p) => !p.excluded);
  return ps.find((p) => p.op === 'sale') || ps.find((p) => p.op === 'rent') || ps[0] || null;
}

export function parseNai(html, ref, config = {}) {
  const id = String(ref.id);
  const cut = html.search(/Propiedades\s+[Ss]imilares|PROPIEDADES SIMILARES|>\s*Similares\s*</);
  const body0 = html.slice(Math.max(0, html.search(/<body/i)));
  const body = cut > 0 ? html.slice(Math.max(0, html.search(/<body/i)), cut) : body0;
  // drop the menu (its links mention "Venta"/"Alquiler" prices filters) — start at the first heading of the listing
  const startIdx = (() => { const m = body.search(/<h1[^>]*>|<h3[^>]*>|class=["']titulo_seccion/i); return m > 0 ? m : 0; })();
  const main = body.slice(startIdx);
  const t = textOf(main);
  const og = metaTag(html, 'og:title');
  const h = textOf((main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || main.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1] || '');
  const title = (h || og.replace(/^Ref:?\s*\d+\s*,\s*/i, '') || '').replace(/\s+/g, ' ').trim() || null;
  const p = pickPrice(t);
  let price = p ? p.value : null;
  if (placeholderPrice(price)) price = null;
  const listingType = p?.op || opOf(title, og) || (/\/propiedades\/alquiler/i.test(ref.from || '') ? 'rent' : 'sale');
  const L = labelMap(t);
  // zone: ubicación block → "map-marker"> en X → titulo_2 "Tipo en Zona" → title "… en Zona"
  const ub = textOf((main.match(/ubicacion-propiedad[^>]*>([\s\S]{0,300}?)<\/span>\s*<\/span>/i) || [])[1] || '');
  const mk = textOf((main.match(/map-marker["'][^>]*><\/i>\s*([^<]{2,60})</i) || [])[1] || '').replace(/^en\s+/i, '');
  const t2 = textOf((main.match(/class=["']titulo_2["'][^>]*>([^<]{3,80})</i) || [])[1] || '');
  const t2z = (t2.match(/\ben\s+(.+)$/i) || [])[1] || '';
  const tz = ((title || '').match(/\ben\s+([A-ZÁÉÍÓÚÑ][^,–\-|()]{2,40})\s*$/) || [])[1] || '';
  const zone = (ub || mk || t2z || tz || '').replace(/\s+/g, ' ').trim();
  let place = zone ? placeOf(zone.replace(/^(\w)/, (c) => c.toUpperCase()), config.default_city) : findPlace(title);
  if (!place.city) place = findPlace(title, t.slice(0, 600));
  if (place.city && !place.neighborhood && isMvdBarrio(place.city)) place = { city: 'Montevideo', neighborhood: place.city };
  // type: tipo-propiedad block → "Tipo en Zona" → title
  const tp = textOf((main.match(/tipo-propiedad[^>]*>([\s\S]{0,200}?)<\/span>\s*<\/span>/i) || [])[1] || '') || (t2.match(/^(.+?)\s+en\s+/i) || [])[1] || L.type || '';
  // photos: this listing's files only
  const imgs = [...new Set([...html.matchAll(new RegExp(`https?:\\/\\/publico\\.nai\\.com\\.uy\\/\\d+\\/p\\/${id}_\\d+\\.(?:jpe?g|png|webp)`, 'gi'))].map((m) => m[0].replace(/^http:/, 'https:')))];
  const [lat, lng] = pagePin(html);
  const descM = main.match(/DESCRIPCI[ÓO]N<\/strong>[\s\S]*?<div>([\s\S]*?)<\/div>/i) || main.match(/<h[2-5][^>]*>\s*Descripci[óo]n\s*<\/h[2-5]>(?:\s*<hr\s*\/?>)?([\s\S]*?)<\/(?:div|p)>/i) || main.match(/class=["'][^"']*descripcion[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const description = (descM ? stripHtml(descM[1]) : null) || metaTag(html, 'og:description') || null;
  return {
    id,
    url: ref.url,
    title,
    description,
    price,
    currency: price ? (p.currency || 'USD') : null,
    listingType,
    propertyType: tp || title,
    bedrooms: int(L.bedrooms) ?? int((t.match(/\b(\d{1,2})\s*D\.\s/) || [])[1]),
    bathrooms: int(L.bathrooms) ?? int((t.match(/\b(\d{1,2})\s*B\.\s/) || [])[1]),
    parking: int(L.parking),
    coveredArea: num(L.area) ?? num(L.total),
    landArea: num(L.land),
    city: place.city || null,
    neighborhood: place.neighborhood || null,
    lat, lng,
    phone: null,   // the page's WhatsApp is the agency's own (config.contact_phone)
    images: imgs,
    extra: { ref: L.ref || id, zone: zone || null, price_text: p?.text || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const cfg = { link_re: '/propiedad/\\d+$', id_re: '/propiedad/(\\d+)', ...config };
  const list = await buildIndex(cfg);
  const win = list.slice(skip, skip + top);
  const items = await pool(win, 3, async (ref) => parseNai(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(item, ctx) {
  return siteRow(item, ctx);
}

export default { fetchPage, mapListing };
