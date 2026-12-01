// py3 batch (2026-12-01): DIGSA (digsa.com.py, Next.js pages router) — lot developments.
// Index: sitemap.xml → /loteamientos/<SLUG>. Each page's __NEXT_DATA__ carries pageProps.lotes (the lots
// still available, estado LIBRE: manzana, lote, superficie, cuota, plazo, moneda, city/department) and
// geoData.lots (the site's own lot polygons). One row per loteamiento that still has lots available.
// The site only shows monthly instalments (cuota) and a computed cash price; the lots cost less than the
// pipeline's US$ 5,000 sale floor, so the row carries no price (shown as "consultar") and the
// instalment / lot facts go in the description. Photos: fotosdigsa2 S3 bucket (<img> on the page).
import { siteRow, fetchText, pool, decodeEntities } from './kit.js';
import { sitemapLocs, uniq, metaTag } from './py3_generic.js';

const cache = new Map();
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).trim() || null;
const fmt = (n) => Number(n).toLocaleString('es-PY');

async function loadOne(url) {
  const html = await fetchText(url);
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  const pp = JSON.parse(m[1])?.props?.pageProps || {};
  const lotes = (pp.lotes || []).filter((l) => /libre/i.test(l.estado || 'LIBRE'));
  if (!lotes.length) return null;
  const images = uniq([...html.matchAll(/https:\/\/fotosdigsa2\.s3[^"'\s)\\]+\.(?:jpe?g|png|webp)/gi)].map((x) => x[0]));
  const pts = (pp.geoData?.lots || []).flatMap((l) => (l.polygons?.[0] || []));
  const center = pts.length ? [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length] : [null, null];
  const wa = (html.match(/wa\.me\/(\d{8,15})/) || [])[1] || null;
  return { url, slug: url.split('/').pop(), name: pp.desfraccion || lotes[0].desfraccion, lotes, images, center, wa, metaDesc: metaTag(html, 'description') };
}

async function load(config) {
  const base = (config.base_url || 'https://www.digsa.com.py').replace(/\/$/, '');
  const hit = cache.get(base);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const urls = sitemapLocs(await fetchText(`${base}/sitemap.xml`)).filter((u) => /\/loteamientos\/[A-Za-z0-9-]+$/.test(u)).sort();
  const list = (await pool(urls, 3, loadOne)).filter(Boolean);
  cache.set(base, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const l0 = it.lotes[0];
  const sup = it.lotes.map((l) => Number(l.superficie)).filter((x) => x > 0);
  const cuotas = it.lotes.map((l) => Number(l.cuota)).filter((x) => x > 0);
  const cur = /us|usd|\$/i.test(l0.moneda || '') ? 'US$' : 'Gs.';
  const city = titleCase(l0.ciudadfraccion);
  const facts = [
    `${it.lotes.length} lote(s) disponible(s)`,
    sup.length ? `superficie ${Math.min(...sup)}${Math.max(...sup) !== Math.min(...sup) ? `–${Math.max(...sup)}` : ''} m²` : null,
    cuotas.length ? `cuotas desde ${cur} ${fmt(Math.min(...cuotas))} por mes${l0.plazo ? ` (hasta ${l0.plazo} meses)` : ''}` : null,
  ].filter(Boolean).join(' · ');
  return siteRow({
    id: it.slug,
    url: it.url,
    title: `Loteamiento ${titleCase(it.name)}${city ? ` – ${city}` : ''}`,
    description: [decodeEntities(it.metaDesc || ''), facts].filter(Boolean).join('\n'),
    price: null, currency: null,
    listingType: 'sale', propertyType: 'loteamiento',
    landArea: sup.length ? Math.min(...sup) : null,
    city, neighborhood: titleCase(l0.zonafraccion), province: titleCase(l0.deptofraccion),
    lat: it.center[0], lng: it.center[1],
    phone: it.wa,
    images: it.images,
    extra: { lots_available: it.lotes.length, lots: it.lotes.map((l) => ({ manzana: l.manzana, lote: l.lote, superficie: l.superficie, cuota: l.cuota, plazo: l.plazo, moneda: l.moneda })) },
  }, ctx);
}

export default { fetchPage, mapListing };
