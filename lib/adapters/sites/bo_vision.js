// VISION Bienes Raíces (vision.com.bo, Cochabamba), CakePHP site, bo batch 2026-12-01.
// Index: GET /inmuebles/page:N/sort:Property.id/direction:desc (the site's own all-properties list, 20 per page,
// newest id first, all operations). Each card: id + slug link, title, "<Tipo> En <Operación>", Precio, Código.
// Only the index pages that cover the requested window are read (page 1 also gives the last page → total).
// Detail: GET /inmueble/<id>/<slug> → title, Precio, Código, description, "Características" label/value pairs,
// gallery big_* photos. Many cards show "0 $us." and state the price in the description ("Precio: Bs 2.800")
// and the agent's WhatsApp there too ("🟢 71733363"), so both are read from the description when missing.
// Titles use Unicode "math bold" letters (𝑫𝑬𝑷𝑨…) → NFKC-normalized to plain text.
// Config: { cc:'bo', base_url, contact_phone, contact_name, default_city: 'Cochabamba' }
import { siteRow, fetchText, pool, stripHtml, decodeEntities, num, parseMoney, normalizePhone, canonType } from './kit.js';

const PER = 20;
const nfkc = (s) => (s == null ? s : ent2(String(s)).normalize('NFKC'));
const base = (c) => String(c.base_url || 'https://vision.com.bo').replace(/\/$/, '');
const pageUrl = (c, p) => (p === 1 ? `${base(c)}/inmuebles/sort:Property.id/direction:desc` : `${base(c)}/inmuebles/sort:Property.id/direction:desc/page:${p}`);
const ENT2 = { iexcl: '¡', iquest: '¿', bull: '•', middot: '·', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', times: '×', frac12: '½', sup3: '³', check: '✓' };
const ent2 = (s) => (s == null ? s : String(s).replace(/&([a-z]+\d?);/gi, (m, n) => ENT2[n] ?? m));
const txt = (h) => (stripHtml(h) || '').replace(/\s+/g, ' ').trim();

function cards(html) {
  const out = [];
  for (const b of String(html).split(/<div class="property-wrap">/).slice(1)) {
    const m = b.match(/href="\/inmueble\/(\d+)\/([^"]*)"/);
    if (!m) continue;
    const h2 = b.match(/<h2>([\s\S]*?)<h2>|<h2>([\s\S]*?)<\/h2>/) || [];
    out.push({
      id: m[1],
      path: `/inmueble/${m[1]}/${m[2]}`,
      title: nfkc(txt(h2[1] || h2[2] || '')),
      typeOp: txt((b.match(/<h3>\s*<a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || ''),
      priceText: txt((b.match(/Precio:\s*<\/span>([\s\S]*?)<\/h4>/) || [])[1] || ''),
      code: txt((b.match(/Codigo:\s*<\/span>([\s\S]*?)<\/h4>/) || [])[1] || ''),
      thumb: (b.match(/<img src="([^"]+)"/) || [])[1] || null,
    });
  }
  return out;
}

// The pager only shows a few pages around the current one, and a page past the end answers 404:
// the last page is found by doubling + binary search (≈ 8 light requests, cached 10 min).
const lastCache = new Map();
async function pageCards(config, p) {
  try { return cards(await fetchText(pageUrl(config, p), { timeoutMs: 60000 })); } catch (e) { if (e.status === 404) return []; throw e; }
}
async function lastPage(config) {
  const k = base(config);
  const c = lastCache.get(k);
  if (c && Date.now() - c.t < 600000) return c.v;
  let lo = 1; let hi = 2;
  const memo = new Map();
  const has = async (p) => { if (!memo.has(p)) memo.set(p, (await pageCards(config, p)).length); return memo.get(p) > 0; };
  while (hi < 2000 && await has(hi)) { lo = hi; hi *= 2; }
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (await has(mid)) lo = mid; else hi = mid; }
  const v = { last: lo, lastCount: memo.get(lo) || PER };
  lastCache.set(k, { t: Date.now(), v });
  return v;
}

async function fetchPage(config, filters, skip, top) {
  const { last, lastCount } = await lastPage(config);
  const total = (last - 1) * PER + lastCount;
  const pFrom = Math.floor(skip / PER) + 1;
  const pTo = Math.min(last, Math.floor((skip + top - 1) / PER) + 1);
  let all = [];
  for (let p = pFrom; p <= pTo; p++) {
    const cs = await pageCards(config, p);
    all.push(...cs.map((c, i) => ({ ...c, pos: (p - 1) * PER + i })));
  }
  all = all.filter((c) => c.pos >= skip && c.pos < skip + top);
  const items = await pool(all, 3, async (c) => {
    const h = await fetchText(base(config) + c.path, { timeoutMs: 60000 });
    const a = h.indexOf("id='property-details'");
    const z = h.indexOf('<section id="share"');
    const sec = h.slice(a > 0 ? a : 0, z > a ? z : undefined);
    const descHtml = (sec.match(/<div class="property-description">([\s\S]*?)<div id='property_detail'/) || sec.match(/<div class="property-description">([\s\S]*)$/) || [])[1] || '';
    return {
      ...c,
      url: base(config) + c.path,
      dTitle: nfkc(txt((sec.match(/<h2 class="page-subtitle">([\s\S]*?)<\/h2>/) || [])[1] || '')),
      dPrice: txt((sec.match(/Precio\s*:\s*<\/span>\s*<span class="detail-price">([\s\S]*?)<\/span>/) || [])[1] || ''),
      dCode: txt((sec.match(/C[óo]digo\s*<\/span>\s*<span class="detail-price">([\s\S]*?)<\/span>/) || [])[1] || ''),
      description: nfkc(stripHtml(descHtml.replace(/<img[^>]*alt="([^"]*)"[^>]*>/g, ' $1 '))),
      fields: [...sec.matchAll(/<span class="label">([^<]*)<\/span>\s*<span class="value">([\s\S]*?)<\/span>/g)].map((m) => [decodeEntities(m[1]).trim(), txt(m[2])]),
      photos: [...new Set([...h.matchAll(/href="(\/img\/properties\/\d+\/big_[^"]+)"/g)].map((m) => base(config) + m[1]))],
      wa: (h.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)\+?(\d{8,15})/i) || [])[1] || null,
    };
  });
  return { total, items: items.filter(Boolean) };
}

// "280$us." / "85.000 $us." / "Bs 2.800" → { price, currency } ($us = US$, Bs = bolivianos)
function money(t) {
  const s = String(t || '');
  const p = parseMoney(s.replace(/\$\s*u\.?s\.?/gi, ' USD '), 'BOB');
  return p;
}
function price(it) {
  const p = money(it.dPrice || it.priceText);
  if (p.price) return p;
  // "Precio: Bs 2.800" / "💰 Precio: $us 85.000" in the description
  const m = String(it.description || '').match(/precio[^\d$bBuU]{0,20}((?:\$us|us\$|usd|\$|bs\.?)\s*[\d.,]+|[\d.,]+\s*(?:\$us|us\$|usd|bs\.?))/i);
  return m ? money(m[1]) : { price: null, currency: null };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const pick = (re) => { const e = (it.fields || []).find(([k]) => re.test(k)); return e ? e[1] : null; };
  const n1 = (s) => { const m = String(s || '').match(/\d+(?:[.,]\d+)?/); return m ? Number(m[0].replace(',', '.')) : null; };
  const to = String(it.typeOp || '').match(/^(.*?)\s+en\s+(venta|alquiler|anticr[eé]tico|preventa)/i);
  const op = to ? to[2].toLowerCase() : '';
  const p = price(it);
  const title = String(it.dTitle || it.title || '').replace(/[⁠-⁯​-‏]/g, '').trim() || null;
  const supM = String(it.description || '').match(/superficie[^\d\n]{0,25}([\d.,]+)\s*(?:m²|m2|mts)/i);
  // the agent's number written in the description ("🟢 71733363", "Cel. 7xxxxxxx")
  const mob = (String(it.description || '').match(/(?:^|[^\d])((?:\+?591\s?)?[67]\d{7})(?!\d)/) || [])[1];
  const phone = normalizePhone(it.wa, '591') || normalizePhone(mob, '591') || null;
  const zone = pick(/^zona|barrio/i);
  return siteRow({
    id: it.id,
    url: it.url,
    title,
    description: it.description || null,
    price: p.price, currency: p.currency,
    listingType: /alquiler|anticr/.test(op) ? 'rent' : 'sale',
    propertyType: canonType(to ? to[1] : '') || title,
    bedrooms: n1(pick(/^dormitorios$/i)),
    bathrooms: n1(pick(/^ba[ñn]os/i)),
    parking: n1(pick(/^garaje|parqueo/i)),
    coveredArea: n1(pick(/const/i) || pick(/^[aá]rea total|superficie/i)),
    landArea: n1(pick(/terreno|lote/i)) || (supM ? num(supM[1]) : null),
    city: config.default_city || 'Cochabamba',
    neighborhood: zone || null,
    phone,
    images: it.photos?.length ? it.photos : (it.thumb ? [base(config) + it.thumb] : []),
    extra: { code: it.dCode || it.code || null, type_op: it.typeOp || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
