// Adapter: Paraguay DEVELOPER sites whose inventory is a handful of projects / unit typologies shown on their own
// pages (no per-unit listing pages) — one shared adapter, the site picked by config.mode (batch py5, 2026-12-01).
// Ported from the Dec 1 fetchers (py/custom/_projects-18.mjs, dev-projects.mjs, vierci-development.mjs, muga):
//   vierci     GET viercidevelopment.com/proyectos/ (project cards) → each project page; the V Tower del Lago
//              microsite embeds its own price list (const INV) → one listing per available ("libre") unit, US$.
//   terratec   GET tres-orquideas.com/departamentos/ (typology blocks) + terratec.com.py viviendas project page
//   unotres    GET unotres.com.py/ ("NUESTROS PROYECTOS" cards; projects not yet delivered)
//   tierraalta GET tierraalta.com.py/ project menu minus the "Entregado" ones on /proyectos-terminados/
//   singular   GET singular.com.py/ (Mova typologies) + movadelsol.com.py/residencias (typologies)
//   belive     GET belive.com.py/proyectos/ → each /proyecto/<slug>/ page
//   muga       GET mugainmobiliaria.com.py/ menu → each content page
// Prices only where the site states one (V Tower units); everything else is "Consultar" (no_price).
// The whole catalogue is small, so it is built once (cached 30 min) and windows are slices of it.
import { fetchText, pool, num, stripHtml, decodeEntities, whatsappFrom, countryOf, siteRow } from './kit.js';

const cache = new Map();
const TTL = 30 * 60 * 1000;
const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const abs = (u, b) => { try { return new URL(decodeEntities(String(u).trim()), b).href; } catch { return null; } };
const meta = (h, p) => decodeEntities((String(h).match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, 'i')) || String(h).match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, 'i')) || [])[1] || '') || null;
const text = (h) => (stripHtml(String(h || '').slice(Math.max(0, String(h || '').search(/<body/i))).replace(/<(nav|header|footer|form|noscript)\b[\s\S]*?<\/\1>/gi, ' ')) || '').replace(/\s+/g, ' ').trim();
const BAD = /logo|icon|favicon|avatar|sprite|placeholder|flag|whatsapp|facebook|instagram|\.svg(\?|$)|gravatar|pixel|1x1|-\d{2,4}x\d{2,4}\.(?:jpe?g|png|webp)/i;
function images(html, base, { max = 15, sameHost = true } = {}) {
  const host = new URL(base).host.replace(/^www\./, '');
  const out = [];
  const push = (u0) => { const u = String(u0).replace(/\/cdn-cgi\/image\/[^/]+\//, '/');   // Zyro/Cloudflare resize wrapper → original
    const a = abs(u, base); if (!a || !/^https?:/.test(a) || !/\.(jpe?g|png|webp)(\?|$)/i.test(a) || BAD.test(a)) return; if (sameHost && !new URL(a).host.replace(/^www\./, '').endsWith(host)) return; if (!out.includes(a)) out.push(a); };
  const og = meta(html, 'og:image'); if (og) push(og);
  for (const m of String(html).matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const ss = (tag.match(/\s(?:data-)?srcset=["']([^"']+)["']/i) || [])[1];
    if (ss) { const big = ss.split(/,\s+/).map((s) => s.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0]; if (big?.[0]) { push(big[0]); continue; } }
    const src = (tag.match(/\s(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i) || [])[1];
    if (src && !/^data:/.test(src)) push(src);
  }
  for (const m of String(html).matchAll(/(?:data-(?:bg|image|src-full)=["']|background-image:\s*url\(\s*(?:&#039;|['"])?)([^"')&]+\.(?:jpe?g|png|webp))/gi)) push(m[1]);
  return out.slice(0, max);
}
const links = (html, base, re) => [...new Set([...String(html).matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => abs(m[1], base)).filter((u) => u && re.test(u)))];
const page = async (u) => { try { return await fetchText(u); } catch { return ''; } };

const MODES = {
  async vierci(c) {
    const INDEX = 'https://viercidevelopment.com/proyectos/';
    const idx = await fetchText(INDEX);
    const out = [];
    const cards = idx.split(/<div class="v-accordion-item"/).slice(1).map((s) => {
      const g = (re) => decodeEntities(((s.match(re) || [])[1] || '').trim());
      return { title: g(/v-accordion-title">([^<]+)/), badge: g(/v-accordion-badge">([^<]+)/), location: stripHtml(g(/v-accordion-location">([\s\S]*?)<\/div>/)) || '',
        href: g(/<a href="([^"]+)" class="v-accordion-btn"/), image: g(/background-image:\s*url\((?:&#039;|')?([^'&)]+)/) };
    }).filter((x) => x.title && !/entregad|vendid|agotad/i.test(x.badge));
    for (const card of cards) {
      // "Avda. Guido Boggiani, Asunción" / "Encarnación, Paraguay" → the last place name that is not the country
      const city = card.location.split(',').map((s) => s.trim()).filter((s) => s && !/^paraguay$/i.test(s)).pop() || 'Asunción';
      if (card.href && /vtowerdellago\.com/.test(card.href)) {
        const h = await page(card.href);
        const m = h.match(/const INV = (\{[\s\S]*?\});/);
        let INV = {}; try { INV = m ? JSON.parse(m[1]) : {}; } catch { INV = {}; }
        let PLANS = {}; try { PLANS = JSON.parse((h.match(/const PLANS = (\{[\s\S]*?\});/) || [])[1] || '{}'); } catch { PLANS = {}; }
        const gallery = images(h, card.href, { max: 8 });
        for (const [tower, units] of Object.entries(INV)) for (const u of units || []) {
          if (u.s !== 'libre') continue;
          const plan = PLANS[`t${tower}-${Number(u.m).toFixed(2)}`];
          const beds = /monoambiente/i.test(u.t) ? 0 : num((String(u.t).match(/(\d+)\s*Dormitorio/i) || [])[1]);
          out.push({ id: `vtower-T${tower}-${u.u}`, url: `https://vtowerdellago.com/#torre-${tower}-unidad-${u.u}`, title: `Departamento ${u.t} en V Tower del Lago – Torre ${tower}, unidad ${u.u}`,
            type: 'departamento', price: num(u.p), currency: 'USD', beds, area: num(u.m), city: 'Ciudad del Este', zone: 'Lago de la República', address: card.location,
            desc: `V Tower del Lago (Vierci Development), torre ${tower}, unidad ${u.u}: ${u.t}, ${u.m} m². Tres torres residenciales frente al Lago de la República, Ciudad del Este.`,
            images: [plan ? abs(plan, 'https://vtowerdellago.com/') : null, ...gallery].filter(Boolean), html: h });
        }
        continue;
      }
      if (card.href && /viercidevelopment\.com\/proyectos\//.test(card.href)) {
        const h = await page(card.href);
        out.push({ id: `vierci-${slug(card.title)}`, url: card.href, title: `${card.title} – ${card.location || city}`, type: 'departamento', city, address: card.location,
          desc: [card.badge, meta(h, 'og:description') || meta(h, 'description'), text(h).slice(0, 1200)].filter(Boolean).join('\n'),
          images: [card.image, ...images(h, card.href)].filter(Boolean), html: h });
      } else {
        out.push({ id: `vierci-${slug(card.title)}`, url: `${INDEX}#${slug(card.title)}`, title: `${card.title} – ${card.location || city}`, type: 'departamento', city, address: card.location,
          desc: [card.title, card.badge, card.location].filter(Boolean).join(' — '), images: card.image ? [abs(card.image, INDEX)] : [], html: '' });
      }
    }
    return out;
  },

  async terratec() {
    const out = [];
    const A = 'https://tres-orquideas.com/departamentos/';
    const h = await fetchText(A);
    const t = text(h);
    const imgs = images(h, A);
    const re = /Tipo ([A-Z]) – (Piso [^D]+?) Departamento (\d) ambientes (.+?) Superficie propia ([\d.,]+) M² (.+?)Total ([\d.,]+) M²/g;
    for (const m of t.matchAll(re)) {
      const beds = (m[4].match(/Dormitorio/g) || []).length;
      const baths = (m[4].match(/Baño|baño en suite/g) || []).length;
      out.push({ id: `tres-orquideas-${m[1]}-${slug(m[2])}`, url: `${A}#tipo-${m[1].toLowerCase()}-${slug(m[2])}`, title: `Departamento ${m[3]} ambientes en Tres Orquídeas – Tipo ${m[1]}, ${m[2].trim()}`,
        type: 'departamento', beds: beds || null, baths: baths || null, area: num(m[5]), city: 'Lambaré', zone: 'Avenida Lambaré',
        desc: `Tres Orquídeas (edificio con certificación LEED, Av. Lambaré). ${m[0]}`, images: imgs, html: h });
    }
    const B = 'https://terratec.com.py/portfolio-item/viviendas-paraguay/';
    const hb = await page(B);
    if (hb) out.push({ id: 'terratec-viviendas-paraguay', url: B, title: 'Viviendas en Parque Residencial Limpio', type: 'casa', city: 'Limpio',
      desc: 'Parque residencial Limpio – Paraguay. Proyecto actual de Terratec (viviendas).', images: images(hb, B), html: hb });
    return out;
  },

  async unotres() {
    const A = 'https://www.unotres.com.py/';
    const h = await fetchText(A);
    const t = text(h);
    const seg = (t.match(/NUESTROS PROYECTOS (.+?) TRAYECTORIA/i) || [])[1] || '';
    const out = [];
    for (const c of seg.split(/ CONOC[ÉE] MAS ?/i).filter(Boolean)) {
      const m = c.trim().match(/^(.+?) ((?:Monoambiente )?[\d, y]+ [Dd]ormitorios|Monoambiente[^B]*?) Barrio (.+?) (En pozo|En construcci[oó]n|Entregado|Terminado)$/);
      if (!m || /Entregado|Terminado/i.test(m[4])) continue;
      out.push({ id: `unotres-${slug(m[1])}`, url: `${A}#${slug(m[1])}`, title: `${m[1]} – departamentos en Barrio ${m[3]}`, type: 'departamento', city: 'Asunción', zone: m[3],
        desc: `${m[1]}. Tipologías: ${m[2]}. Barrio ${m[3]}, Asunción. ${m[4]}.`, images: [], html: h });
    }
    // card photos: the home page shows one image per project card, in the same order
    const imgs = images(h, A, { max: 60 });
    for (const it of out) { const k = slug(it.title.split(' – ')[0]).split('-')[0]; const hit = imgs.find((u) => slug(u).includes(k)); if (hit) it.images = [hit]; }
    return out;
  },

  async tierraalta() {
    const home = await fetchText('https://tierraalta.com.py/');
    const done = await page('https://tierraalta.com.py/proyectos-terminados/');
    const fold = (x) => String(x).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-');
    const ndt = fold(text(done));
    const urls = [...new Set([...home.matchAll(/href=["'](https:\/\/tierraalta\.com\.py\/(?!quienes-somos|proyectos-terminados|contacto|wp-|feed|comments)[a-z0-9-]+\/)["']/g)].map((m) => m[1]))].sort();
    const out = [];
    for (const u of urls) {
      const s = u.split('/').filter(Boolean).pop();
      if (ndt.includes('entregado-' + s + '-') || ndt.includes('entregado-tierra-alta-' + s + '-')) continue;
      const h = await page(u);
      if (!h) continue;
      const t = text(h);
      const name = (t.match(/NUEVO LANZAMIENTO (.+?) Edificio \d+/) || [])[1] || (h.match(/<title>([^<|–-]+)/) || [])[1]?.trim() || s;
      const units = (t.match(/(\d+) Departamentos (\d+) Pisos/) || [])[0];
      const desc = (t.match(/Descripción del edificio (.{0,1500})/) || [])[1] || meta(h, 'og:description') || '';
      if (!units && !/departament|edificio|torre/i.test(t)) continue;
      out.push({ id: `tierra-alta-${s}`, url: u, title: `Departamentos en ${decodeEntities(name)}`, type: 'departamento', city: 'Asunción',
        desc: [units, desc].filter(Boolean).join('. '), images: images(h, u), html: h });
    }
    return out;
  },

  async singular() {
    const out = [];
    const A = 'https://singular.com.py/';
    const h = await fetchText(A);
    const t = text(h);
    const seg = (t.match(/TIPOLOG[IÍ]AS DE DEPARTAMENTOS (.+?) CARACTER[IÍ]STICAS/i) || [])[1] || '';
    const types = [...new Set(seg.match(/(MONOAMBIENTE|\d HABITACION(?:ES)?) TIPO [A-Z]/g) || [])];
    const intro = (t.match(/UN EDIFICIO CON IDENTIDAD (.{0,400})/) || [])[1] || '';
    for (const ty of types) out.push({ id: `mova-${slug(ty)}`, url: `${A}#${slug(ty)}`, title: `Departamento ${ty.toLowerCase()} en Mova, Barrio Recoleta`, type: 'departamento',
      beds: /MONO/.test(ty) ? 0 : num(ty[0]), city: 'Asunción', zone: 'Recoleta', desc: `Edificio Mova, Barrio Recoleta, Asunción. Tipología ${ty}. ${intro}`.trim(), images: images(h, A), html: h });
    const B = 'https://www.movadelsol.com.py/residencias';
    const hb = await page(B);
    const tb = text(hb);
    const seg2 = (tb.match(/Elige una manera de habitar\.(.+?)Explorar los planos/) || [])[1] || '';
    const range = tb.match(/de (\d+) a (\d+) m²/) || [];
    for (const [n, beds] of [['Monoambiente', 0], ['Un dormitorio', 1], ['Lock-off', null], ['Dúplex', null]]) {
      const d = (seg2.match(new RegExp(n.replace('-', '\\-') + ' ([^.]+\\.)')) || [])[1];
      if (!d) continue;
      out.push({ id: `mova-del-sol-${slug(n)}`, url: `${B}#${slug(n)}`, title: `Departamento ${n.toLowerCase()} en Mova del Sol, Las Lomas`, type: n === 'Dúplex' ? 'dúplex' : 'departamento', beds,
        city: 'Asunción', zone: 'Las Lomas', desc: `Mova del Sol, Las Lomas, Asunción (junto al Shopping del Sol). ${n}: ${d}${range[1] ? ` Tipologías de ${range[1]} a ${range[2]} m².` : ''}`,
        images: images(hb, B), html: hb });
    }
    return out;
  },

  async belive() {
    const I = 'https://belive.com.py/proyectos/';
    const idx = await fetchText(I);
    const urls = links(idx, I, /^https:\/\/belive\.com\.py\/proyecto\/[^/]+\/$/).sort();
    const out = [];
    for (const u of urls) {
      const h = await page(u);
      if (!h) continue;
      const title = decodeEntities((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || meta(h, 'og:title') || '').replace(/\s*[|–»-]+\s*Belive\s*$/i, '').trim();
      const t = text(h);
      const city = /luque/i.test(t) ? 'Luque' : /lambar[eé]/i.test(t) ? 'Lambaré' : /san lorenzo/i.test(t) ? 'San Lorenzo' : 'Asunción';
      const addr = (t.match(/UBICACI[OÓ]N\s+([^.]{5,80}?(?:Asunci[oó]n|Luque))/i) || [])[1] || null;
      out.push({ id: `belive-${u.split('/').filter(Boolean).pop()}`, url: u, title: `Departamentos en ${title}`, type: 'departamento', city, address: addr,
        desc: meta(h, 'og:description') || meta(h, 'description') || (t.match(/Descripci[oó]n (.{20,1200})/) || [])[1] || t.slice(0, 1200), images: images(h, u), html: h });
    }
    return out;
  },

  async muga() {
    const O = 'https://mugainmobiliaria.com.py';
    const home = await fetchText(O + '/');
    const paths = [...new Set([...home.matchAll(/href="(\/[a-z0-9-]+)"/g)].map((m) => m[1]).filter((p) => !/contacto|nosotros|quienes/.test(p)))].sort();
    const kind = { '/departamentos-2habitaciones': ['departamento', 2], '/terrenos': ['terreno', null], '/proximos-lanzamientos': ['departamento', null] };
    const out = [];
    for (const p of paths) {
      const h = await page(O + p);
      if (!h) continue;
      const t = text(h);
      const title = (h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
      out.push({ id: `muga-${p.slice(1)}`, url: O + p, title: stripHtml(title) || meta(h, 'og:title') || p.slice(1).replace(/-/g, ' '), type: (kind[p] || ['departamento'])[0], beds: (kind[p] || [])[1] ?? null,
        city: 'Luque', desc: meta(h, 'og:description') || meta(h, 'description') || t.slice(0, 1200), images: images(h, O + p, { sameHost: false, max: 40 }), html: h });
    }
    // site chrome (logo, shared banner) shows on every page → drop images present on all pages
    if (out.length > 1) { const common = out.map((x) => new Set(x.images)).reduce((a, b) => new Set([...a].filter((u) => b.has(u)))); for (const x of out) x.images = x.images.filter((u) => !common.has(u)).slice(0, 15); }
    return out;
  },
};

async function catalogue(config) {
  const key = config.mode;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.list;
  const fn = MODES[config.mode];
  if (!fn) throw new Error(`py5_devprojects: unknown mode "${config.mode}"`);
  const list = (await fn(config)).filter((x) => x && x.id);
  cache.set(key, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip, top) {
  const list = await catalogue(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const C = countryOf(ctx.config || {});
  let ex = null; try { ex = ctx.config?.img_exclude ? new RegExp(ctx.config.img_exclude, 'i') : null; } catch { ex = null; }
  return siteRow({
    id: it.id, url: it.url, title: it.title, description: it.desc ? String(it.desc).trim() : null,
    price: it.price ?? null, currency: it.currency ?? null, listingType: 'sale', propertyType: it.type,
    bedrooms: it.beds ?? null, bathrooms: it.baths ?? null, coveredArea: it.area ?? null, landArea: it.land ?? null,
    city: it.city || null, neighborhood: it.zone || null, address: it.address || null,
    phone: whatsappFrom(it.html, C.prefix), images: (it.images || []).filter((u) => !ex || !ex.test(u)),
    extra: { mode: ctx.config?.mode },
  }, ctx);
}

export default { fetchPage, mapListing };
