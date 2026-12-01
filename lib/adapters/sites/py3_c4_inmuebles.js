// py3 batch (2026-12-01): C4 Inmuebles (c4inmuebles.com, Ciudad del Este) — Lovable/Vite SPA on Supabase.
// Detail pages are an empty JS shell; the data API needs the project's key, so it is NOT called. The only
// keyless public index is the site's own sitemap (robots → /sitemap.xml → Supabase edge function
// /functions/v1/sitemap): per listing <loc>/imovel/<uuid>, <lastmod>, the main photo <image:loc> and its
// <image:title> ("Departamento con 1 Dormitorio en Alquiler - Ciudad del Este-Paraguay"). That is all
// we map: title, type, sale/rent, bedrooms from the title, city, main photo. No price on any public page
// (rows land as "consultar"); contact = the agency WhatsApp the site uses (config.contact_phone).
import { siteRow, fetchText, decodeEntities } from './kit.js';

const cache = new Map();

async function load(config) {
  const sm = config.sitemap || 'https://xhekdhznvchwrsvhpnsi.supabase.co/functions/v1/sitemap';
  const hit = cache.get(sm);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const xml = await fetchText(sm);
  const list = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const b = m[1];
    const loc = decodeEntities((b.match(/<loc>([^<]+)<\/loc>/) || [])[1] || '').trim();
    const id = (loc.match(/\/imovel\/([0-9a-f-]{36})/) || [])[1];
    if (!id) continue;
    list.push({
      id, url: loc,
      images: [...b.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)].map((x) => decodeEntities(x[1]).trim()),
      title: decodeEntities((b.match(/<image:title>([^<]+)<\/image:title>/) || [])[1] || '').trim(),
      lastmod: (b.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1] || null,
    });
  }
  list.sort((a, b) => a.id.localeCompare(b.id));
  cache.set(sm, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const t = it.title || '';
  const place = ((t.match(/-\s*([^-]+?)\s*-\s*Paraguay\s*$/i) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const city = place.length ? place[place.length - 1] : null;
  const neighborhood = place.length > 1 ? place.slice(0, -1).join(', ').replace(/^barrio\s+/i, '') : null;
  const clean = t.replace(/\s*-\s*Paraguay\s*$/i, '').replace(/-\s*$/, '').trim();
  const beds = (t.match(/(\d{1,2})\s*(?:dormitorios?|habitaci[oó]n(?:es)?|quartos?|suites?)/i) || [])[1];
  return siteRow({
    id: it.id, url: it.url, title: clean || null,
    description: clean || null,
    price: null, currency: null,
    listingType: /alquiler|aluguel|alugar|loca[cç][aã]o/i.test(t) ? 'rent' : 'sale',
    propertyType: (t.match(/\b(departamento|apartamento|casa|terreno|lote|local comercial|local|oficina|sala comercial|dep[oó]sito|galp[aoó]n|d[uú]plex|quinta|edificio|sobrado|chacra|estancia)\b/i) || [])[1] || null,
    bedrooms: beds ? Number(beds) : null,
    city, neighborhood,
    images: it.images,
    extra: { lastmod: it.lastmod },
  }, ctx);
}

export default { fetchPage, mapListing };
