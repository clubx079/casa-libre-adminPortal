// Paraguay Sotheby's International Realty (www.psir.com.py) — Laravel/WinterCMS site fed by the "raices" CRM.
// Index: GET /propiedades (one server-rendered page with EVERY live listing, cards → /propiedades/<id>).
// Detail: GET /propiedades/<id> → price, "ID Propiedad", city, detail_label/detail_content pairs, carousel photos,
// agent name + phone, and the coordinates the page embeds in its own map iframe (q=<lat>,<lng>).
import { siteRow, fetchText, pool, stripHtml, parseMoney, num, isRentText, normalizePhone, countryOf } from './kit.js';

const ORIGIN = 'https://www.psir.com.py';
const strip = (s) => stripHtml(String(s || '').replace(/<sup>2<\/sup>/gi, ' m²')) || '';

async function index(config) {
  const html = await fetchText(`${(config.base_url || ORIGIN).replace(/\/$/, '')}/propiedades`, { timeoutMs: 60000 });
  const cards = new Map();
  for (const m of html.matchAll(/<a href="https?:\/\/(?:www\.)?psir\.com\.py\/propiedades\/(\d+)">([\s\S]*?)<\/a>/g)) {
    if (cards.has(m[1])) continue;
    const b = m[2];
    cards.set(m[1], {
      id: m[1],
      title: strip((b.match(/class="smallTitle">([\s\S]*?)<\/h3>/) || [])[1]),
      priceText: strip((b.match(/class="smallPrice">([\s\S]*?)<\/p>/) || [])[1]),
      details: [...b.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => strip(x[1])).filter(Boolean),
      thumb: (b.match(/background-image:\s*url\(([^)]+)\)/) || [])[1] || '',
    });
  }
  // stable order: numeric site id ascending (new listings land at the end)
  return [...cards.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

async function detail(card) {
  const url = `${ORIGIN}/propiedades/${card.id}`;
  let h;
  try { h = await fetchText(url, { timeoutMs: 45000 }); } catch { return null; }
  if (!/class="mediumTitle"/.test(h)) return null;
  const feats = h.match(/<section class="property_features">([\s\S]*?)<\/section>/)?.[1] || h;
  const fields = [...feats.matchAll(/<p class="detail_label">([\s\S]*?)<\/p>\s*<p class="detail_content">([\s\S]*?)<\/p>/g)]
    .map((m) => [strip(m[1]).replace(/:\s*$/, ''), strip(m[2])]);
  const banner = h.match(/id="property_banner"[\s\S]*?<!--home_banner -->/)?.[0] || h;
  const images = [...new Set([...banner.matchAll(/carousel-item[^>]*background-image:\s*url\(([^)]+)\)/g)].map((m) => m[1].trim().replace(/^['"]|['"]$/g, '')))];
  const q = h.match(/maps\.google\.com\/maps\?[^"]*?[?&;]q=(-?\d+\.\d+),(-?\d+\.\d+)/) || [];
  const contact = h.match(/<div class="property_contact_info">([\s\S]*?)<\/div>/)?.[1] || '';
  return {
    ...card,
    url,
    h1: strip((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]),
    priceText: strip((h.match(/Precio:<\/span>[\s\S]*?<p class="smallValue">([\s\S]*?)<\/p>/) || [])[1]) || card.priceText,
    code: strip((h.match(/ID Propiedad:\s*([^<]*)</) || [])[1]),
    city: strip((h.match(/Ciudad:\s*([^<]*)</) || [])[1]),
    description: strip((h.match(/Sobre la propiedad<\/h3>([\s\S]*?)<\/section>/) || [])[1]),
    fields,
    images: images.length ? images : (card.thumb ? [card.thumb] : []),
    lat: q[1] || null, lng: q[2] || null,
    agentName: strip((contact.match(/<h4[^>]*>([\s\S]*?)<\/h4>/) || [])[1]),
    agentPhone: strip((contact.match(/class="phoneLink">([^<]*)</) || [])[1]) || ((contact.match(/phone=(\d{7,15})/) || [])[1] || ''),
  };
}

const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase());

export default {
  async fetchPage(config, filters, skip = 0, top = 50) {
    const all = await index(config);
    const win = all.slice(skip, skip + top);
    const items = (await pool(win, 3, detail)).filter(Boolean);
    return { total: all.length, items };
  },
  mapListing(it, { source, config, pygPerUsd }) {
    const f = (re) => (it.fields.find(([k]) => re.test(k)) || [])[1] || '';
    const { price, currency } = parseMoney(it.priceText, countryOf(config).currency);
    const estado = f(/^Estado$/i);
    const typeText = `${it.title} ${it.h1}`;
    const isFlat = /departamento|depto|penthouse|duplex|dúplex|loft/i.test(typeText);
    const sqm = num(f(/^METROS CUADRADOS$/i));
    const built = num(f(/METROS CUADRADOS CONSTRUIDOS|M2 CONSTRUIDOS|CONSTRUIDOS/i));
    const land = num(f(/TERRENO|LOTE/i));
    let ptype = null;
    for (const t of [it.title, it.h1, it.description?.slice(0, 300)]) {
      const m = String(t || '').match(/(departamento|duplex|dúplex|penthouse|residencia|casa|chalet|terreno|lote|quinta|estancia|campo|local comercial|local|oficina|galp[oó]n|dep[oó]sito|edificio|hotel)/i);
      if (m) { ptype = m[1]; break; }
    }
    return siteRow({
      id: it.id,
      url: it.url,
      title: it.title || it.h1,
      description: it.description,
      price, currency,
      listingType: /alquiler/i.test(estado) ? 'rent' : /venta/i.test(estado) ? 'sale' : (isRentText(it.title) ? 'rent' : 'sale'),
      propertyType: ptype,
      bedrooms: num(f(/HABITACION|DORMITORIO/i)),
      bathrooms: num(f(/BAÑO|BANO/i)),
      parking: num(f(/COCHERA|GARAJE|ESTACIONAMIENTO/i)),
      // "METROS CUADRADOS" alone is the lot for houses/land but the unit surface for apartments
      coveredArea: built || (isFlat ? sqm : null),
      landArea: land || (isFlat ? null : sqm),
      city: it.city ? titleCase(it.city) : null,
      address: it.h1 ? titleCase(it.h1) : null,
      lat: it.lat, lng: it.lng,
      phone: normalizePhone(it.agentPhone, '595') || null,
      contactName: it.agentName ? `${titleCase(it.agentName)} · ${config.contact_name || "Paraguay Sotheby's International Realty"}` : null,
      images: it.images,
      extra: { site_id: it.id, code: it.code, estado, price_text: it.priceText },
    }, { source, config, pygPerUsd });
  },
};
