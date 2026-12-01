// py1_karmar — Karmar S.A.I.C. (karmar.com.py). Plain PHP site. Its loteamientos (urbanizacion/<slug>)
// have no photos at all (only an SVG lot plan and a map), so only the "Alquileres / Ventas" section is
// indexed: alquileres-venta.php → alquiler-venta/<slug><id> (stable id order). Detail: h1-h2 title + "En
// Alquiler/En Venta", "Descripción" block (Estado, Inversión Mensual / Precio Gs. n, Superficie de
// Construcción / de Terreno, contact phone), gallery /upload/desanegocio_imagenes/*.
// Items whose Estado says alquilado / vendido are dropped in the index (the 7 pages are read once).
import { siteRow, fetchText, stripHtml, parseMoney, normalizePhone, countryOf, num } from './kit.js';
import { cached, oneLine, abs, findCity, typeOf, textNums } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://karmar.com.py/').replace(/\/?$/, '/');

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_karmar:' + base, async () => {
    const h = await fetchText(`${base}alquileres-venta.php`);
    const links = [...new Set([...h.matchAll(/href="(alquiler-venta\/[^"]+?(\d+))"/g)].map((m) => `${m[2]}|${abs(m[1], base)}`))]
      .map((s) => { const [id, url] = s.split('|'); return { id, url }; })
      .sort((a, b) => Number(a.id) - Number(b.id));
    const out = [];
    for (const it of links) {
      let html;
      try { html = await fetchText(it.url); } catch { continue; }
      const t = oneLine(stripHtml(html) || '');
      const estado = (t.match(/Estado:\s*([^.]+)\./) || [])[1] || '';
      if (/alquilad|vendid|reservad/i.test(estado)) continue;
      out.push({ ...it, html, t, estado });
    }
    return out;
  });
}

function parse(it, config) {
  const C = countryOf(config);
  const h = it.html;
  const hs = [...h.matchAll(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/g)].map((m) => oneLine(stripHtml(m[1])));
  const desc = (it.t.match(/Descripci[oó]n\s+(.+?)\s+(?:Amenities|Medios de Pago)/) || [])[1] || '';
  const amen = (it.t.match(/Amenities\s+(.+?)\s+(?:-->|Medios de Pago)/) || [])[1] || '';
  const isRent = /alquil/i.test(it.estado) || /alquiler/i.test(hs[1] || '');
  const pm = desc.match(/(?:Inversi[oó]n Mensual|Precio)[^:]*:\s*((?:Gs\.?|US\$|USD)\s*[\d.,]+)/i);
  const money = pm ? parseMoney(pm[1], C.currency) : { price: null, currency: null };
  const sc = num((desc.match(/Superficie de Construcci[oó]n:\s*([\d.,]+)\s*m/i) || [])[1]);
  const st = num((desc.match(/Superficie de Terreno:\s*([\d.,]+)\s*m/i) || [])[1]);
  const phone = normalizePhone((desc.match(/\+595[\d\s]{9,13}/) || [])[0], C.prefix);
  const slugType = (it.url.match(/alquiler-venta\/([a-z-]+?)\d+$/) || [])[1] || '';
  const imgs = [...new Set([...h.matchAll(/(?:src|href)="([^"]*\/upload\/desanegocio_imagenes\/[^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => abs(m[1], baseOf(config))))];
  const n = textNums(`${desc} ${amen}`);
  const words = { tres: 3, dos: 2, cuatro: 4, una: 1, un: 1, cinco: 5 };
  const bedW = (amen.match(/\b(una|dos|tres|cuatro|cinco)\s+habitaciones/i) || [])[1];
  return {
    id: it.id, url: it.url, title: [hs[0], hs[1]].filter(Boolean).join(' - '),
    description: [desc, amen].filter(Boolean).join('\n'),
    price: money.price, currency: money.currency,
    listingType: isRent ? 'rent' : 'sale',
    propertyType: typeOf(slugType.replace(/-/g, ' '), hs[0] || '') || null,
    bedrooms: n.bedrooms ?? (bedW ? words[bedW.toLowerCase()] : null), bathrooms: n.bathrooms, parking: n.parking > 10 ? null : n.parking,   // big office car parks stay in the text
    coveredArea: sc, landArea: st ?? n.land,
    city: findCity(hs[0] || '', desc) || config.default_city || null,
    neighborhood: (desc.match(/barrio\s+([A-ZÁÉÍÓÚÑ][\wáéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)?)/) || [])[1] || null,
    phone,
    images: imgs,
    extra: { estado: it.estado || null },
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
