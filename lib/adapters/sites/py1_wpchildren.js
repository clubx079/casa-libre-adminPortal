// py1_wpchildren — WordPress sites whose listings are plain WP *pages* grouped under parent pages
// (e.g. Inmobiliaria Confort: Condominios / Loteamientos / Casas), read from the site's own public REST API:
//   GET <wp_api>/wp/v2/pages?per_page=100&page=N → pages whose parent is in config.parents ({ id: type })
// + optionally one "gallery" page (config.gallery_page_id) whose lightbox items are one property each
//   (caption = title, full-size image; listing URL = page#item-N).
// Order: child pages by id desc, then gallery items in page order. Photos = wp-content/uploads images in the
// page content (thumbnail suffix dropped), logos/icons/maps left out. Price only if the page states a
// "US$ / Gs." amount that is not a cuota (config.detect_price); cuotas stay in the description.
import { siteRow, fetchJson, stripHtml, decodeEntities, whatsappFrom, countryOf } from './kit.js';
import { cached, pageImages, oneLine, findCity, typeOf, textNums, reOf } from './py1_pages.js';

const apiOf = (config) => (config.wp_api || `${String(config.base_url).replace(/\/?$/, '/')}wp-json`).replace(/\/$/, '');

async function indexList(config) {
  const api = apiOf(config);
  return cached('py1_wpchildren:' + api, async () => {
    const pages = [];
    for (let p = 1; p <= 10; p++) {
      let v;
      try { v = await fetchJson(`${api}/wp/v2/pages?per_page=100&page=${p}`); } catch (e) { if (p > 1) break; throw e; }
      if (!Array.isArray(v) || !v.length) break;
      pages.push(...v);
      if (v.length < 100) break;
    }
    const parents = config.parents || {};
    const out = pages.filter((x) => parents[String(x.parent)]).sort((a, b) => b.id - a.id)
      .map((x) => ({ kind: 'page', id: String(x.id), url: x.link, type: parents[String(x.parent)], title: decodeEntities(stripHtml(x.title?.rendered || '') || ''), html: x.content?.rendered || '', modified: x.modified }));
    const g = config.gallery_page_id ? pages.find((x) => String(x.id) === String(config.gallery_page_id)) : null;
    if (g) {
      let n = 0;
      for (const m of String(g.content?.rendered || '').matchAll(/<a class="image-lightbox[^"]*" href="([^"]+)" title="([^"]*)"[\s\S]*?(?:srcset="([^"]*)")?[^>]*>/g)) {
        n++;
        const set = String(m[3] || '').split(',').map((s) => s.trim().split(/\s+/)).filter((x) => x[0]);
        const best = set.sort((x, y) => parseInt(y[1]) - parseInt(x[1]))[0]?.[0] || m[1];
        out.push({ kind: 'gallery', id: `${g.id}-${n}`, url: `${g.link}#item-${n}`, title: decodeEntities(m[2]), img: best.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)$)/i, '') });
      }
    }
    return out;
  });
}

function parse(it, config) {
  const C = countryOf(config);
  const title = oneLine(it.title);
  if (it.kind === 'gallery') {
    return {
      id: it.id, url: it.url, title, description: title,
      price: null, currency: null, listingType: 'sale',
      propertyType: typeOf(title.replace(/\burb\./i, 'urbanizacion')) || (/h\.?a\.?\b|hect/i.test(title) ? 'campo' : config.default_type || 'casa'),
      city: findCity(title) || config.default_city || null,
      images: [it.img],
      extra: { gallery_item: true },
    };
  }
  const text = (stripHtml(it.html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')) || '').replace(/#[\w-]+\s*\{[^}]*\}/g, ' ').replace(/jQuery[\s\S]*$/, '').replace(/[ \t]+/g, ' ').trim();
  const n = textNums(text);
  const imgs = pageImages(it.html, it.url, { include: /wp-content\/uploads\/.*\.(jpe?g|png|webp)/i, exclude: reOf(config.img_exclude_re) });
  const type = { loteamiento: 'loteamiento', condominio: 'casa', casa: 'casa' }[String(it.type).toLowerCase()] || typeOf(title, text) || null;
  return {
    id: it.id, url: it.url, title,
    description: text.slice(0, 3000),
    price: null, currency: null, listingType: 'sale',
    propertyType: typeOf(title) === 'dúplex' ? 'dúplex' : (/d[uú]plex/i.test(text.slice(0, 200)) && type === 'casa' ? 'dúplex' : type),
    bedrooms: n.bedrooms, bathrooms: n.bathrooms, parking: n.parking, coveredArea: n.covered, landArea: n.land,
    city: findCity(title, text.slice(0, 600)) || config.default_city || null,
    phone: whatsappFrom(it.html, C.prefix),
    images: imgs,
    extra: { section: it.type, modified: it.modified || null },
  };
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await indexList(config);
    return { total: list.length, items: list.slice(skip, skip + top).map((it) => parse(it, config)) };
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
