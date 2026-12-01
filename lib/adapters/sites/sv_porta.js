// Adapter: Porta Boutique Inmobiliaria (porta-realestate.com, El Salvador) — Next.js app-router site.
// Index: the site's own /sitemap.xml (/propiedades/<slug>), sorted → stable order.
// Detail: GET /propiedades/<slug>:
//   • JSON-LD RealEstateListing: identifier (ref, e.g. DA874), name, description, photos, offer price/currency;
//   • header: kicker "Apartamento en venta" (type + operation), address "Barrio, Municipio, Departamento · El Salvador";
//   • "Detalles" list: free-text lines ("Área de construcción: 127.05 m²", "3 baños completos", "2 habitaciones…");
//   • the RSC map payload "center":{lat,lng} (the site's own approximate pin, 1 km circle);
//   • the advisor's WhatsApp (wa.me link / whatsappPhone).
// Photos: the JSON-LD /media/<id>/wm-1920.webp (watermarked full size; the clean ones are short-lived signed URLs).
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num } from './kit.js';

const DEFAULT_BASE = 'https://porta-realestate.com';

async function index(base) {
  const xml = await fetchText(`${base}/sitemap.xml`);
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => decodeEntities(m[1]))
    .filter((u) => /\/propiedades\/[^/?#]+\/?$/.test(u));
  return [...new Set(urls)].sort();
}

function lines(html) {
  return (html.match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || []).map((li) => stripHtml(li) || '').filter(Boolean);
}

function sumCount(ls, re) {
  let n = 0, found = false;
  for (const l of ls) { const m = l.match(re); if (m) { n += Number(m[1]); found = true; } }
  return found ? n : null;
}

export function parseDetail(html, url) {
  let ld = null;
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); for (const n of [].concat(j)) if (/RealEstateListing|Product|Residence|Apartment|House/i.test([].concat(n['@type'] || []).join(','))) ld = ld || n; } catch { /* skip */ }
  }
  ld = ld || {};
  const kicker = stripHtml((html.match(/<p class="kicker">([\s\S]*?)<\/p>/) || [])[1] || '') || '';
  const address = decodeEntities((html.match(/_address" title="([^"]*)"/) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const priceTxt = stripHtml((html.match(/_price"><strong>([\s\S]*?)<\/strong>/) || [])[1] || '') || '';
  const di = html.indexOf('<h2>Detalles</h2>');
  const detailsHtml = di < 0 ? '' : html.slice(di + 17, di + 40000).split(/property-tags|<h2>/)[0];
  const ls = lines(detailsHtml);
  const center = html.match(/\\?"center\\?":\{\\?"lat\\?":(-?[\d.]+),\\?"lng\\?":(-?[\d.]+)\}/);
  const wa = (html.match(/wa\.me\/\+?(\d{8,15})/) || [])[1] || (html.match(/\\?"whatsappPhone\\?":\\?"([^"\\]+)/) || [])[1] || null;
  const agent = (html.match(/\\?"agents\\?":\[\{\\?"id\\?":\\?"[^"\\]*\\?",\\?"slug\\?":\\?"[^"\\]*\\?",\\?"name\\?":\\?"([^"\\]+)/) || [])[1] || null;
  return { url, ld, kicker, address, priceTxt, ls, center, wa, agent };
}

async function fetchPage(config = {}, filters = {}, skip = 0, top = 50) {
  const base = String(config.base_url || DEFAULT_BASE).replace(/\/+$/, '');
  const urls = await index(base);
  const win = urls.slice(skip, skip + top);
  const items = await pool(win, 3, async (u) => parseDetail(await fetchText(u), u));
  return { total: urls.length, items: items.filter(Boolean) };
}

function mapListing(it, ctx) {
  const { ld, kicker, address, ls } = it;
  const offer = [].concat(ld.offers || [])[0] || {};
  const slug = it.url.replace(/\/+$/, '').split('/').pop();
  const id = String(ld.identifier?.value ?? ld.identifier ?? slug);
  // "Colonia San Luis, San Antonio Abad, San Salvador · El Salvador"
  const parts = address.split('·')[0].split(',').map((s) => s.trim()).filter(Boolean);
  let province = parts.length >= 2 ? parts[parts.length - 1] : null;
  let city = parts.length >= 2 ? parts[parts.length - 2] : parts[0] || null;
  let neighborhood = parts.length >= 3 ? parts.slice(0, parts.length - 2).join(', ') : null;
  // "Colonia Escalón, San Salvador" / "San Benito, San Salvador": a colonia/zone first → it is the neighborhood
  if (parts.length === 2 && (/^(col\.?|colonia|residencial|urbanizaci[oó]n|barrio|reparto|lotificaci[oó]n|zona)\b/i.test(parts[0]) || /^(san benito|escal[oó]n|la mascota|maquilishuat|san francisco)$/i.test(parts[0]))) {
    neighborhood = parts[0]; city = parts[1]; province = null;
  }
  const rent = /alquiler|renta/i.test(kicker);
  const ptype = kicker.replace(/\s+en\s+(venta|alquiler|renta).*$/i, '').trim();
  let price = num(offer.price);
  let currency = offer.priceCurrency || 'USD';
  if (!price) { const m = it.priceTxt.match(/\$\s*([\d,.]+)/); if (m) price = num(m[1]); }
  const all = ls.join('\n');
  const area = (all.match(/[ÁA]rea (?:de )?construcci[oó]n\s*:?\s*([\d.,]+)\s*m/i) || all.match(/[ÁA]rea (?:[úu]til|privada|total)\s*:?\s*([\d.,]+)\s*m/i) || [])[1];
  const landM = all.match(/[ÁA]rea (?:de )?terreno\s*:?\s*([\d.,]+)\s*(m|v)/i);
  let land = landM ? num(landM[1]) : null;
  if (land && /v/i.test(landM[2])) land = Math.round(land * 0.698737 * 100) / 100;
  const beds = sumCount(ls, /^(\d{1,2})\s+(?:habitaci|dormitor|rec[aá]mara)/i) ?? (ls.filter((l) => /^habitaci[oó]n/i.test(l)).length || null);
  const baths = sumCount(ls, /^(\d{1,2})\s+(?:medios?\s+)?ba[ñn]os?/i) ?? (ls.filter((l) => /^ba[ñn]o/i.test(l)).length || null);
  const parking = sumCount(ls, /^(\d{1,2})\s+(?:espacios|estacionamientos?|parqueos?|plazas)/i) ?? (Number((all.match(/estacionamiento[^\n]*?para\s+(\d{1,2})\s+veh/i) || [])[1]) || null);
  const images = [].concat(ld.image || []).map((x) => (typeof x === 'string' ? x : x?.url)).filter(Boolean);
  return siteRow({
    id, url: it.url, title: ld.name || null,
    description: ld.description || null,
    price, currency, listingType: rent ? 'rent' : 'sale', propertyType: ptype || ld.about?.['@type'] || null,
    bedrooms: beds, bathrooms: baths, parking, coveredArea: num(area), landArea: land,
    city, neighborhood, province, address: parts.join(', ') || null,
    lat: it.center ? it.center[1] : null, lng: it.center ? it.center[2] : null,
    phone: it.wa, contactName: null,
    images,
    extra: { ref: id, kicker, agent: it.agent, pin_precision: 'approx_1km' },
  }, ctx);
}

export default { fetchPage, mapListing };
