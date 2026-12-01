// py1_insignia — Insignia (brand of Grupo Invursa; invursa.com.py redirects to insigniapy.com). PHP site.
// Index: /proyectos → every /proyectos/<slug> page (project name + city line + delivery dates) → its
// available unit typologies /departamentos/<id> (project order, then unit order). Detail: /departamentos/<id>
// → title "<unit>" + project, financing plans (Entrega inicial + Cuota mensual = down payment and monthly
// installment, NOT a total price → description only, no price), Dormitorios / Baños / Superficie total /
// Cochera, amenities, photos = the site's own /departamentos/<id>/imagenes/<k>, WhatsApp.
import { siteRow, fetchText, stripHtml, whatsappFrom, countryOf, num } from './kit.js';
import { cached, windowed, oneLine, findCity } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://insigniapy.com/').replace(/\/?$/, '/');
const linesOf = (h) => (stripHtml(String(h).replace(/<(head|script|style|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ')) || '').split('\n').map((s) => s.trim()).filter(Boolean);

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_insignia:' + base, async () => {
    const idx = await fetchText(`${base}proyectos`);
    const projs = [...new Set([...idx.matchAll(/href="((?:https?:\/\/[^/"]+)?\/proyectos\/[a-z0-9-]+)"/g)].map((m) => new URL(m[1], base).href))];
    const out = [];
    for (const p of projs) {
      let h;
      try { h = await fetchText(p); } catch { continue; }
      const L = linesOf(h);
      const name = oneLine(stripHtml((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '')) || p.split('/').pop().toUpperCase();
      const k = L.indexOf(name);
      const cityLine = oneLine(stripHtml((h.match(/<h1[^>]*>[\s\S]*?<\/h1>\s*<p[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '')) || (k >= 0 ? L[k + 1] || '' : '');
      const entregas = k >= 0 && /ENTREGAS/i.test(L.slice(k, k + 6).join(' ')) ? L.slice(L.indexOf('ENTREGAS', k) + 1, L.indexOf('ENTREGAS', k) + 3).join(' / ') : '';
      for (const m of h.matchAll(/\/departamentos\/(\d+)(?![\d/])/g)) {
        if (!out.some((x) => x.id === m[1])) out.push({ id: m[1], url: `${base}departamentos/${m[1]}`, project: name, cityLine, entregas });
      }
    }
    return out;
  });
}

function parse(html, it, config) {
  const C = countryOf(config);
  const base = baseOf(config);
  const t = oneLine(stripHtml((html.match(/<title>([^<]*)/) || [])[1] || '')).replace(/\s*\|\s*Insignia\s*$/i, '');
  const [unit, project] = t.split(/\s+—\s+/);
  const L = linesOf(html);
  const val = (label) => { const l = L.find((x) => x.startsWith(label + ':')); return l ? l.slice(label.length + 1).trim() : null; };
  const fin = L.slice(L.indexOf('FINANCIACIÓN') + 1, L.indexOf('COMODIDADES')).join(' ');
  const amen = L.indexOf('AMENITIES') >= 0 ? L.slice(L.indexOf('AMENITIES') + 1, L.findIndex((x, i) => i > L.indexOf('AMENITIES') && /^CONSULTAR/i.test(x))) : [];
  const comod = L.indexOf('COMODIDADES') >= 0 ? L.slice(L.indexOf('COMODIDADES') + 1, L.indexOf('AMENITIES') > 0 ? L.indexOf('AMENITIES') : undefined) : [];
  const status = /Última unidad disponible/i.test(html) ? 'Última unidad disponible' : null;
  const imgs = [...new Set([...html.matchAll(/\/departamentos\/\d+\/imagenes\/\d+/g)].map((m) => new URL(m[0], base).href))];
  const proj = project || it.project;
  return {
    id: it.id, url: it.url, title: `${unit || t}${proj ? ` — ${proj}` : ''}`,
    description: [proj ? `Proyecto ${proj}${it.cityLine ? `, ${it.cityLine}` : ''}.` : null, status, it.entregas ? `Entregas: ${it.entregas}.` : null, fin ? `Financiación: ${fin}.` : null, comod.length ? `Comodidades: ${comod.join(', ')}.` : null, amen.length ? `Amenities: ${amen.join(', ')}.` : null].filter(Boolean).join('\n'),
    price: null, currency: null, listingType: 'sale', propertyType: 'departamento',
    bedrooms: num(val('Dormitorios')), bathrooms: num(val('Baños')), parking: num(val('Cochera incluida')),
    coveredArea: num(String(val('Superficie total') || '').replace(/\s*m².*$/, '').replace('.', ',')),
    city: findCity(it.cityLine) || it.cityLine || config.default_city || null,
    phone: whatsappFrom(html, C.prefix),
    images: imgs,
    extra: { project: proj || null },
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
