// uy batch (2026-12-01): Keller Williams Uruguay (kwuruguay.com) — ASP.NET WebForms site fed by Tokko
// (refs TKV/TKA/TKT + Tokko id). The default /resultados.aspx shows only a 48-listing featured mix; the full inventory
// is reached through the site's own search form: POST back to /resultados.aspx (__VIEWSTATE) per contract
// (v venta | a alquiler | t alquiler temporal) × department. Refs ordered alphabetically (stable).
// Detail: GET /detalle.aspx?id=<ref> → h1, operation, price, "ref | zona | tipo" line, Tokko photos, area/rooms/baths,
// description, agent WhatsApp, Leaflet setView pin (only inside Uruguay).
// Config: { cc:'uy', base_url, contact_phone, contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml, UA } from './kit.js';
import { num, int, uyCurrency, placeholderPrice, zoneDept, opOf, sleep, inUy, knownType } from './uy_html.js';

const cache = new Map();
const strip = (s) => (stripHtml(String(s || '')) || '').replace(/\s+/g, ' ').trim();

async function req(url, { method = 'GET', body, cookie } = {}) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { method, body, redirect: 'follow', signal: AbortSignal.timeout(45000), headers: { 'User-Agent': UA, 'Accept-Language': 'es,en;q=0.8', ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(cookie ? { Cookie: cookie } : {}) } });
      const text = await r.text();
      if (r.status >= 500 || r.status === 429) throw new Error(`HTTP ${r.status}`);
      return { status: r.status, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
    } catch { await sleep(2000 * (a + 1)); }
  }
  return { status: 0, text: '' };
}

async function index(config) {
  const b = String(config.base_url).replace(/\/+$/, '');
  const c = cache.get(b);
  if (c && Date.now() - c.t < 60 * 60 * 1000) return c.list;
  const r0 = await req(`${b}/resultados.aspx`);
  if (!r0.text) throw new Error('kwuruguay: resultados.aspx unreachable');
  const h0 = r0.text;
  const hidden = Object.fromEntries([...h0.matchAll(/<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"/g)].map((m) => [m[1], decodeEntities(m[2])]));
  const selects = Object.fromEntries([...h0.matchAll(/<select name="([^"]+)"[\s\S]*?<\/select>/g)].map((m) => [m[1], [...m[0].matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)/g)].map((x) => [x[1], decodeEntities(x[2])])]));
  const nm = (k) => Object.keys(selects).find((n) => n.endsWith(k));
  const deptos = selects[nm('drpDeptos')] || [];
  const refs = new Map();
  for (const m of h0.matchAll(/detalle\.aspx\?id=(TK[A-Z]\d+)/g)) refs.set(m[1], '');
  for (const cv of ['v', 'a', 't']) {
    for (const [dv] of deptos) {
      const body = new URLSearchParams(hidden);
      body.set('__EVENTTARGET', ''); body.set('__EVENTARGUMENT', '');
      body.set(nm('drpContrato'), cv); body.set(nm('drpTipo'), '0'); body.set(nm('drpDeptos'), dv); body.set(nm('drpZonas'), '0');
      body.set(nm('drpHabitaciones'), '75'); body.set(nm('drpBanos'), '0'); body.set(nm('drpMoneda'), '0');
      body.set('ctl00$ContentPlaceHolder1$txtDesde', ''); body.set('ctl00$ContentPlaceHolder1$txtHasta', '');
      body.set('ctl00$ContentPlaceHolder1$btnBuscar', 'BUSCAR');
      const r = await req(`${b}/resultados.aspx`, { method: 'POST', body, cookie: r0.cookie });
      for (const m of r.text.matchAll(/detalle\.aspx\?id=(TK[A-Z]\d+)/g)) if (!refs.has(m[1])) refs.set(m[1], cv);
      await sleep(700);
    }
  }
  const list = [...refs.keys()].sort().map((id) => ({ id, url: `${b}/detalle.aspx?id=${id}`, contract: refs.get(id) }));
  cache.set(b, { t: Date.now(), list });
  return list;
}

function parse(h, ref, config) {
  const h1 = strip((h.match(/<div class="heading-properties-3">\s*<h1>([\s\S]*?)<\/h1>/) || [])[1]);
  if (!h1) return null;
  const opTxt = strip((h.match(/<span class='rent'>([\s\S]*?)<\/span>/) || [])[1]);
  const priceTxt = strip((h.match(/<span class='property-price'>([\s\S]*?)<\/span>/) || [])[1]);
  const locLine = strip((h.match(/<span class="location"><i class="fa fa-hashtag"><\/i>([\s\S]*?)<\/span>/) || [])[1]).split('|').map((s) => s.trim());
  const photos = [...new Set([...h.matchAll(/<img src='(https:\/\/static\.tokkobroker\.com\/[^']+)' class='img-fluid'/g)].map((m) => m[1]))];
  const feats = {};
  for (const m of h.matchAll(/<i class="flaticon-(area|hotel|bathroom)"><\/i>&nbsp;<strong>([^<]*)<\/strong>/g)) feats[m[1]] = m[2].trim();
  const desc = stripHtml((h.match(/<p class="custom-p-property_details">([\s\S]*?)<\/p>/) || [])[1] || '');
  const ll = h.match(/setView\(\[(-?\d+\.\d+),\s*(-?\d+\.\d+)\]/);
  const wa = (h.match(/https:\/\/wa\.me\/(\d+)/) || [])[1] || null;
  const agent = strip((h.match(/href='agente\.aspx\?id=\d+'[^>]*>([^<]*)</) || [])[1]);
  const pm = priceTxt.match(/(USD|U\$S|UYU|\$U|\$)\s*([\d.,]+)/);
  let price = pm ? num(pm[2]) : null;
  if (placeholderPrice(price)) price = null;
  const [, zone = '', ptype = ''] = locLine;
  const place = zoneDept(zone, config.default_city);
  const listingType = opOf(opTxt) || (ref.contract === 'v' ? 'sale' : ref.contract ? 'rent' : 'sale');
  return {
    id: ref.id,
    url: ref.url,
    title: h1,
    description: desc,
    price,
    currency: price ? (uyCurrency(pm[1]) || 'USD') : null,
    listingType,
    propertyType: ptype || knownType(h1) || h1,
    bedrooms: int(feats.hotel) || (/monoambiente/i.test(h1) ? 0 : null),
    bathrooms: int(feats.bathroom),
    coveredArea: num(feats.area),
    city: place.city,
    neighborhood: place.neighborhood,
    province: place.province,
    lat: ll && inUy(ll[1], ll[2]) ? ll[1] : null,
    lng: ll && inUy(ll[1], ll[2]) ? ll[2] : null,
    phone: wa,
    contactName: config.contact_name,
    images: photos,
    extra: { agent: agent || null, operation: opTxt || null, temporary: /temporal/i.test(opTxt) || ref.contract === 't' },
  };
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (ref) => parse(await fetchText(ref.url), ref, config));
  return { total: list.length, items: items.filter(Boolean) };
}

export default { fetchPage, mapListing: (item, ctx) => siteRow(item, ctx) };
