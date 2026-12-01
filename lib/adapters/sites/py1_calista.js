// py1_calista — CALISTA Inmobiliaria (calista.com.py). Astro static site on Netlify in 4 languages.
// Index: sitemap-index.xml → sitemap-*.xml, Spanish /propiedad/<slug>/ pages only (the /en/ /fr/ /pt/
// copies are translations of the same properties). Detail: the page's own JSON-LD RealEstateListing
// (name, description, address, beds/baths/area/cocheras, offers.price + priceCurrency, sale/rent),
// gallery photos /.netlify/images?url=/uploads/<file> → full size /uploads/<file>, WhatsApp button.
// The /alquiler-temporal/ units are priced per week (short stays) and are not indexed.
import { siteRow, fetchText, stripHtml, decodeEntities, whatsappFrom, countryOf, num } from './kit.js';
import { cached, windowed, jsonLd, meta, oneLine, findCity, typeOf } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://calista.com.py/').replace(/\/?$/, '/');

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_calista:' + base, async () => {
    const idx = await fetchText(`${base}sitemap-index.xml`);
    const maps = [...idx.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    const urls = [];
    for (const sm of maps.length ? maps : [`${base}sitemap-0.xml`]) {
      const xml = await fetchText(sm);
      for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
        const u = m[1];
        if (/\/propiedad\/[^/]+\/?$/.test(u) && !/\.py\/(en|fr|pt)\//.test(u) && !urls.includes(u)) urls.push(u);
      }
    }
    return urls.map((url) => ({ url, id: url.replace(/\/$/, '').split('/').pop() }));
  });
}

function parse(html, it, config) {
  const C = countryOf(config);
  const base = baseOf(config);
  const L = jsonLd(html).find((x) => x && x['@type'] === 'RealEstateListing') || {};
  const about = L.about || {};
  const offer = Array.isArray(L.offers) ? L.offers[0] : L.offers || {};
  const props = Object.fromEntries((about.additionalProperty || []).map((p) => [String(p.name).toLowerCase(), p.value]));
  const locality = about.address?.addressLocality || '';
  const parts = locality.split(',').map((s) => s.trim()).filter(Boolean);
  const isRent = /LeaseOut/i.test(offer.businessFunction || '') || /\/alquiler|alquiler/i.test(it.url + ' ' + (L.name || ''));
  const title = oneLine(decodeEntities(L.name || meta(html, 'og:title') || ''));
  const typeHint = { House: 'casa', Apartment: 'departamento', SingleFamilyResidence: 'casa', Residence: 'casa' }[about['@type']] || null;
  const imgs = [];
  for (const m of html.matchAll(/url=(%2Fuploads%2F[^&"'\s]+)/g)) {
    const u = base + decodeURIComponent(m[1]).replace(/^\//, '');
    if (!imgs.includes(u)) imgs.push(u);
  }
  const price = num(offer.price);
  return {
    id: it.id, url: it.url, title,
    description: stripHtml(String(L.description || meta(html, 'og:description') || '')),
    price: price && price > 0 ? price : null,
    currency: offer.priceCurrency || null,
    listingType: isRent ? 'rent' : 'sale',
    // "Edificio X en pozo" pages sell the building's units (departamentos), not the building
    propertyType: ((t) => (t === 'edificio' && /departamento|dpto|unidad|monoambiente/i.test(L.description || '') ? 'departamento' : t))(typeOf(title, it.id) || typeHint || typeOf(L.description || '')),
    bedrooms: num(about.numberOfBedrooms ?? props.dormitorios),
    bathrooms: num(about.numberOfBathroomsTotal ?? props.banos),
    parking: num(props.cocheras),
    coveredArea: num(about.floorSize?.value ?? props.superficie_m2),
    landArea: num(props.terreno_m2 ?? props.superficie_terreno),
    city: parts.length > 1 ? parts[parts.length - 1] : findCity(locality, title) || (parts[0] || null),
    neighborhood: parts.length > 1 ? parts[0] : null,
    phone: whatsappFrom(html, C.prefix),
    images: imgs,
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
