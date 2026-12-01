// uy batch (2026-12-01): Marketdeleste (marketdeleste.com, Punta del Este) — Next.js site over the TERA/ri.com.uy CRM.
// Index: the site's own listing pages GET /listings?page=N (24 per page; pagination.total) and /rent?page=N (the
// rentals) — each page's server data (Next flight payload) carries the cards: teraId, category, title, price,
// currency, showPrice, images[], location "Zona, Área", bedrooms, bathrooms, areaM2, areaTerreno, agentPhone.
// Ordered by teraId desc (stable). Operation: rent when the id is on /rent, else sale (or the title's words).
// A price the site hides (showPrice false → "Consultar precio") is not used. Description from the detail page.
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, opOf, textOf, placeOf, sleep, knownType, isPdeZone } from './uy_html.js';

const cache = new Map();

// the props objects ({"properties":[…],"pagination":{…}}) inside self.__next_f.push([1,"…"]) chunks
function flight(html) {
  const raw = [...String(html).matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)].map((m) => m[1]).join('');
  let s;
  try { s = JSON.parse(`"${raw}"`); } catch { s = raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\'); }
  return s;
}
function propsBlock(s) {
  const i = s.indexOf('{"properties":[');
  if (i < 0) return null;
  let d = 0, j = i, inStr = false;
  for (; j < s.length; j++) {
    const c = s[j];
    if (inStr) { if (c === '\\') { j++; continue; } if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') d++;
    else if (c === '}') { d--; if (!d) break; }
  }
  try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
}

async function walk(url0, by, rentIds, isRent) {
  let total = null;
  for (let p = isRent ? 0 : 1; p < 200; p++) {
    let h;
    try { h = await fetchText(`${url0}?page=${p}`); } catch { break; }
    const o = propsBlock(flight(h));
    const props = o?.properties || [];
    if (o?.pagination?.total) total = o.pagination.total;
    let added = 0;
    for (const x of props) {
      const id = String(x.teraId || x.id);
      if (isRent) { if (!rentIds.has(id)) { rentIds.add(id); added++; } }
      if (!by.has(id)) { by.set(id, x); if (!isRent) added++; }
    }
    if (!props.length || !added) break;
    await sleep(300);
  }
  return total;
}

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 60 * 60 * 1000) return c;
  const by = new Map(), rentIds = new Set();
  await walk(`${b}/listings`, by, rentIds, false);
  await walk(`${b}/rent`, by, rentIds, true);
  const key = (id) => (/^\d+$/.test(id) ? Number(id) : -1);
  const list = [...by.entries()].map(([id, x]) => ({ id, x })).sort((a, b2) => (key(b2.id) - key(a.id)) || a.id.localeCompare(b2.id));
  const out = { t: Date.now(), list, rentIds };
  cache.set(b, out);
  return out;
}

const TYPE_URL = { Casa: 'Casa', Apartamento: 'Apartamento', Terreno: 'Terreno', Local: 'Local', Chacra: 'Chacra', Campo: 'Campo', Oficina: 'Oficina' };

async function fetchPage(config, filters, skip, top) {
  const { list, rentIds } = await index(config);
  const b = String(config.base_url).replace(/\/+$/, '');
  const win = list.slice(skip, skip + top);
  const items = await pool(win, 3, async ({ id, x }) => {
    const seg = { commercial: 'Local', casa: 'Casa', apartamento: 'Apartamento', terreno: 'Terreno', chacra: 'Chacra', campo: 'Campo' }[String(x.category || '').toLowerCase()] || TYPE_URL[x.category] || 'Propiedad';
    let url = `${b}/${seg}/${id}`;
    let desc = null;
    try {
      const h = await fetchText(url);
      const t = textOf(h);
      const m = t.match(/Sobre esta propiedad\s+([\s\S]*?)\s+(?:marketdeleste\s+\d|Ver perfil del agente|Tu mensaje)/i);
      desc = m ? m[1].trim() : null;
      const canon = (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
      if (canon) url = canon;
    } catch { /* card data only */ }
    return { id, x, url, desc, rent: rentIds.has(id) };
  });
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(item, ctx) {
  const { x } = item;
  const config = ctx.config || {};
  let price = x.showPrice === false ? null : num(x.price);
  if (placeholderPrice(price) || (price && price < 100)) price = null;
  const [zone, area] = String(x.location || '').split(',').map((s) => s.trim()).filter((s) => s && !/no especificada/i.test(s));
  let city = null, nb = null;
  if (area) { city = /punta del este|playa|brava|mansa|roosevelt|pen[ií]nsula/i.test(area) ? 'Punta del Este' : area; nb = zone; }
  else if (zone) ({ city, neighborhood: nb } = placeOf(zone, config.default_city));
  if (city && isPdeZone(city) && city !== 'Punta del Este') { nb = nb || city; city = 'Punta del Este'; }
  return siteRow({
    id: item.id,
    url: item.url,
    title: String(x.title || '').trim(),
    description: item.desc || x.description || null,
    price,
    currency: price ? (uyCurrency(x.currency) || 'USD') : null,
    listingType: item.rent ? 'rent' : (opOf(x.title) === 'rent' ? 'rent' : 'sale'),
    propertyType: { commercial: 'local comercial' }[String(x.category || '').toLowerCase()] || x.category || knownType(x.title) || x.title,
    bedrooms: int(x.bedrooms),
    bathrooms: int(x.bathrooms),
    coveredArea: num(x.areaM2),
    landArea: (() => { const v = num(x.areaTerreno); return v && v < 50 ? Math.round(v * 10000) : v; })(),   // small values are hectares (0.1165 = 1165 m²)
    city: city || config.default_city || null,
    neighborhood: nb && nb !== city ? nb : null,
    phone: x.agentPhone || null,
    images: [].concat(x.images || x.image || []).filter((u) => /^https?:\/\//.test(u || '')),
    extra: { agent: x.agentName ? String(x.agentName).trim() : null, hidden_price: x.showPrice === false || undefined },
  }, ctx);
}

export default { fetchPage, mapListing };
