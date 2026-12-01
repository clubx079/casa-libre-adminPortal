// Bolivia developer / small-agency sites (bo batch, 2026-12-01): sites whose offer is a handful of project pages,
// unit-type cards or one-page catalogues, each with its own page layout. One shared adapter, configured per site:
//   config.site = which parser (see SITES below) + that parser's own settings.
// Port of the Dec 1 fetchers (L:/wasi-scrape/bo/custom/*.mjs). Plain HTTP to each site's own public pages only.
// Index = the site's own list (menu / project list / sitemap), in page order (stable); details are fetched only for
// the requested window. Pins only when the page itself states coordinates (never geocoded).
// Most of these sites publish no prices ("Consultar"): those listings land as no_price.
// Common config: { cc:'bo', site, base_url, contact_phone (agency WhatsApp), contact_name, default_city }
import { siteRow, fetchText, pool, decodeEntities, stripHtml, normalizePhone, canonType, countryOf, UA } from './kit.js';
import { metaTag, abs, uniq, sitemapLocs, num, jsonLd } from './bo_generic.js';

const BAD_IMG = /logo|favicon|icon|avatar|whatsapp|wpml|flag|sprite|placeholder|loader|\.svg(\?|$)|data:image|gravatar|facebook|instagram|tiktok|youtube|linkedin|emoji|fbcdn/i;
const flat = (h) => (stripHtml(String(h || '').replace(/<\/(p|h\d|div|li|span|a|button)>/gi, ' $&')) || '').replace(/\s+/g, ' ').trim();
const titleOf = (h) => decodeEntities((String(h).match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim();
const h1Of = (h) => flat((String(h).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
const get = (url, o = {}) => fetchText(url, { timeoutMs: 60000, ...o });
const waOf = (h) => (String(h || '').match(/(?:wa\.me\/|api\.whatsapp\.com\/send\/?\?phone=)\+?(\d{8,15})/i) || [])[1] || null;

// photos of a page: og:image + <img> (largest srcset) + linked full-size files, outside header/footer/nav
function images(html, base, { keep } = {}) {
  const out = [];
  const add = (u) => { const a = abs(u, base); if (a && /^https?:/.test(a) && !BAD_IMG.test(a) && /\.(jpe?g|png|webp)(\?|$)/i.test(a) && (!keep || keep.test(a)) && !out.includes(a)) out.push(a); };
  for (const m of String(html).matchAll(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/gi)) add(m[1]);
  const body = String(html).replace(/<header[\s\S]*?<\/header>|<footer[\s\S]*?<\/footer>|<nav[\s\S]*?<\/nav>/gi, ' ');
  for (const m of body.matchAll(/<img[^>]+>/gi)) {
    const tag = m[0];
    const ss = (tag.match(/(?:data-)?srcset=["']([^"']+)/i) || [])[1];
    if (ss) { const best = ss.split(',').map((s) => s.trim().split(/\s+/)).map(([u, w]) => [u, parseInt(w, 10) || 0]).sort((a, b) => b[1] - a[1])[0]; if (best) { add(best[0]); continue; } }
    const src = (tag.match(/data-(?:lazy-)?src=["']([^"']+)/i) || tag.match(/\ssrc=["']([^"']+)/i) || [])[1];
    if (src) add(src);
  }
  for (const m of body.matchAll(/<a[^>]+href=["']([^"']+\.(?:jpe?g|png|webp))["']/gi)) add(m[1]);
  for (const m of body.matchAll(/background-image:\s*url\((['"]?)([^'")]+)\1\)/gi)) add(m[2]);
  return out;
}
const firstPrice = (t) => {
  const m = String(t || '').match(/(\$us\.?|us\$|usd|bs\.?)\s?(\d{1,3}(?:[.,]\d{3})+|\d{4,})/i);
  return m ? { price: num(m[2]), currency: /bs/i.test(m[1]) ? 'BOB' : 'USD' } : { price: null, currency: null };
};

// ───────────────────────── per-site parsers: index(config) → entries; detail(entry, config) → f ─────────────────────────
const SITES = {
  // Generic developer site: project links on the site's own list page(s) → one listing per project page.
  // config: index_urls[], link_re, cut_at?, title_strip?, property_type, operation?, parse_price?
  projects: {
    async index(c) {
      const re = new RegExp(c.link_re, 'i'); const out = [];
      for (const iu of c.index_urls || []) {
        let h = await get(iu);
        if (c.cut_at) { const k = h.indexOf(c.cut_at); if (k > 0) h = h.slice(0, k); }
        for (const m of h.matchAll(/href=["']([^"'#]+)["']/gi)) { const u = abs(m[1], iu); if (u && re.test(u) && !out.some((x) => x.url === u)) out.push({ url: u }); }
      }
      return out.map((x) => ({ ...x, id: new URL(x.url).pathname.replace(/\/+$/, '').split('/').pop() || x.url }));
    },
    async detail(e, c) {
      const h = await get(e.url);
      let title = metaTag(h, 'og:title') || titleOf(h) || h1Of(h);
      if (c.title_strip) title = title.replace(new RegExp(c.title_strip, 'i'), '').trim();
      const t = flat(h);
      const p = c.parse_price ? firstPrice(t) : { price: null, currency: null };
      return { id: e.id, url: e.url, title: title || h1Of(h), description: metaTag(h, 'og:description') || metaTag(h, 'description') || t.slice(0, 1500),
        price: p.price, currency: p.currency, listingType: c.operation === 'rent' ? 'rent' : 'sale', propertyType: c.property_type || 'departamento',
        images: images(h, e.url, { keep: c.img_keep ? new RegExp(c.img_keep, 'i') : null }), phone: waOf(h) };
    },
  },

  // constructoracasanueva.com — static one-page site linking one page per development / lot (*.html)
  casanueva: {
    async index(c) {
      const home = await get(`${c.base_url}/`);
      return uniq([...home.matchAll(/href="([a-z0-9-]+\.html)"/gi)].map((m) => m[1]).filter((x) => !/^(blog|index)\.html$/i.test(x))).map((l) => ({ id: l.replace(/\.html$/, ''), url: `${c.base_url}/${l}`, wa: waOf(home) }));
    },
    async detail(e) {
      const h = await get(e.url); const t = flat(h);
      const title = titleOf(h).replace(/\s*\|\s*Constructora Casa Nueva\s*$/i, '').trim();
      const isLot = /terreno|lote/i.test(e.url + title);
      const from = (t.match(/Desde \$([\d,]+)/) || [])[1];
      const lot = (t.match(/Precio de venta \$([\d,]+)/i) || t.match(/\$([\d,]+) Precio/) || [])[1];
      const coord = t.match(/Coordenadas:\s*(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
      const pr = isLot ? lot : from;
      return { id: e.id, url: e.url, title, description: t.slice(0, 3000), price: pr ? Number(pr.replace(/,/g, '')) : null, currency: pr ? 'USD' : null,
        listingType: 'sale', propertyType: isLot ? 'terreno' : 'departamento',
        landArea: isLot ? num((t.match(/Superficie total\s*([\d.,]+)\s*m²/i) || t.match(/([\d.,]+)\s*m²\s*Superficie/) || [])[1]) : null,
        city: /Cochabamba|Colcapirhua/i.test(t.slice(0, 600)) ? 'Cochabamba' : 'La Paz',
        address: (t.match(/📍\s*([^·]+?)\s*(?:·|Coordenadas)/) || [])[1] || null,
        lat: coord ? coord[1] : null, lng: coord ? coord[2] : null,
        images: uniq([...h.matchAll(/(?:src|data-src|href)="([^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => abs(m[1], e.url))).filter((u) => !BAD_IMG.test(u)), phone: e.wa };
    },
  },

  // diputnam.com — Astro; sitemap → /eredita/<project>/ (Spanish) pages; no prices
  putnam: {
    async index(c) {
      const sm = sitemapLocs(await get(`${c.base_url}/sitemap.xml`));
      return sm.filter((u) => /\/eredita\/[^/]+\/$/.test(u) && !/\/en\//.test(u)).map((u) => ({ id: u.split('/').filter(Boolean).pop(), url: u }));
    },
    async detail(e, c) {
      const h = await get(e.url); const t = flat(h);
      const org = jsonLd(h).find((n) => n['@type'] === 'Organization') || {};
      const typ = [...t.matchAll(/\d{2} \/ \d{2} (Monoambiente|\d Dormitorios?) (.+?) Solicitar información/g)].map((m) => `${m[1]}: ${m[2]}`);
      return { id: e.id, url: e.url, title: titleOf(h).replace(/\s*\|\s*Putnam\s*$/, '').trim(), description: [metaTag(h, 'description'), typ.length ? `Tipologías: ${typ.join(' · ')}` : null].filter(Boolean).join('\n') || t.slice(0, 2000),
        listingType: 'sale', propertyType: 'departamento', city: 'La Paz', address: (t.match(/Ubicación (.+?) Tipologías/) || [])[1] || null,
        images: uniq([...h.matchAll(/["\s,](\/cdn\/images\/[^"\s,?]+\.(?:jpe?g|png|webp))/gi)].map((m) => abs(m[1], c.base_url))), phone: org.contactPoint?.telephone || waOf(h) };
    },
  },

  // iersa.com.bo — WordPress + WPCasa; archive /propiedades/ + listing sitemap; detail pages answer HTTP 500 after
  // rendering the listing block (WordPress critical error), so the served body is read as it is (one try).
  wpcasa: {
    async index(c) {
      const idx = await get(`${c.base_url}/propiedades/`);
      const out = new Map();
      for (const m of idx.matchAll(/<div id="listing-(\d+)" class="([^"]*)"[\s\S]*?<!-- #listing-\1 -->/g)) {
        const url = (m[0].match(/href="(https:\/\/[^"]+\/listing\/[^"]+)"/) || [])[1];
        if (url && !out.has(url)) out.set(url, { id: m[1], url, card: m[0], classes: m[2] });
      }
      try { for (const u of sitemapLocs(await get(`${c.base_url}/wp-sitemap-posts-listing-1.xml`))) if (!out.has(u)) out.set(u, { id: u.split('/').filter(Boolean).pop(), url: u, card: '', classes: '' }); } catch { /* archive only */ }
      return [...out.values()];
    },
    async detail(e, c) {
      let page = '';
      try { const res = await fetch(e.url, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': UA } }); page = await res.text(); } catch { /* card only */ }
      const s = page.indexOf('<div class="wpsight-listing wpsight-listing-');
      const z = page.indexOf('wp-die-message');
      const blk = s > 0 ? page.slice(s, z > s ? z : undefined) : '';
      const parse = (h) => ({
        title: flat((h.match(/<h1 class="entry-title">([\s\S]*?)<\/h1>/) || h.match(/<h2 class="entry-title"><a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || ''),
        price: (h.match(/itemprop="price" content="([^"]*)"/) || [])[1] || '',
        currency: (h.match(/itemprop="priceCurrency" content="([^"]*)"/) || [])[1] || '',
        lid: flat((h.match(/<div class="wpsight-listing-id">([\s\S]*?)<\/div>/) || [])[1] || ''),
        status: flat((h.match(/<div class="wpsight-listing-status">([\s\S]*?)<\/div>/) || [])[1] || ''),
        det: Object.fromEntries([...h.matchAll(/listing-details-label">([^<]*)<\/span>\s*<span class="listing-details-value">([^<]*)/g)].map((m) => [decodeEntities(m[1]).replace(/:$/, '').trim(), decodeEntities(m[2]).trim()])),
        desc: stripHtml((h.match(/<div class="wpsight-listing-description" itemprop="description">([\s\S]*?)(?:<\/div>\s*<\/div><!-- \.wpsight-listing-section|<a class="button)/) || [])[1] || ''),
        imgs: uniq([...h.matchAll(/(?:src|content|href)="(https:\/\/[^"]+\/wp-content\/uploads\/[^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => m[1])).filter((u) => !/-\d+x\d+\.(?:jpe?g|png|webp)$/i.test(u)),
      });
      const d = parse(blk); const k = parse(e.card || '');
      const pick = (f) => (d[f] && (typeof d[f] !== 'object' || Object.keys(d[f]).length) ? d[f] : k[f]);
      const classes = (page.match(/<div class="(post-\d+ listing type-listing[^"]*)"/) || [])[1] || e.classes || '';
      const loc = ((classes.match(/location-([a-z0-9-]+)/) || [])[1] || '').replace(/-/g, ' ');
      const det = pick('det') || {};
      const status = pick('status') || '';
      // sold / rented (status badge, title, or the photo stamped "VENDIDO"): not an offer
      if (/vendid|alquilad|reservad/i.test(`${status} ${pick('title')} ${[...(d.imgs || []), ...(k.imgs || [])].join(' ')}`)) return null;
      const cls = ((classes.match(/listing-type-([a-z0-9-]+)/) || [])[1] || '').replace(/-/g, ' ');
      return { id: pick('lid') || e.id, url: e.url, title: pick('title'), description: (d.desc && d.desc.length > (k.desc || '').length ? d.desc : k.desc) || null,
        price: num(pick('price')), currency: /bob|bs/i.test(pick('currency')) ? 'BOB' : (pick('price') ? 'USD' : null),
        listingType: /alquiler|anticr/i.test(status) ? 'rent' : 'sale',
        // "Terreno con proyecto …" is filed under listing-type "proyecto": the title's own word wins then
        propertyType: (/^proyecto$/i.test(cls) || !cls) && /terreno|lote/i.test(pick('title')) ? 'terreno' : (cls || pick('title')),
        bedrooms: num(det.Dormitorios), bathrooms: num(det['Baños']), parking: num(det.Parqueos || det.Garajes),
        coveredArea: /m²|m2/.test(det.Superficie || '') ? num(det.Superficie) : null,
        city: loc ? loc.replace(/(^|\s)\S/g, (m) => m.toUpperCase()) : null, images: uniq([...(d.imgs || []), ...(k.imgs || [])]) };
    },
  },

  // medesa-inmobiliaria.com (Mediterráneo Constructora's real-estate arm) — Odoo pages, one s_media_list_item per offer
  medesa: {
    async index(c) {
      const out = [];
      for (const [path, op] of c.pages || []) {
        const url = `${c.base_url}${path}`;
        const h = await get(url);
        const a = h.indexOf('<main'); const z = h.indexOf('</main>');
        const main = h.slice(a > 0 ? a : 0, z > a ? z : undefined);
        const blocks = main.split(/<div class="col-lg-12 s_media_list_item/).slice(1).map((b) => b.slice(b.indexOf('>') + 1));
        blocks.forEach((b, i) => out.push({ id: `${path.replace(/^\//, '')}-${i + 1}`, url: `${url}#item-${i + 1}`, op, html: b }));
        if (!blocks.length && op === 'preventa') {
          const lines = (stripHtml(main.replace(/<\/(p|h\d|div|li)>/gi, '\n')) || '').split('\n').map((s) => s.trim()).filter(Boolean);
          const t = lines.find((l) => /^Edificio\s/i.test(l));
          if (t) out.push({ id: `${path.replace(/^\//, '')}-project`, url: `${url}#project-1`, op, html: main, title: t, lines });
        }
      }
      return out;
    },
    async detail(e, c) {
      const b = e.html;
      const lines = e.lines || (stripHtml(b.replace(/<\/(p|h\d|div|li)>/gi, '\n')) || '').split('\n').map((s) => s.trim()).filter((l) => l && l !== 'Ubicación');
      const title = e.title || flat((b.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || '');
      const desc = lines.filter((l) => l !== title).join(' · ');
      return { id: e.id, url: e.url, title, description: desc.slice(0, 3000), listingType: e.op === 'alquiler' ? 'rent' : 'sale',
        propertyType: /oficina/i.test(title) ? 'oficina' : 'departamento',
        bedrooms: num((desc.match(/(\d+)\s*Dormitorios/i) || [])[1]), bathrooms: num((desc.match(/(\d+)\s*Baños/i) || desc.match(/Baños:\s*(\d+)/i) || [])[1]),
        coveredArea: num((desc.match(/Total:\s*([\d.,]+)\s*m2/i) || desc.match(/Sup:\s*([\d.,]+)\s*m2/i) || [])[1]),
        city: 'Santa Cruz de la Sierra', neighborhood: /Equipetrol/i.test(desc) ? 'Equipetrol' : null,
        address: lines.find((l) => /santa cruz/i.test(l) && /(calle|av\.|anillo|barrio)/i.test(l)) || null,
        images: uniq([...b.matchAll(/<img[^>]+?src="([^"]+)"/g)].map((m) => abs(m[1], c.base_url))).filter((u) => !BAD_IMG.test(u)) };
    },
  },

  // t-25florence.com (Wix) — one building; apartment models are text on the home page ("Modelo A - 2 dormitorios 90,54 m2")
  t25: {
    async index(c) {
      const home = await get(`${c.base_url}/`);
      let gal = ''; try { gal = await get(`${c.base_url}/galer%C3%ADa`); } catch { /* home photos only */ }
      const wix = (h) => [...String(h).matchAll(/https:\/\/static\.wixstatic\.com\/media\/[^"'\s)\\]+?\.(?:jpe?g|png|webp)/gi)].map((m) => m[0]);
      const seen = new Set(); const imgs = [];
      for (const u of [...wix(home), ...wix(gal)]) { const k = u.replace(/%7E/gi, '~').replace(/\/v1\/.*$/, ''); if (!seen.has(k)) { seen.add(k); imgs.push(u.replace(/\/v1\/.*$/, '')); } }
      const t = flat(home);
      const phones = uniq([...t.matchAll(/\+591\s?(\d{8})/g)].map((m) => `591${m[1]}`));
      const addr = (t.match(/Contacto\s+(Calle [^|]+?)\s*\|/) || [])[1] || null;
      const models = new Map();
      for (const m of t.matchAll(/Modelo\s+([A-Z0-9]+)\s*-\s*(\d+)\s*do?rmitorios\s+([\d.,]+)\s*m2/gi)) if (!models.has(m[1])) models.set(m[1], { beds: +m[2], area: num(m[3]), text: m[0] });
      const desc = metaTag(home, 'og:description') || metaTag(home, 'description') || null;
      const base = { listingType: 'sale', city: 'Santa Cruz de la Sierra', neighborhood: 'Equipetrol', address: addr, description: desc, images: imgs, phone: phones[0] || null };
      const out = [...models].map(([x, m]) => ({ ...base, id: `modelo-${x.toLowerCase()}`, url: `${c.base_url}/#modelo-${x.toLowerCase()}`, title: `T-VEINTICINCO ${m.text}`, propertyType: 'departamento', bedrooms: m.beds, coveredArea: m.area }));
      return out.length ? out : [{ ...base, id: 't-veinticinco', url: `${c.base_url}/`, title: titleOf(home), propertyType: 'departamento' }];
    },
  },

  // zahadid.com (Astro) — sitemap → unit pages /<project>/<unit>/ + project pages without units
  zahadid: {
    async index(c) {
      let locs = [];
      for (const sm of sitemapLocs(await get(`${c.base_url}/sitemap-index.xml`))) locs.push(...sitemapLocs(await get(sm)));
      const paths = uniq(locs.map((u) => new URL(u).pathname)).filter((p) => p !== '/' && !/\/(avances|contacto|nosotros)\/?$/.test(p));
      const depth = (p) => p.split('/').filter(Boolean).length;
      const units = paths.filter((p) => depth(p) === 2);
      const withUnits = new Set(units.map((p) => p.split('/')[1]));
      return [...units, ...paths.filter((p) => depth(p) === 1 && !withUnits.has(p.split('/')[1]))].map((p) => ({ id: p.replace(/^\/|\/$/g, '').replace(/\//g, '-'), url: c.base_url + p, unit: depth(p) === 2, proj: p.split('/')[1] }));
    },
    async detail(e, c) {
      const h = await get(e.url); const t = flat(h);
      const status = (t.match(/(Próximamente|En construcción|Edificio terminado|Preventa abierta|En diseño)/) || [])[1] || null;
      return { id: e.id, url: e.url, title: titleOf(h).replace(/\s*\|\s*ZAHADID\s*$/i, ''), description: [metaTag(h, 'description'), status].filter(Boolean).join(' · ') || null, listingType: 'sale', propertyType: 'departamento',
        bedrooms: num((t.match(/Dormitorios\s+(\d+)/) || [])[1]), bathrooms: num((t.match(/Baños\s+(\d+)/) || [])[1]), coveredArea: num((t.match(/Superficie\s+([\d.,]+)\s*m²/) || [])[1]),
        city: (c.cities || {})[e.proj] || c.default_city || null, neighborhood: (t.match(/Zona\s+([A-Za-zÁÉÍÓÚáéíóúñ ]+?),/) || [])[1] || null,
        images: images(h, e.url) };
    },
  },

  // condominioasai.com — static WP export; menu PROYECTOS (on sale) → project pages ("desde $us N"); ENTREGADOS skipped
  asai: {
    async index(c) {
      const home = await get(`${c.base_url}/`);
      const menu = home.split(/>\s*ENTREGADOS\s*</)[0];
      const pi = menu.lastIndexOf('>PROYECTOS<');
      return uniq([...menu.slice(pi > 0 ? pi : 0).matchAll(/href="([a-z0-9-]+)\/index\.html"/g)].map((m) => m[1])).map((p) => ({ id: p, url: `${c.base_url}/${p}/` }));
    },
    async detail(e, c) {
      const h = await get(e.url);
      const title = decodeEntities(titleOf(h)).replace(/\s*-\s*Condominios Asai\s*$/i, '').trim();
      const t = flat(h);
      const body = (t.split(/\bMenu\b/)[1] || t).split(/Mail: info@/)[0].trim();
      const prices = [...body.matchAll(/desde \$us ([\d.]+)/gi)].map((m) => Number(m[1].replace(/\./g, ''))).filter((x) => x > 0);
      const isLots = /terrenos para que construyas|amplios terrenos/i.test(body) && !/Casas de/i.test(body);
      const abs2 = (u) => abs(u.replace(/^(\.\.\/)+/, '/'), `${c.base_url}/`);
      const slider = [...h.matchAll(/src="(https:\/\/condominioasai\.com\/wp-content\/uploads\/[^"]+\.(?:jpe?g|webp))"/gi)].map((m) => m[1]);
      const gal = [...h.matchAll(/href="((?:\.\.\/|https:\/\/condominioasai\.com\/)wp-content\/uploads\/[^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => abs2(m[1]));
      return { id: (h.match(/wp-json\/wp\/v2\/pages\/(\d+)/) || [])[1] || e.id, url: e.url, title, description: body.slice(0, 6000),
        price: prices.length ? Math.min(...prices) : null, currency: prices.length ? 'USD' : null, listingType: 'sale', propertyType: isLots ? 'terreno' : 'casa',
        city: 'Santa Cruz de la Sierra', neighborhood: (body.match(/^ZONA (NORTE|SUR)/) || [])[0] || null,
        address: (body.match(/Excelente ubicaci[oó]n: (.+?)(?: AGENDA|$)/i) || [])[1] || null, images: uniq([...slider, ...gal]).filter((u) => !BAD_IMG.test(u)) };
    },
  },

  // constructoracossline.com — /ventas/: one .winner-card per unit type of Winner Tower; no prices
  cossline: {
    async index(c) {
      const h = await get(`${c.base_url}/ventas/`);
      const intro = flat((h.match(/<p class="winner-subtitle-text">([\s\S]*?)<\/p>/) || [])[1] || '');
      const imgs = uniq([...h.matchAll(/<img[^>]+src="(https:\/\/constructoracossline\.com\/wp-content\/uploads\/20\d\d\/\d\d\/[^"]+\.(?:webp|jpe?g))"/gi)].map((m) => m[1])).filter((u) => !/logo|icon|vector|shape|pngegg|favicon|transparent/i.test(u));
      return h.split('<div class="winner-card">').slice(1).map((cd) => {
        const card = cd.split('<!-- TARJETA')[0].split('</section>')[0];
        const h2 = flat((card.match(/<h2>([\s\S]*?)<\/h2>/) || [])[1] || '');
        const h3 = flat((card.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || '');
        const feats = [...card.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => flat(m[1]).replace(/^✓\s*/, ''));
        const plan = (card.match(/href="(#plano-[^"]+)"/) || [])[1] || '';
        return { id: `winner-tower-${plan.replace('#plano-', '') || h2.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, url: `${c.base_url}/ventas/${plan}`,
          title: `Winner Tower – ${h2} ${h3}`.trim(), description: [intro.replace(/\.$/, ''), `${h2} – ${h3}`, ...feats].join('. '),
          listingType: 'sale', propertyType: 'departamento', bedrooms: num((h3.match(/(\d+)\s*Dormitorio/i) || [])[1]),
          coveredArea: num((feats.join(' ').match(/([\d.]+)\s*m²/) || [])[1]), city: 'Cochabamba', neighborhood: /Zona Norte/i.test(h) ? 'Zona Norte' : null,
          images: imgs, phone: waOf(card) };
      });
    },
  },

  // urb-cortez.com — /urbanizaciones → /urbanizaciones/detalle/<slug>/<token> (token changes per request: dedup by slug)
  cortez: {
    async index(c) {
      const idx = await get(`${c.base_url}/urbanizaciones`);
      const by = new Map();
      for (const m of idx.matchAll(/href=["'](https:\/\/urb-cortez\.com\/urbanizaciones\/detalle\/([^/"']+)\/[^"'#?]+)["']/g)) if (!by.has(m[2])) by.set(m[2], m[1]);
      return [...by].map(([slug, url]) => ({ id: slug, url }));
    },
    async detail(e, c) {
      const h = await get(e.url); const t = flat(h);
      const ui = t.lastIndexOf('UBICACIÓN ESTRATÉGICA');
      const u = ui >= 0 ? t.slice(ui).match(/^UBICACIÓN ESTRATÉGICA\s+(.+?)\s+Ciudad:\s*(.+?)\s+Zona:\s*(.+?)\s+(?:Abrir en|Adquiere)/i) : null;
      const tb = h.match(/class="h2 mb-0 tituloBorde">([\s\S]*?)<\/span>([\s\S]*?)(?:<!--|<iframe|<\/div>)/);
      const g = h.match(/maps\.google\.com\/?\?q=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
      const city = u ? u[2].trim() : null;
      return { id: e.id, url: e.url, title: tb ? flat(tb[1]) : (u ? u[1].trim() : e.id), description: tb ? flat(tb[2]) : null,
        listingType: 'sale', propertyType: 'terreno', city: city && /santa cruz/i.test(city) ? 'Santa Cruz de la Sierra' : city, neighborhood: u ? u[3].trim() : null,
        lat: g ? g[1] : null, lng: g ? g[2] : null,
        images: uniq([...h.matchAll(/(https:\/\/urb-cortez\.com\/wadm\/imagenes\/proy_urbanizacion\/[^"'&)\s]+\.(?:jpe?g|png|webp))/gi)].map((m) => m[1])), phone: waOf(h) };
    },
  },

  // creditierras.com.bo — /nuestros-proyectos/: one Divi section per urbanization (menu anchors)
  creditierras: {
    async index(c) {
      const home = await get(`${c.base_url}/`);
      const page = `${c.base_url}/nuestros-proyectos/`;
      const anchors = uniq([...home.matchAll(/href=["']https:\/\/creditierras\.com\.bo\/nuestros-proyectos\/#([a-z0-9_-]+)["']/gi)].map((m) => m[1]));
      const h = await get(page);
      const pos = anchors.map((a) => ({ a, i: h.indexOf(`id="${a}"`) })).filter((x) => x.i > 0).sort((x, y) => x.i - y.i);
      const foot = h.search(/<footer|id="main-footer"/i);
      return pos.map(({ a, i }, n) => {
        const s = h.lastIndexOf('<div class="et_pb_column', i);
        const z = n + 1 < pos.length ? h.lastIndexOf('<div class="et_pb_column', pos[n + 1].i) : (foot > 0 ? foot : h.length);
        const sec = h.slice(s > 0 ? s : i, z > i ? z : i + 8000);
        const title = flat((sec.slice(sec.indexOf(`id="${a}"`)).match(/<div class="et_pb_text_inner">([\s\S]*?)<\/div>/) || [])[1] || '');
        const desc = flat((sec.match(/<div class="et_pb_blurb_description">([\s\S]*?)<\/div>/) || [])[1] || '');
        return { id: a, url: `${page}#${a}`, title, description: desc || null, listingType: 'sale', propertyType: 'terreno',
          city: /Valles/i.test(title) ? null : 'Santa Cruz de la Sierra', images: images(sec, page) };
      });
    },
  },

  // fincanorte.com.bo — Google Sites one-page landing: the development itself (pin from its own map iframe ll=)
  fincanorte: {
    async index(c) {
      const h = await get(`${c.base_url}/`);
      const t = flat(h.replace(/<script[\s\S]*?<\/script>/gi, ' '));
      const ll = decodeEntities(h).match(/maps\?[^"]*?\bll=(-?\d+\.\d+),(-?\d+\.\d+)/);
      const a = t.indexOf('Finca Norte Desarrollo Inmobiliario'); const b = t.indexOf('Contacta con Nosotros');
      return [{ id: 'fincanorte', url: `${c.base_url}/`, title: 'Finca Norte — Desarrollo Inmobiliario Premium', description: a >= 0 ? t.slice(a, b > a ? b : a + 2500) : t.slice(0, 2500),
        listingType: 'sale', propertyType: 'terreno', city: 'Santa Cruz de la Sierra', lat: ll ? ll[1] : null, lng: ll ? ll[2] : null,
        images: uniq([...h.matchAll(/<img[^>]+src="(https:\/\/lh\d*(?:-\w+)?\.googleusercontent\.com\/sitesv-images-rt\/[^"]+)"[^>]*>/g)].filter((m) => !/alt="Link"/.test(m[0])).map((m) => decodeEntities(m[1]))) }];
    },
  },

  // grupoio.tyrbook.com catalog (Grupo IO's own "Ver todas las propiedades") + grupoio.com.bo/amanda.html.
  // Tyrbook pages are slow (images inlined as data: URIs): long timeouts, og:image is the photo served as a URL.
  grupoio: {
    async index(c) {
      const T = c.catalog_origin || 'https://grupoio.tyrbook.com';
      const strip = (h) => String(h || '').replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, 'data:');
      const opt = { timeoutMs: 150000, tries: 2 };
      const cat = strip(await get(`${T}/ecart/catalog/1`, opt));
      const cols = uniq([...cat.matchAll(/https:\/\/grupoio\.tyrbook\.com\/ecart\/catalog\/collections\/1\/[a-z0-9-]+\/[a-z0-9-]+/g)].map((m) => m[0]));
      const prods = new Map();
      const collect = (h, col) => { for (const m of h.matchAll(/https:\/\/grupoio\.tyrbook\.com\/ecart\/catalog\/product\/1\/([a-z0-9-]+)/g)) if (!prods.has(m[0])) prods.set(m[0], { id: m[1], url: m[0], col }); };
      collect(cat, null);
      for (const col of cols) {
        const seen = new Set([col]); const q = [col];
        while (q.length) {
          const u = q.shift(); let h = '';
          try { h = strip(await get(u, opt)); } catch { continue; }
          collect(h, col.split('/collections/1/')[1]);
          for (const m of h.matchAll(/href=["']([^"']*\?(?:[^"']*&)?page=\d+[^"']*)["']/g)) { const pu = abs(m[1], u); if (pu && pu.startsWith(col) && !seen.has(pu)) { seen.add(pu); q.push(pu); } }
        }
      }
      const out = [...prods.values()];
      if (c.project_url) out.push({ id: 'proyecto-amanda', url: c.project_url, project: true });
      return out;
    },
    async detail(e, c) {
      const strip = (h) => String(h || '').replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, 'data:');
      const h = strip(await get(e.url, { timeoutMs: 150000, tries: 2 }));
      const t = flat(h);
      if (e.project) {
        const p = firstPrice(t);
        return { id: e.id, url: e.url, title: titleOf(h) || 'Proyecto Amanda', description: t.slice(0, 3000), price: p.price, currency: p.currency, listingType: 'sale', propertyType: 'casa', city: 'Santa Cruz de la Sierra', images: images(h, e.url) };
      }
      const title = (metaTag(h, 'og:title') || '').replace(/\s*-\s*GRUPO IO\s*$/i, '').trim();
      const ti = t.lastIndexOf(title);
      const pm = t.slice(ti >= 0 ? ti : 0).match(/(Bs\.?|\$us|US\$|USD)\s*([\d.]+(?:,\d{2})?)/i);
      const [cat, op] = String(e.col || '').split('/');
      const opw = /alquiler/i.test(title) ? 'alquiler' : /anticr/i.test(title) ? 'anticretico' : /venta/i.test(title) ? 'venta' : (op || '');
      const img = metaTag(h, 'og:image');
      return { id: e.id, url: e.url, title, description: metaTag(h, 'og:description') || null,
        price: pm ? num(pm[2].replace(/,\d{2}$/, '')) : null, currency: pm ? (/bs/i.test(pm[1]) ? 'BOB' : 'USD') : null,
        listingType: /alquiler|anticr/.test(opw) ? 'rent' : 'sale', propertyType: canonType(cat) || title, city: 'Santa Cruz de la Sierra', images: img ? [img] : [] };
    },
  },

  // inversionescespedes.com — one static page; "Proyectos Destacados" <article class="project-card"> blocks
  cespedes: {
    async index(c) {
      const h = await get(`${c.base_url}/`);
      return [...h.matchAll(/<article class="project-card[^"]*"([^>]*)>([\s\S]*?)<\/article>/g)].map((m) => {
        const [attrs, b] = [m[1], m[2]];
        const id = (attrs.match(/aria-labelledby="([^"]+)"/) || [])[1] || null;
        const loc = flat((b.match(/<div class="card-location">([\s\S]*?)<\/div>/) || [])[1] || '');
        const tags = [...b.matchAll(/<span class="card-tag">([\s\S]*?)<\/span>/g)].map((x) => flat(x[1]));
        const city = loc.split('–')[0].trim() || null;
        return { id, url: `${c.base_url}/#${id || ''}`, title: flat((b.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || '') || null,
          description: [flat((b.match(/<p class="card-desc">([\s\S]*?)<\/p>/) || [])[1] || ''), tags.join(' · ')].filter(Boolean).join(' | ') || null,
          listingType: 'sale', propertyType: 'terreno', city: city && /santa cruz/i.test(city) ? 'Santa Cruz de la Sierra' : city,
          neighborhood: loc.split('·')[1]?.trim() || (attrs.match(/data-zone="([^"]+)"/) || [])[1] || null, address: loc || null,
          images: [...b.matchAll(/<img[^>]+src="([^"]+)"/g)].map((x) => abs(x[1], `${c.base_url}/`)).filter((u) => u && !BAD_IMG.test(u)), phone: waOf(b) };
      }).filter((x) => x.id);
    },
  },

  // sky.com.bo (Joomla) — /index.php/ventas → project pages with "UNIDADES DISPONIBLES" (model, m², $us)
  sky: {
    async index(c) {
      const idx = await get(`${c.base_url}/index.php/ventas`);
      return uniq([...idx.matchAll(/href="(\/index\.php\/ventas\/(\d+)-[a-z0-9-]+)"/g)].map((m) => m[1])).map((p) => ({ id: (p.match(/ventas\/(\d+)-/) || [])[1], url: c.base_url + p }));
    },
    async detail(e, c) {
      const h = await get(e.url); const t = flat(h);
      const i = t.indexOf('Inicio / Ventas / ');
      const j = i >= 0 ? t.indexOf(' Phone (', i) : -1;
      const body = i >= 0 ? t.slice(i, j > 0 ? j : i + 4000) : '';
      const title = flat((h.match(/<h2[^>]*itemprop="name"[^>]*>([\s\S]*?)<\/h2>/) || [])[1] || titleOf(h)).replace(/^Sky Properties - /, '').trim();
      const units = [...body.matchAll(/(MODELO\s+[A-Z0-9]+|DEPTO\s+[\d\s-]+?)\s*=?\s*(?:([\d.,]+)\s*m2\s+)?([\d.,]+)\s*\$us/gi)].map((m) => Number(m[3].replace(/[.,]/g, ''))).filter((x) => x > 0);
      return { id: e.id, url: e.url, title, description: body.replace(/^Inicio \/ Ventas \/ /, '') || null, price: units.length ? Math.min(...units) : null, currency: units.length ? 'USD' : null,
        listingType: 'sale', propertyType: 'departamento', city: 'Santa Cruz de la Sierra',
        images: uniq([...h.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((s) => /\/images\/ventas-sky\//.test(s)).map((s) => abs(s, c.base_url))) };
    },
  },
};

const cache = new Map();
async function index(config) {
  const S = SITES[config.site];
  if (!S) throw new Error(`bo_devsites: unknown site "${config.site}"`);
  const c = { ...config, base_url: String(config.base_url || '').replace(/\/$/, '') };
  const key = JSON.stringify(c);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 180000) return { S, c, list: hit.list };
  const list = (await S.index(c)).filter((x) => x && x.id);
  cache.set(key, { t: Date.now(), list });
  return { S, c, list };
}

async function fetchPage(config, filters, skip, top) {
  const { S, c, list } = await index(config);
  const win = list.slice(skip, skip + top);
  const items = S.detail ? await pool(win, 3, (e) => S.detail(e, c)) : win;
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(f, { source, config, pygPerUsd }) {
  const prefix = countryOf(config).prefix;
  return siteRow({
    ...f,
    title: f.title ? String(f.title).replace(/\s+/g, ' ').trim() : null,
    city: f.city || config.default_city || null,
    phone: normalizePhone(f.phone, prefix) || null,
    extra: { site: config.site },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
