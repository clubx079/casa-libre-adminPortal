// Venezuelan agency sites whose page fills its catalogue from ONE public feed of the site itself
// (no detail pages needed) — site_ve_feeds, 2026-12-01. config.shape picks the feed:
//   'realtorsluxe'  realtorsluxe.com          GET /api?a=list (its Netlify function; fallback /propiedades.json)
//                   → { propiedades: [{ id, fecha, estado, ciudad, zona, tipo, operacion, descripcion, precio, hab,
//                   banos, puestos, m2, fotos[] }] }; photos via the site's img(): "b-<file>" → /img/<file>, other ids →
//                   lh3.googleusercontent.com/d/<id>=w1400; link /#p=<id> (the site's own share link)
//   'globalcc'      asesoriainmobiliaria.com.ve  GET /api/properties → [{ id, zona "Ciudad - Zona", operacion, precio,
//                   titulo, tipo_inmueble, caracteristicas[], notas_adicionales, fotos[], status }]; hidden statuses
//                   (borrador/inactiva/…) and demo records skipped, as the page does; link /?prop=<id>
//   'blogger'       a Blogger site (decohogarinmobiliaria.com): GET /feeds/posts/default?alt=json&max-results=150
//                   &start-index=N; labels → operation/type/bedrooms, post HTML → description, price ("Precio"/"Canon"),
//                   photos; posts titled [Alquilada]/[Vendido]/[Reservado] skipped
// Prices on these sites are US$ ("$", "Ref."). The agent's phone is taken from the listing text when written
// there, else config.contact_phone (the agency WhatsApp). Index sorted by id / publish date (stable order).
import { siteRow, getJson, cached, baseOf, finish, num, firstNum, int, typeOf, opOf, money, text, textBlock, decode, uniq, pageImages } from './ve_core.js';

const HIDDEN = /^(borrador|draft|inactiva|rechazada|pendiente|no_visible)$/i;
const CLOSED = /\[(alquilad[oa]|vendid[oa]|reservad[oa])\]/i;

async function index(config) {
  const base = baseOf(config);
  return cached(`ve_feeds:${config.shape}:${base}`, async () => {
    if (config.shape === 'realtorsluxe') {
      let r = await getJson(`${base}/api?a=list`);
      if (!Array.isArray(r.json?.propiedades)) r = await getJson(`${base}/propiedades.json`);
      const list = r.json?.propiedades;
      if (!Array.isArray(list)) throw new Error(`ve_feeds realtorsluxe: HTTP ${r.status || r.error}`);
      return list.map((p) => ({ k: `${p.fecha || ''}|${p.id}`, p })).sort((a, b) => (a.k < b.k ? -1 : 1)).map((x) => x.p);
    }
    if (config.shape === 'globalcc') {
      const r = await getJson(`${base}/api/properties`);
      if (!Array.isArray(r.json)) throw new Error(`ve_feeds globalcc: HTTP ${r.status || r.error}`);
      return r.json.filter((p) => !HIDDEN.test(String(p.status || '')) && !p.demo && !/demo/i.test(String(p.status || ''))).sort((a, b) => Number(a.id) - Number(b.id));
    }
    if (config.shape === 'blogger') {
      const out = [];
      for (let start = 1; start < 5000; start += 150) {
        const r = await getJson(`${base}/feeds/posts/default?alt=json&max-results=150&start-index=${start}`);
        const f = r.json?.feed;
        if (!f) { if (start === 1) throw new Error(`ve_feeds blogger: HTTP ${r.status || r.error}`); break; }
        const e = f.entry || [];
        out.push(...e);
        if (e.length < 150) break;
      }
      return out.filter((e) => !CLOSED.test(e.title?.$t || '')).sort((a, b) => String(a.published?.$t || '').localeCompare(String(b.published?.$t || '')));
    }
    throw new Error('ve_feeds: config.shape must be realtorsluxe | globalcc | blogger');
  });
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(p, { source, config, pygPerUsd }) {
  const base = baseOf(config);
  const abs = (u) => (/^https?:/i.test(u) ? u : `${base}${String(u).startsWith('/') ? '' : '/'}${u}`);
  let f;
  if (config.shape === 'realtorsluxe') {
    const img = (id) => (String(id).startsWith('b-') ? `${base}/img/${encodeURIComponent(String(id).slice(2))}` : `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w1400`);
    f = {
      id: String(p.id), url: `${base}/#p=${p.id}`,
      title: `${p.tipo || 'Propiedad'}${p.zona ? ` en ${p.zona}` : ''}`, description: p.descripcion || null,
      price: num(p.precio) || null, currency: 'USD',
      listingType: opOf(p.operacion), propertyType: typeOf(p.tipo) || p.tipo || null,
      bedrooms: int(p.hab), bathrooms: int(p.banos), parking: int(p.puestos), coveredArea: num(p.m2) || null,
      city: p.ciudad || null, neighborhood: p.zona || null, province: p.estado || null,
      images: (p.fotos || []).map(img),
    };
  } else if (config.shape === 'globalcc') {
    const feat = (re) => firstNum((p.caracteristicas || []).find((x) => re.test(x)));
    const covered = feat(/Construc|Techado|[ÁA]rea/i) ?? feat(/m²|m2/i);
    const [city, ...zone] = String(p.zona || '').split(' - ');
    f = {
      id: String(p.id), url: `${base}/?prop=${p.id}`, title: p.titulo || '', description: p.notas_adicionales || null,
      price: num(p.precio) || null, currency: 'USD',
      listingType: opOf(p.operacion), propertyType: typeOf(p.tipo_inmueble, p.titulo) || p.tipo_inmueble || null,
      bedrooms: int(feat(/Hab/i)), bathrooms: int(feat(/Baño/i)), parking: int(feat(/Puesto/i)), coveredArea: covered,
      city: city?.trim() || null, neighborhood: zone.join(' - ').trim() || null,
      images: (p.fotos || []).map(abs),
    };
  } else {
    const html = p.content?.$t || p.summary?.$t || '';
    const t = text(html);
    const labels = (p.category || []).map((c) => String(c.term || ''));
    const url = (p.link || []).find((l) => l.rel === 'alternate')?.href || '';
    const pz = t.match(/(?:precio|canon)[^:\d]{0,40}:?\s*((?:US\$|\$|Ref\.?|Bs\.?|USD)?\s*\d[\d .,]*\s*(?:US\$|\$|USD|Bs\.?)?)/i) || t.match(/(\d[\d .,]*\s*\$)/);
    const m = pz ? money(pz[1]) : { price: null, currency: null };
    const title = decode(p.title?.$t || '');
    f = {
      id: String(p.id?.$t || '').replace(/^.*post-/, '') || url, url, title, description: textBlock(html) || null,
      price: m.price, currency: m.currency || 'USD',
      listingType: labels.includes('alquiler') ? 'rent' : labels.includes('venta') ? 'sale' : opOf(title, t),
      propertyType: typeOf(labels.find((l) => /^(apartamento|casa|local|oficina|terreno|habitacion|anexo|edificio|galpon)$/i.test(l)), title),
      bedrooms: int((labels.map((l) => (l.match(/^(\d+)-habitaci/i) || [])[1]).find(Boolean))),
      city: labels.find((l) => /^(caracas|miranda|los teques|guarenas|guatire)$/i.test(l)) || null,
      images: uniq(pageImages(html, url, { keep_size: true, img_match: 'blogger[.]googleusercontent[.]com|bp[.]blogspot[.]com|[.](jpe?g|png|webp)' })).map((u) => u.replace(/\/s\d{2,4}(-[a-z0-9-]+)?\//i, '/s1600/').replace(/=s\d{2,4}(-[a-z0-9-]+)?$/i, '=s1600')),
    };
  }
  return siteRow(finish(f, config), { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
