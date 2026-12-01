// uy batch (2026-12-01): C&C Negocios Inmobiliarios (cycinmobiliaria.com.uy, Salto) — Drupal, content type "propiedad".
// Index: the site's own all-properties list GET /propiedades?page=N ("Mostrando 1 - 24 de T"). Its order is not
// stable between requests (equal sort keys), so the list is walked again (max 6 passes) until the distinct links reach
// the site's total, then /ventas and /alquileres fill any gap; ordered by URL (stable).
// Detail: Drupal fields (field--name-field-*: Nº Ficha, Tipo, Operación, Ciudad, Zona, Dormitorios, Baños,
// Sup. Terreno/Edificada, Precio venta/alquiler), body, slick gallery data-src.
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, opOf, sleep, textOf, abs, tidyName, knownType } from './uy_html.js';

const cache = new Map();
const DETAIL = /href="((?:https?:\/\/(?:www\.)?cycinmobiliaria\.com\.uy)?(?:\/index\.php)?\/(?:venta|alquiler)[a-z-]*\/[a-z0-9-]+(?:\/[a-z0-9-]+)?\/[^"/]+\.html(?:-\d+)?)"/g;

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.list;
  const urls = new Set();
  const walk = async (path, maxPasses) => {
    let pages = 1, total = 0, idle = 0;
    for (let pass = 0; pass < maxPasses && idle < 2; pass++) {
      const before = urls.size;
      for (let p = 0; p < pages; p++) {
        let h;
        try { h = await fetchText(`${b}${path}?page=${p}`); } catch { break; }
        if (pass === 0 && p === 0) {
          const m = textOf(h).match(/Mostrando (\d+) - (\d+) de (\d+)/);
          total = m ? Number(m[3]) : 0;
          pages = m ? Math.ceil(total / Math.max(1, Number(m[2]) - Number(m[1]) + 1)) : 1;
        }
        for (const m of h.matchAll(DETAIL)) urls.add((m[1].startsWith('/') ? b + m[1] : m[1]).replace('://www.', '://').replace('/index.php/', '/'));
        await sleep(250);
      }
      if (urls.size >= total) break;
      idle = urls.size === before ? idle + 1 : 0;
    }
    return total;
  };
  const total = await walk('/propiedades', 6);
  if (urls.size < total) { await walk('/ventas', 3); await walk('/alquileres', 1); }
  const list = [...urls].sort().map((url) => ({ id: url.replace(/^https?:\/\/[^/]+\//, '').replace(/\.html/, '').replace(/[^a-z0-9-]+/gi, '-').slice(-90), url }));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  if (!/node--type-propiedad/.test(h)) return null;
  const b = String(config.base_url).replace(/\/+$/, '') + '/';
  const i0 = h.indexOf('class="list-info-propiedad"'), i1 = h.indexOf('slick--field-fotos', i0);
  const info = i0 > 0 && i1 > i0 ? h.slice(i0, i1) : h;
  const fields = [];
  for (const m of info.matchAll(/<div class="field field--name-(field-[a-z0-9-]+)[^"]*">\s*<div class="field--label">([^<]*)<\/div>([\s\S]*?)(?=<div class="field field--name-|<div class="field-precio-wrapper|$)/g)) {
    const vals = [...m[3].matchAll(/<div class="field--item">([\s\S]*?)<\/div>/g)].map((x) => textOf(x[1]));
    if (!fields.find((f) => f[0] === m[1])) fields.push([m[1], decodeEntities(m[2]).trim(), vals.join(' | ')]);
  }
  for (const m of info.matchAll(/<div class="field-precio-wrapper">\s*<div class="field--label">([^<]*)<\/div>\s*<div class="field field--name-(field-precio[a-z0-9-]*)[^"]*">([\s\S]*?)<\/div>/g)) fields.push([m[2], decodeEntities(m[1]).trim(), textOf(m[3])]);
  const F = (re) => (fields.find(([n, lab]) => re.test(lab) || re.test(n)) || [])[2] || '';
  const title = textOf((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '');
  // the listing's own body field (the page has other body fields in header/footer blocks)
  const node = h.slice(Math.max(0, h.indexOf('node--type-propiedad')));
  const desc = (stripHtml((node.match(/field--name-body[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '') || '').replace(/\|#\|/g, '\n').trim() || null;
  const imgs = [...new Set([...h.matchAll(/class="slick__slide[\s\S]*?data-src="([^"]+)"/g)].map((m) => abs(m[1], b)))].filter(Boolean);
  const sale = F(/precio venta/i), rent = F(/precio alquiler/i);
  const op = F(/^operaci/i);
  const listingType = sale && /\d/.test(sale) ? 'sale' : rent && /\d/.test(rent) ? 'rent' : (opOf(op, ref.url) || 'sale');
  const priceTxt = listingType === 'sale' ? sale : rent;
  const pm = String(priceTxt || '').match(/(U\$S|US\$|USD|\$U|\$)\s*([\d.,]+)/i);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const city = tidyName(F(/ciudad/i)) || config.default_city || null;
  const zone = tidyName(F(/zona|barrio/i));
  return {
    id: F(/ficha/i) || ref.id,
    url: ref.url,
    title,
    description: desc,
    price,
    currency: price ? (uyCurrency(pm[1]) || 'USD') : null,
    listingType,
    propertyType: F(/^tipo$/i) || knownType(title, ref.url) || title,
    bedrooms: int(F(/dormit/i)),
    bathrooms: int(F(/baño/i)),
    parking: int(F(/garaje|cochera/i)),
    coveredArea: num(F(/edificad|construid|sup\. total|superficie$/i)),
    landArea: num(F(/terreno/i)),
    city,
    neighborhood: zone && zone !== city ? zone : null,
    address: F(/direcci/i) || null,
    phone: null,
    images: imgs,
    extra: { operation: op || null },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
