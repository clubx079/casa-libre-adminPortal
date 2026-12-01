// py1_casasweb — sites on the CasasWeb / RE.uy ASP.NET platform (photos on casasweb.com/fotos), e.g.
// Aló Propiedades (alopropiedades.com, Montevideo — a Uruguayan agency that was on the PY list).
// Index: GET default.aspx?b=a ("Últimos ingresos") + the home cards, then the site's own search form
// POSTed with drpContrato=v (venta) and =a (alquiler), every other filter at its "all" default; ids
// sorted numerically for a stable order. Detail: detalle.aspx?id=<ref> → h1 "<Tipo> <Zona>, ref: N",
// h2 title, h3 "<Operación> $|U$S <precio>", badges (DORM, BAÑO, m² SUP., m² EDIF.), lightbox photos,
// Leaflet marker (the site's own coordinates), description, tel: links.
import { siteRow, fetchText, stripHtml, decodeEntities, countryOf, num, normalizePhone } from './kit.js';
import { cached, windowed, oneLine, typeOf, meta } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://alopropiedades.com/').replace(/\/?$/, '/');
const idsOf = (h) => [...new Set([...String(h).matchAll(/detalle\.aspx\?id=(\d+)/gi)].map((m) => m[1]))];

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_casasweb:' + base, async () => {
    const ids = new Set();
    const home = await fetchText(base).catch(() => '');
    idsOf(home).forEach((i) => ids.add(i));
    const list = await fetchText(`${base}default.aspx?b=a`);
    idsOf(list).forEach((i) => ids.add(i));
    const hidden = Object.fromEntries([...list.matchAll(/<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"/g)].map((m) => [m[1], decodeEntities(m[2])]));
    for (const c of ['v', 'a']) {
      const body = new URLSearchParams({ ...hidden, 'ctl00$contenido$drpContrato': c, 'ctl00$contenido$drpTipo': '0', 'ctl00$contenido$drpHabitaciones': '75', 'ctl00$contenido$drpZonas': '0', 'ctl00$contenido$txtRef': '', 'ctl00$contenido$btnBuscar': 'Encontrar' }).toString();
      try {
        const t = await fetchText(`${base}default.aspx?b=a`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        idsOf(t).forEach((i) => ids.add(i));
      } catch { /* the GET list already covers the latest ones */ }
    }
    return [...ids].sort((a, b) => Number(a) - Number(b)).map((id) => ({ id, url: `${base}detalle.aspx?id=${id}` }));
  });
}

const TYPES = ['Local Comercial', 'Apartamento', 'Casa', 'Empresa', 'Garage', 'Terreno', 'Oficina', 'Chacra', 'Campo', 'Galpón', 'Galpon', 'Local', 'Edificio'];

function parse(h0, it, config) {
  const C = countryOf(config);
  const h = h0.replace(/(name="__VIEWSTATE"[^>]*value=")[^"]*"/, '$1"').replace(/(name="__EVENTVALIDATION"[^>]*value=")[^"]*"/, '$1"');
  const h1 = oneLine(stripHtml((h.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1] || ''));
  if (!h1) return null;
  const h2 = oneLine(stripHtml((h.match(/<h2>([\s\S]*?)<\/h2>/) || [])[1] || ''));
  const h3raw = (h.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || '';
  const blocks = [...h3raw.matchAll(/<div>([\s\S]*?)<\/div>/g)].map((m) => oneLine(stripHtml(m[1])));
  const head = h1.replace(/,\s*ref:.*$/i, '').trim();
  const type = TYPES.find((t) => head.toLowerCase().startsWith(t.toLowerCase())) || null;
  const zone = type ? head.slice(type.length).trim() : null;
  const badges = [...h.matchAll(/<span class='badge bg-secondary[^']*'>([\s\S]*?)<\/span>/g)].map((m) => oneLine(stripHtml(m[1])));
  const b = (re) => { const x = badges.find((s) => re.test(s)); return x ? num(x.match(/^[\d.,]+/)?.[0]) : null; };
  let photos = [...new Set([...h.matchAll(/href='(\/\/casasweb\.com\/fotos\/[^']+)'\s+data-lightbox/g)].map((m) => `https:${m[1]}`))];
  if (!photos.length) photos = [...new Set([...h.matchAll(/src='(\/\/casasweb\.com\/fotos\/[^']+)'/g)].map((m) => `https:${m[1]}`))];
  const ll = h.match(/L\.marker\(\[\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*\]/);
  const lastCol = h.lastIndexOf('<div class="col-12 col-lg-6 mt-4">');
  const descM = lastCol > 0 ? h.slice(lastCol + 34).match(/^([\s\S]*?)(?:\*\s*Todas las medidas|<\/div>)/) : null;
  const description = descM ? stripHtml(descM[1]) : meta(h, 'og:description') || null;
  const p0 = blocks[0] || '';
  const opText = p0.replace(/\$.*|U\$S.*|USD.*|US\$.*/i, '').trim();
  const isRent = /alquiler/i.test(opText) && !/venta/i.test(opText);
  const cur = /U\$S|US\$|USD/i.test(p0) ? 'USD' : /\$/.test(p0) ? (C.currency === 'UYU' ? 'UYU' : 'USD') : null;
  const price = num((h3raw.match(/<strong>\s*([\d.,]+)\s*<\/strong>/) || [])[1]);
  const phones = [...h.matchAll(/href="tel:\+*(\d+)"/g)].map((m) => m[1]);
  const mobile = phones.map((p) => normalizePhone(p, C.prefix)).find((p) => p && /^5989/.test(p)) || phones.map((p) => normalizePhone(p, C.prefix)).find(Boolean) || null;
  const isLand = /^(Terreno|Chacra|Campo)/.test(type || '');
  return {
    id: it.id, url: it.url, title: h2 || head,
    description,
    price: price && price > 0 ? price : null, currency: price ? cur : null,
    listingType: isRent ? 'rent' : 'sale',
    propertyType: typeOf(type || '', h2) || (type === 'Garage' ? 'garage' : 'local comercial'),
    bedrooms: b(/DORM/i) ?? (/monoambiente/i.test(h2) ? 0 : null),
    bathrooms: b(/BAÑO/i),
    coveredArea: b(/m² EDIF/i),
    landArea: isLand || /^Casa/.test(type || '') ? b(/m² SUP/i) : null,
    city: config.default_city || null,
    neighborhood: zone || null,
    lat: ll ? Number(ll[1]) : null, lng: ll ? Number(ll[2]) : null,
    phone: mobile,
    images: photos,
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
