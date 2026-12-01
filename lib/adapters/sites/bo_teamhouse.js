// Team House Inmobiliaria (teamhouse.casa, La Paz), custom PHP site, bo batch 2026-12-01.
// Index: GET /propiedades.php?ajax=1&c=<offset>&pageSize=20&q=&estado= (the site's own infinite-scroll fragment,
// empty q/estado = all listings) for offset 0,20,40… until empty / "fin-resultados". Each card = a
// <form action="publicacion.php"> with the listing code. Cards badged "No disponible" (sold / rented) are skipped.
// Detail: GET /publicacion.php?codigo=<code> → h1 title, "header/valor" pairs (Precio, Tipo, Estado, Ciudad, Zona,
// Dormitorios…), description, photo strip uploads/properties/*, the page's own Leaflet lat/lng, agent card phone.
// Config: { cc:'bo', base_url, contact_phone, contact_name, default_city: 'La Paz' }
import { siteRow, fetchText, pool, stripHtml, parseMoney, canonType } from './kit.js';

const cache = new Map();
const base = (c) => String(c.base_url || 'https://teamhouse.casa').replace(/\/$/, '');
const txt = (h) => (stripHtml(h || '') || '').replace(/\s+/g, ' ').trim();

async function index(config) {
  const k = base(config);
  const c = cache.get(k);
  if (c && Date.now() - c.t < 180000) return c.list;
  const cards = new Map();
  for (let off = 0; off < 20000; off += 20) {
    let t;
    try { t = (await fetchText(`${k}/propiedades.php?ajax=1&c=${off}&pageSize=20&q=&estado=`, { timeoutMs: 60000 })).trim(); } catch { break; }
    let added = 0;
    for (const b of t.split(/<form action="publicacion\.php"/).slice(1)) {
      const code = (b.match(/name="codigo" value="([^"]+)"/) || [])[1];
      if (!code || cards.has(code)) continue;
      cards.set(code, {
        code,
        title: txt((b.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1]),
        estado: txt((b.match(/class="estado[^"]*">([\s\S]*?)<\/div>/) || [])[1]),
        location: txt((b.match(/fa-location-dot"><\/i>([\s\S]*?)<\/p>/) || [])[1]),
        priceText: txt((b.match(/class="precio">([\s\S]*?)<\/span>/) || [])[1]),
        agent: txt((b.match(/class="publisher__name">([\s\S]*?)<\/span>/) || [])[1]),
      });
      added++;
    }
    if (!added || t.includes('fin-resultados')) break;
  }
  const list = [...cards.values()].filter((x) => !/no disponible/i.test(x.estado));
  cache.set(k, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const win = list.slice(skip, skip + top);
  const items = await pool(win, 3, async (c) => {
    const url = `${base(config)}/publicacion.php?codigo=${encodeURIComponent(c.code)}`;
    const h = await fetchText(url, { timeoutMs: 60000 });
    const agentBox = (h.match(/premium-agent-card[\s\S]*?<\/section>/) || [''])[0];
    return {
      ...c,
      url,
      dTitle: txt((h.match(/<h1 class="prop-header__title">([\s\S]*?)<\/h1>/) || [])[1]),
      description: stripHtml((h.match(/<div class="texto-descripcion">([\s\S]*?)<\/div>/) || [])[1] || ''),
      fields: [...h.matchAll(/<span class="header">([\s\S]*?)<\/span>\s*<span class="valor">([\s\S]*?)<\/span>/g)].map((m) => [txt(m[1]), txt(m[2])]),
      photos: [...new Set([...h.matchAll(/<img src="(uploads\/properties\/[^"]+)"[^>]*data-index=/g)].map((m) => `${base(config)}/${m[1]}`))],
      ogImage: (h.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/) || [])[1] || null,
      lat: (h.match(/const lat = (-?\d+\.\d+);/) || [])[1] || null,
      lng: (h.match(/const lng = (-?\d+\.\d+);/) || [])[1] || null,
      agentName: txt((agentBox.match(/class="agent-name">([\s\S]*?)<\/h4>/) || [])[1]),
      agentPhone: txt((agentBox.match(/fa-phone"><\/i>\s*<span>([^<]*)<\/span>/) || [])[1]),
      wa: (h.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)\+?(\d{8,15})/i) || [])[1] || null,
    };
  });
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const pick = (re) => { const e = (it.fields || []).find(([k]) => re.test(k)); return e ? e[1] : null; };
  const n1 = (s) => { const m = String(s || '').match(/\d+(?:[.,]\d+)?/); return m ? Number(m[0].replace(',', '.')) : null; };
  const estados = (it.fields || []).filter(([k]) => /^estado$/i.test(k)).map(([, v]) => v).join(' ');
  const opText = `${estados} ${it.estado || ''}`;
  const p = parseMoney(String(pick(/^precio/i) || it.priceText || '').replace(/\$\s*us/gi, 'USD '), 'BOB');
  const title = it.dTitle || it.title || null;
  return siteRow({
    id: it.code,
    url: it.url,
    title,
    description: it.description || null,
    price: p.price, currency: p.currency,
    listingType: /alquiler|anticr/i.test(opText) && !/venta/i.test(opText) ? 'rent' : (/venta/i.test(opText) ? 'sale' : (/alquiler|anticr/i.test(title || '') ? 'rent' : 'sale')),
    propertyType: canonType(pick(/^tipo$/i)) || title,
    bedrooms: n1(pick(/^dormitorios/i)),
    bathrooms: n1(pick(/^ba[ñn]os$/i)),
    parking: n1(pick(/^parqueo|garaje/i)),
    coveredArea: n1(pick(/construid|superficie|^sup/i)),
    landArea: n1(pick(/terreno|lote/i)),
    city: pick(/^ciudad/i) || config.default_city || null,
    neighborhood: pick(/^zona/i) || null,
    address: pick(/^calle|direcci/i) || null,
    lat: it.lat, lng: it.lng,
    phone: it.agentPhone || it.wa || null,
    contactName: it.agentName || it.agent || null,
    images: it.photos?.length ? it.photos : (it.ogImage ? [it.ogImage] : []),
    extra: { estado: opText.trim() || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
