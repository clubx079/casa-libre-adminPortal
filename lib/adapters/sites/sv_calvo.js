// Adapter: Calvo Bienes Raíces (calvobienesraices.com, El Salvador) — Angular SSR site.
// Index: the site's own /sitemap.xml (/properties/detail/<slug>), sorted → stable order.
// Detail: the page's Angular TransferState <script id="ng-state" type="application/json"> holds the
// site's full property record (b.property): _id, title, offerType sale|rent, price/currency, features
// ("4 habitaciones", "4 baños", "6 Parqueos", "120 m²", "3,553 V²"), location {city, department, reference},
// coordinates {lat,lng} (the site's own pin), featuredImage + multimedia keys on the site's public S3 bucket,
// category/subcategory, description HTML.
// Contact: the office phone on the page (tel: link) or config.contact_phone.
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num } from './kit.js';

const DEFAULT_BASE = 'https://calvobienesraices.com';
const S3 = 'https://calvo-bienes-raices-public.s3.us-east-2.amazonaws.com/';
const V2_M2 = 0.698737;

async function index(base) {
  const xml = await fetchText(`${base}/sitemap.xml`);
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => decodeEntities(m[1])).filter((u) => /\/properties\/detail\/[^/?#]+/.test(u));
  return [...new Set(urls)].sort();
}

function parseDetail(html, url) {
  const m = html.match(/<script id="ng-state" type="application\/json">([\s\S]*?)<\/script>/);
  let st = null; try { st = m ? JSON.parse(m[1]) : null; } catch { st = null; }
  const slug = url.replace(/\/+$/, '').split('/').pop();
  const p = st && Object.values(st).map((v) => v?.b?.property).find((x) => x && x.slug && (x.slug === slug || url.endsWith(x.slug)));
  if (!p) return null;
  const tel = (html.match(/href="tel:([^"]+)"/) || [])[1] || null;
  const wa = (html.match(/wa\.me\/\+?(\d{8,15})/) || [])[1] || null;
  return { url, p, phone: wa || tel };
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const base = String(config.base_url || DEFAULT_BASE).replace(/\/+$/, '');
  const urls = await index(base);
  const items = await pool(urls.slice(skip, skip + top), 3, async (u) => parseDetail(await fetchText(u), u));
  return { total: urls.length, items: items.filter(Boolean) };
}

function mapListing(it, ctx) {
  const { p } = it;
  const feats = [...(p.features || []), ...(p.propertyDetails || []).map((d) => `${d.title || ''} ${d.value || ''}`.trim())].map((s) => String(s).trim());
  const pick = (re) => { for (const f of feats) { const m = f.match(re); if (m) return Number(m[1]); } return null; };
  const beds = pick(/^(\d{1,2})\s*(?:habitaci|dormitor|rec[aá]mara)/i);
  const baths = pick(/^(\d{1,2})\s*(?:medios?\s+)?ba[ñn]os?/i);
  const parking = pick(/^(\d{1,2})\s*(?:parqueos?|estacionamientos?|cocheras?|garajes?)/i);
  let covered = null, land = null;
  for (const f of feats) {
    const mm = f.match(/^(?:[ÁA]rea\s*)?(?:Desde:\s*)?([\d.,]+)\s*m(?:²|2|ts)/i);
    const vv = f.match(/^([\d.,]+)\s*(?:v²|v2|varas)/i);
    if (mm && covered == null) covered = num(mm[1]);
    if (vv && land == null) land = Math.round(num(vv[1]) * V2_M2 * 100) / 100;
    const mz = f.match(/^([\d.,]+)\s*(?:mz|manzanas?)\b/i);
    if (mz && land == null) land = Math.round(num(mz[1]) * 6987.37);
  }
  const cats = [...(p.subcategory || []), ...(p.category || [])].map((c) => c.name).filter(Boolean);
  const isLand = /terreno|lote/i.test(cats.join(' ') + ' ' + p.title);
  if (isLand && land == null && covered != null) { land = covered; covered = null; }
  const images = [p.featuredImage?.key, ...(p.multimedia || []).filter((x) => /^image\//.test(x.type || 'image/')).map((x) => x.key)].filter(Boolean).map((k) => S3 + k);
  const ref = String(p.location?.reference || '').replace(/,?\s*El Salvador\s*$/i, '').trim();
  const nb = ref && !/[\d+]/.test(ref) && ref !== p.location?.city ? ref.split(',')[0].trim() : null;
  return siteRow({
    id: p._id, url: it.url, title: decodeEntities(String(p.title || '').replace(/\s+/g, ' ').trim()),
    description: stripHtml(String(p.description || '').replace(/<\/(p|h\d|li)>/gi, '</$1><br>')),
    price: p.price, currency: p.currency || 'USD',
    listingType: p.offerType === 'rent' ? 'rent' : 'sale',
    propertyType: cats[0] || null,
    bedrooms: beds, bathrooms: baths, parking, coveredArea: covered, landArea: land,
    city: (p.location?.city && !/^el salvador$/i.test(p.location.city) ? p.location.city : null) || p.location?.department || null, province: p.location?.department || null, neighborhood: nb && nb !== p.location?.city ? nb : null,
    address: ref || null,
    lat: p.coordinates?.lat, lng: p.coordinates?.lng,
    phone: it.phone, images,
    extra: { categories: cats, features: p.features || [], published_at: p.publishedAt || null },
  }, ctx);
}

export default { fetchPage, mapListing };
