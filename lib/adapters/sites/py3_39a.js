// py3 batch (2026-12-01): 39A Desarrollos (39adesarrollos.com) — Next.js one-page developer site. The home
// page server-renders one <article class="ds-project"> per development ("Pieza N° 0X"): name (h3), location
// ("⌖ Lomas · Papa Juan XXI esq. … Asunción"), description, tags, cover image (Google Drive thumbnail wrapped
// by /_next/image; the project-logo image is skipped). No unit listings or prices on the site (brochure /
// WhatsApp only) → one row per development, price "consultar". "Próximamente" teasers without a location are
// skipped. Stable order = the page's "Pieza N°".
import { siteRow, fetchText, decodeEntities } from './kit.js';
import { textOf, findCity } from './py3_generic.js';

const cache = new Map();

async function load(config) {
  const base = (config.base_url || 'https://39adesarrollos.com').replace(/\/$/, '');
  const hit = cache.get(base);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const html = await fetchText(`${base}/`);
  const wa = (html.match(/wa\.me\/(\d{8,15})/) || [])[1] || null;
  const list = [];
  for (const m of html.matchAll(/<article class="ds-project[^"]*"[\s\S]*?<\/article>/g)) {
    const a = m[0];
    const name = textOf((a.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || '');
    const pieza = textOf((a.match(/Pieza N°\s*(?:<[^>]+>\s*)*(\d+)/) || [])[1] || '');
    const t = textOf(a.replace(/<img[^>]*>/g, ' ').replace(/<\/(p|div|span|li|h\d)>/g, ' | '));
    const loc = ((t.match(/⌖\s*\|?\s*([^|]+)/) || [])[1] || '').trim();
    if (!name || !loc || /pr[oó]ximamente/i.test(t)) continue;
    const desc = ((t.split(loc)[1] || '').split('|').map((s) => s.trim()).filter((s) => s.length > 40)[0]) || null;
    const visual = (a.match(/<div class="ds-project__visual">[\s\S]*?<img[^>]*\ssrc="([^"]+)"/) || [])[1];
    let img = null;
    if (visual) {
      const u = (decodeEntities(visual).match(/[?&]url=([^&]+)/) || [])[1];
      img = u ? decodeURIComponent(u) : new URL(decodeEntities(visual), base).href;
    }
    list.push({ pieza, name, loc, desc, img, wa, url: `${base}/#proyectos-${encodeURIComponent(name)}` });
  }
  list.sort((x, y) => Number(x.pieza || 99) - Number(y.pieza || 99));
  cache.set(base, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, ctx) {
  const [barrio, street] = it.loc.split('·').map((s) => s.trim());
  const f = findCity(it.loc);
  const title = it.name.replace(/\b([A-ZÁÉÍÓÚÑ])([A-ZÁÉÍÓÚÑ]+)\b/g, (m, a, b) => a + b.toLowerCase());
  return siteRow({
    id: String(it.name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    url: it.url,
    title: `${title} – departamentos en ${barrio || f.city || 'Asunción'}`,
    description: [it.desc, `Ubicación: ${it.loc}`].filter(Boolean).join('\n'),
    price: null, currency: null,
    listingType: 'sale', propertyType: 'departamento',
    city: f.city || 'Asunción', neighborhood: barrio || null, address: street ? street.replace(/\.?\s*Asunci[oó]n\s*$/i, '') : null,
    phone: it.wa,
    images: it.img ? [it.img] : [],
    extra: { pieza: it.pieza || null },
  }, ctx);
}

export default { fetchPage, mapListing };
