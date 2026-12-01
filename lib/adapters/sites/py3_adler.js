// py3 batch (2026-12-01): Adler Bienes Raíces / ADLER Real Estate (www.adler.com.py) — Jimdo site, listings
// are Jimdo blog posts written in German. Index: sitemap.xml (one short URL per listing post, e.g.
// /modernes-haus-pool-candia-atyra-906m2-adler475/), minus the site's navigation pages. Detail: the post's
// <article class="j-blog"> (headline with "#adlerNNN", category, free text with "Preis/Kaufpreis/Miete",
// "Grundstücksfläche", "Wohnfläche", "N Schlafzimmer", "N Badezimmer"), Jimdo CDN photos (largest size per
// image id). Prices in € are left out (no FX conversion here; the € price stays in the description).
import { siteRow, fetchText, pool, decodeEntities } from './kit.js';
import { sitemapLocs, textOf, findCity, uniq } from './py3_generic.js';

const ORIGIN = 'https://www.adler.com.py';
const NAV = /^\/(neuigkeiten|immobilien-katalog|immobilien-paraguay|unser-service|kontakt|impressum|datenschutz|about|app|j|rss|cdn-cgi|sitemap)\b/i;
const cache = new Map();

async function index(config) {
  const origin = (config.base_url || ORIGIN).replace(/\/$/, '');
  const hit = cache.get(origin);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const list = uniq(sitemapLocs(await fetchText(`${origin}/sitemap.xml`)).filter((u) => {
    let p; try { p = new URL(u).pathname; } catch { return false; }
    return p !== '/' && !NAV.test(p) && /^\/[^/]+\/$/.test(p);
  })).sort();
  cache.set(origin, { t: Date.now(), list });
  return list;
}

const deNum = (s) => { if (!s) return null; const v = parseFloat(String(s).replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.')); return Number.isFinite(v) ? v : null; };

function parse(h, url) {
  const art = (h.match(/<article class="j-blog"[\s\S]*?<\/article>/) || [])[0];
  if (!art) return null;
  const h1 = textOf((art.match(/<h1[^>]*j-blog-post--headline[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '');
  const idm = (h1 + ' ' + art).match(/#adler\s?(\d+)|adlerpy\s?(\d+)/i) || url.match(/-(?:adler)?(\d{3})\/$/);
  const num = idm ? (idm[1] || idm[2]) : null;
  const canonical = (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || url;
  const category = textOf((art.match(/class="j-blog-post--category">([\s\S]*?)<\/a>/) || [])[1] || '');
  const body = textOf(art.replace(/<div[^>]*j-blog-post--tags-wrapper[\s\S]*$/, '').replace(/<br\s*\/?>/gi, ' '));
  const tags = [...art.matchAll(/class="j-blog-post--tag" href="[^"]+">([^<]+)</g)].map((m) => decodeEntities(m[1])).filter((t) => t !== 'tagPlaceholder');
  const pm = body.match(/(?:Kaufpreis|Preis|Miete|Mietpreis)[^0-9€$]{0,40}?((?:US\$|USD|€|EUR|Gs\.?)\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+)(?:,-)?\s*(€|Euro|EUR|USD|US\$|Dollar|Guaran[ií]es|Gs)/i);
  let price = null, currency = null, priceText = null;
  if (pm) {
    priceText = pm[0];
    const c = (pm[3] || pm[1] || '').toLowerCase();
    currency = /€|eur/.test(c) ? 'EUR' : /usd|us\$|dollar/.test(c) ? 'USD' : /guaran|gs/.test(c) ? 'PYG' : null;
    price = currency === 'EUR' ? null : deNum(pm[2]);   // € prices: no conversion → left as "consultar"
  }
  const lab = (re) => { const m = body.match(re); return m ? deNum(m[1]) : null; };
  const landQm = lab(/Grundst(?:ü|ue)cks?(?:fläche|groesse|größe)?:?\s*(?:ca\.?\s*)?([\d.,]+)\s*(?:qm|m²|m2)/i) ?? lab(/([\d.,]+)\s*(?:qm|m²|m2)\s*(?:Grundst|großes Grundst)/i);
  const landHa = lab(/Grundst(?:ü|ue)cks?(?:fläche|größe)?:?\s*(?:ca\.?\s*)?([\d.,]+)\s*Hektar/i) ?? lab(/([\d.,]+)\s*Hektar/i);
  const area = lab(/(?:Wohnfläche|Überdachte Fläche|Ueberdachte Fläche|bebaute Fläche|Nutzfläche):?\s*(?:ca\.?\s*)?([\d.,]+)\s*(?:qm|m²|m2)/i);
  const beds = lab(/\b(\d{1,2})\s*Schlafzimmer/i);
  const baths = lab(/\b(\d{1,2})\s*(?:Badezimmer|Bäder|Bädern)/i);
  const ctx = `${category} ${h1} ${url} ${tags.join(' ')}`;
  const rent = /miet|zur miete/i.test(ctx);
  let type = 'casa';
  if (/grundst|baugrund|neubaugebiet|parzelle/i.test(ctx) && !/haus|villa|anwesen/i.test(h1)) type = 'terreno';
  else if (/gewerbe/i.test(ctx)) type = 'local comercial';
  else if (/wohnung|apartment|departamento/i.test(ctx)) type = 'departamento';
  else if (/anwesen|landhaus|rancho|hektar|finca|quinta/i.test(ctx)) type = 'quinta';
  const best = new Map();
  for (const m of art.matchAll(/(https:\/\/image\.jimcdn\.com\/[^"' )\s]+)/g)) {
    const x = decodeEntities(m[1]);
    if (/favicon|logo/i.test(x)) continue;
    const k = (x.match(/\/image\/(i[0-9a-f]+)\//) || [])[1] || x;
    const sz = /transf\/none\//.test(x) ? 1e9 : +((x.match(/dimension=(\d+)x/) || [])[1] || 0);
    const cur = best.get(k);
    if (!cur) best.set(k, { x, sz, order: best.size }); else if (sz > cur.sz) best.set(k, { ...cur, x, sz });
  }
  const images = [...best.values()].sort((a, b) => a.order - b.order).map((v) => v.x);
  const phoneM = h.match(/\+595\s*\(0\)\s*(9\d{2}[\s\d]{6,10})/);
  const loc = findCity(h1, url.replace(/[-/]/g, ' '), body.slice(0, 1500));
  return {
    id: num ? `adler${num}` : new URL(canonical).pathname.replace(/\W+/g, '-').replace(/^-|-$/g, ''),
    url: canonical, title: h1 || null, description: body.slice(0, 8000),
    price, currency, priceText, listingType: rent ? 'rent' : 'sale', propertyType: type,
    bedrooms: beds, bathrooms: baths, coveredArea: area, landArea: landQm ?? (landHa ? landHa * 10000 : null),
    city: loc.city, neighborhood: loc.neighborhood,
    phone: phoneM ? `595${phoneM[1].replace(/\D/g, '')}` : null,
    images, category,
  };
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (u) => parse(await fetchText(u), u));
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(it, ctx) {
  return siteRow({ ...it, extra: { category: it.category || null, price_text: it.priceText || null } }, ctx);
}

export default { fetchPage, mapListing };
