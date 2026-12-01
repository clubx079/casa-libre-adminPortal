// One-page developer sites whose "listings" are SECTIONS of a single page (batch py2, 2026-12-01):
// several projects on one page (CDG Desarrollos) or several typologies of one project (Parque Las Golondrinas / Tago).
// config.page_url        the page (fetched once per fetchPage)
// config.sections        [{ id, title, start_re, type?, city?, neighborhood?, address_re?, beds?, baths?, area?, land?,
//                           img_re?, desc_re? }]   — a section runs from its start_re match to the next section's start
//                           (or config.end_re); regexes are strings, matched case-insensitively on the section TEXT
//                           unless the key starts with "h" (img_re is matched on image URLs of the section HTML)
// config.shared_img_re   images taken from the whole page for every section (e.g. the project's gallery)
// config.default_type / default_city / contact_phone / contact_name / project_name
import { siteRow, fetchText, stripHtml, decodeEntities, normalizePhone, whatsappFrom, countryOf, num } from './kit.js';

const RX = (s) => (s ? new RegExp(s, 'i') : null);
const text = (html) => decodeEntities(String(html || '')
  .replace(/<(script|style|svg|noscript)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li|h\d|tr|td|span|a|section|article|ul)>/gi, '\n')
  .replace(/<[^>]+>/g, ' '))
  .replace(/[ \t]+/g, ' ').split('\n').map((s) => s.trim()).filter(Boolean).join('\n');
function imgs(html, base) {
  const out = [];
  for (const m of String(html).matchAll(/\s(?:src|data-src|href)\s*=\s*["']([^"']+?\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/gi)) {
    try { out.push(new URL(decodeEntities(m[1]), base).href); } catch { /* ignore */ }
  }
  for (const m of String(html).matchAll(/url\(\s*['"]?([^'")]+?\.(?:jpe?g|png|webp))['"]?\s*\)/gi)) {
    try { out.push(new URL(decodeEntities(m[1]), base).href); } catch { /* ignore */ }
  }
  return [...new Set(out)];
}
const firstNum = (s) => { const m = String(s ?? '').match(/\d[\d.,]*/); return m ? num(m[0]) : null; };

export default {
  async fetchPage(config, filters, skip = 0, top = 50) {
    const html = await fetchText(config.page_url);
    const secs = config.sections || [];
    const starts = secs.map((s) => { const m = html.match(RX(s.start_re)); return m ? m.index : -1; });
    const endM = config.end_re ? html.match(RX(config.end_re)) : null;
    const pageEnd = endM ? endM.index : html.length;
    const shared = config.shared_img_re ? imgs(html, config.page_url).filter((u) => RX(config.shared_img_re).test(u)) : [];
    const phone = whatsappFrom(html, countryOf(config).prefix);
    const items = [];
    secs.forEach((s, i) => {
      if (starts[i] < 0) return;                                    // section gone from the page → listing gone
      const next = starts.filter((x) => x > starts[i]).sort((a, b) => a - b)[0] ?? pageEnd;
      const h = html.slice(starts[i], Math.max(next, starts[i] + 1));
      const t = text(h);
      const pick = (re) => { if (!re) return null; const m = t.match(RX(re)); return m ? (m[1] ?? m[0]).trim() : null; };
      const own = s.img_re ? imgs(h, config.page_url).filter((u) => RX(s.img_re).test(u)) : [];
      items.push({ s, t, images: [...own, ...shared], phone, address: pick(s.address_re), desc: pick(s.desc_re),
        beds: s.beds ?? pick(s.beds_re), baths: s.baths ?? pick(s.baths_re), area: s.area ?? pick(s.area_re) });
    });
    return { total: items.length, items: items.slice(skip, skip + top) };
  },
  mapListing(it, { source, config, pygPerUsd }) {
    const s = it.s;
    const proj = config.project_name ? `${config.project_name} - ` : '';
    const desc = it.desc || it.t.split('\n').slice(0, 40).join('\n');
    return siteRow({
      id: s.id,
      url: `${config.page_url}#${s.id}`,
      title: `${proj}${s.title}`,
      description: stripHtml(desc) || desc,
      price: null, currency: null,
      listingType: 'sale',
      propertyType: s.type || config.default_type || 'departamento',
      bedrooms: firstNum(it.beds), bathrooms: firstNum(it.baths),
      coveredArea: firstNum(it.area),
      city: s.city || config.default_city || null,
      neighborhood: s.neighborhood || null,
      address: it.address || s.address || null,
      phone: normalizePhone(it.phone, countryOf(config).prefix) || null,
      images: it.images,
      extra: { section: s.id },
    }, { source, config, pygPerUsd });
  },
};
