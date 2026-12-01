// py1_5flags — 5 Flags Real Estate (5flagscapital.com). Astro site: /oportunidades-de-inversion
// server-renders one card per project/offer (<div class="opps-card glass-panel ..." id data-category
// data-title data-price data-html-url>) with Ubicación, "Desde n$" price, value proposal, photos and the
// WhatsApp button. Everything comes from that single page (stable page order), no detail fetch needed.
import { siteRow, fetchText, stripHtml, decodeEntities, whatsappFrom, countryOf, num } from './kit.js';
import { cached, abs, oneLine, findCity, typeOf } from './py1_pages.js';

async function cards(config) {
  const base = (config.base_url || 'https://5flagscapital.com/').replace(/\/?$/, '/');
  const index = config.index_url || `${base}oportunidades-de-inversion`;
  return cached('py1_5flags:' + index, async () => {
    const html = await fetchText(index);
    const C = countryOf(config);
    const pagePhone = whatsappFrom(html, C.prefix);
    const parts = html.split(/(?=<div class="opps-card glass-panel)/).slice(1);
    const out = [];
    const seen = new Set();
    for (const p0 of parts) {
      const p = p0.split(/<\/main>|<footer/)[0];
      const attr = (n) => { const m = p.match(new RegExp(`\\b${n}="([^"]*)"`)); return m ? decodeEntities(m[1]).trim() : null; };
      const id = (attr('id') || '').replace(/^card-/, '') || attr('data-title');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const stats = Object.fromEntries([...p.matchAll(/class="opps-card__label"[^>]*>([\s\S]*?)<\/span>\s*<(?:span|p) class="opps-card__(?:stat-val|text)[^"]*"[^>]*>([\s\S]*?)<\/(?:span|p)>/g)]
        .map((m) => [oneLine(stripHtml(m[1])).replace(/:$/, ''), oneLine(stripHtml(m[2]))]));
      const priceTxt = stats['Precio'] || '';
      const price = num(attr('data-price'));
      const detail = attr('data-html-url');
      const loc = stats['Ubicación'] || '';
      out.push({
        id,
        url: detail ? abs(detail, base) : `${index}#card-${encodeURIComponent(id)}`,
        title: attr('data-title') || id,
        description: [stats['Propuesta de Valor'], stats['Rentabilidad Proyectada'] ? `Rentabilidad proyectada: ${stats['Rentabilidad Proyectada']}` : null, priceTxt ? `Precio: ${priceTxt}` : null, loc ? `Ubicación: ${loc}` : null].filter(Boolean).join('\n'),
        price: price && price > 0 ? price : null,
        currency: price ? (/gs|₲/i.test(priceTxt) ? 'PYG' : 'USD') : null,
        listingType: 'sale',
        propertyType: typeOf(attr('data-category') || '', p.match(/class="opps-card__tag"[^>]*>([\s\S]*?)<\/span>/)?.[1] || '') || 'departamento',
        city: findCity(loc) || (loc.split(/[,–-]/)[0] || '').trim() || config.default_city || null,
        neighborhood: null,
        phone: whatsappFrom(p, C.prefix) || pagePhone,
        images: [...new Set([...p.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => decodeEntities(m[1])))].filter((u) => !/logo|icon/i.test(u)),
        extra: { project: true, price_text: priceTxt || null, tag: attr('data-category') },
      });
    }
    return out;
  });
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await cards(config);
    return { total: list.length, items: list.slice(skip, skip + top) };
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
