// py1_landpy — LANDPY Desarrollos Inmobiliarios (landpy.com.py, IMPULSA SRL). Laravel site.
// Index: /inmuebles-en-venta/<id> links on the site's own pages (/, /inmuebles-en-venta?page=N,
// /loteamientos, /barrios-cerrados) ∪ ids of GET /api/inmuebles (the site's own JSON, newest 10);
// ordered by id descending. Detail: the API record when it has the id (precio_contado text, ciudad,
// superficie, habitaciones, sanitarios, latitud/longitud, foto) + the detail HTML (h2 title,
// "UBICACIÓN city, dept", "DIMENSIONES n m2", "Precio USd n", gallery backend.landpy.com.py/storage/*).
// Loteamiento / barrio-cerrado pages only give a monthly "Cuotas desde" → no price.
import { siteRow, fetchText, fetchJson, stripHtml, parseMoney, whatsappFrom, countryOf, num } from './kit.js';
import { cached, windowed, oneLine, findCity, typeOf } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://landpy.com.py/').replace(/\/?$/, '/');

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_landpy:' + base, async () => {
    const ids = new Set();
    const pages = [base, `${base}loteamientos`, `${base}barrios-cerrados`];
    for (const u of pages) { try { for (const m of (await fetchText(u)).matchAll(/\/inmuebles-en-venta\/(\d+)/g)) ids.add(m[1]); } catch { /* skip */ } }
    for (let p = 1; p <= 30; p++) {
      const before = ids.size;
      try { for (const m of (await fetchText(`${base}inmuebles-en-venta?page=${p}`)).matchAll(/\/inmuebles-en-venta\/(\d+)/g)) ids.add(m[1]); } catch { break; }
      if (ids.size === before && p > 1) break;
    }
    let api = [];
    try { api = await fetchJson(`${base}api/inmuebles`); } catch { api = []; }
    const byId = new Map((Array.isArray(api) ? api : []).map((x) => [String(x.id), x]));
    for (const id of byId.keys()) ids.add(id);
    return [...ids].sort((a, b) => Number(b) - Number(a)).map((id) => ({ id, url: `${base}inmuebles-en-venta/${id}`, api: byId.get(id) || null }));
  });
}

function parse(html, it, config) {
  const C = countryOf(config);
  const j = it.api;
  const h2 = oneLine(stripHtml((html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || [])[1] || ''));
  const t = oneLine(stripHtml(html) || '');
  const s = t.indexOf(h2);
  const main = (s >= 0 ? t.slice(s, s + 3000) : '').split(/Estamos Aqu[ií] para|Ubicaci[oó]n del inmueble|Ubicaci[oó]n de los Lotes/)[0];
  const isLot = /Sobre el loteamiento|Sobre el barrio/i.test(main);
  const loc = (main.match(/UBICACI[OÓ]N\s+(.+?)\s+dIMENSIONES/i) || [])[1] || (isLot ? (main.slice(h2.length).match(/^\s*([^.]+?)\s+Sobre el/) || [])[1] : '') || '';
  const locParts = loc.split(',').map((x) => x.trim()).filter(Boolean);
  let money = { price: null, currency: null };
  if (j && j.precio_contado) {
    const raw = String(j.precio_contado);
    money = parseMoney(raw, /US|USD/i.test(raw) ? 'USD' : (j.sigla_moneda || C.currency));
  } else {
    const pm = main.match(/Precio\s+(USd|USD|Gs\.?|U\$S)\s*([\d.,]+)/i);
    if (pm) money = parseMoney(`${/gs/i.test(pm[1]) ? 'Gs.' : 'USD'} ${pm[2]}`, C.currency);
  }
  if (money.price && money.currency === 'USD' && money.price < 1000) money = { price: null, currency: null };
  const title = oneLine(j?.nombre || h2);
  const desc = stripHtml(String(j?.observacion || j?.descripcion || '')) || main;
  const land = num(j?.superficie) || num((main.match(/DIMENSIONES\s+([\d.,]+)\s*m2/i) || [])[1]);
  let type = isLot ? (/Sobre el barrio/i.test(main) ? 'loteamiento' : 'loteamiento') : typeOf(title, desc) || (/hect[aá]rea/i.test(title + desc) ? 'terreno' : null) || 'terreno';
  if (/hect[aá]rea/i.test(title) && type !== 'loteamiento') type = 'terreno';
  const lat = num(j?.latitud) ?? num((html.match(/"latitud"\s*:\s*"?(-?\d+\.\d+)/) || [])[1]);
  const lng = num(j?.longitud) ?? num((html.match(/"longitud"\s*:\s*"?(-?\d+\.\d+)/) || [])[1]);
  const imgs = [];
  if (j?.foto) imgs.push(j.foto);
  for (const m of html.matchAll(/(?:src|href|data-src)=["'](https?:\/\/backend\.landpy\.com\.py\/storage\/[^"']+\.(?:jpe?g|png|webp))["']/gi)) if (!imgs.includes(m[1])) imgs.push(m[1]);
  const isLand = type === 'terreno' || type === 'loteamiento';
  return {
    id: it.id, url: it.url, title, description: desc,
    price: isLot ? null : money.price, currency: isLot ? null : money.currency,
    listingType: 'sale', propertyType: type,
    bedrooms: num(j?.habitaciones) || null, bathrooms: num(j?.sanitarios) || null,
    coveredArea: !isLand && land ? land : null, landArea: isLand ? land : null,
    city: j?.ciudad || findCity(loc, title) || (locParts.length > 1 ? locParts[locParts.length - 1] : locParts[0]) || config.default_city || null,
    province: j?.departamento || null,
    lat: lng != null && lng < 0 ? lat : null, lng: lng != null && lng < 0 ? lng : null,
    phone: whatsappFrom(html, C.prefix),
    images: imgs,
    extra: { tipo_inmueble: j?.tipo_inmueble || null, loteamiento: isLot },
  };
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await indexList(config);
    return windowed(list, skip, top, async (it) => parse(await fetchText(it.url), it, config));
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
