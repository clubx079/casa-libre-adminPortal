// py3 batch (2026-12-01): INMO (inmo.com.py) — developer, two public sources:
//  1. Building projects: https://desarrollos.inmo.com.py/ links one page per project (/<slug>/); the anchor labels
//     carry the status ("100% vendido", "Entregado", "Últimas unidades", "En construcción"). Projects labelled
//     100% vendido / entregado / finalizado are skipped; the rest are parsed with the generic detail parser
//     (og/meta/JSON-LD/labelled text). One row per project.
//  2. Lot developments: the lots app's own public BFF JSON GET https://inmo.com.py/loteamientos/bff/v1/development-groups/
//     (GeoJSON: urbanizaciones → developments with min/max monthly instalment in Gs, available_parcels, district,
//     whatsapp_number). One row per development with available_parcels > 0; pin = the development's own point.
//     Only instalment ranges are public (no lot price) → rows land as "consultar" with the cuotas in the text.
// Stable order: projects (slug) then developments (id).
import { siteRow, fetchText, fetchJson, pool } from './kit.js';
import { abs, textOf, parseDetail } from './py3_generic.js';

const cache = new Map();
const SOLD = /100\s*%\s*vendid|completamente vendid|agotad|entregado|finalizado/i;
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).trim() || null;

async function load(config) {
  const base = (config.base_url || 'https://desarrollos.inmo.com.py').replace(/\/$/, '');
  const hit = cache.get(base);
  if (hit && Date.now() - hit.t < 180000) return hit.list;
  const list = [];
  // 1. projects
  try {
    const html = await fetchText(`${base}/`);
    const labels = new Map();
    for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const u = abs(m[1], base + '/');
      if (!u || !/^https:\/\/desarrollos\.inmo\.com\.py\/(?!notas|cookies|privacidad|terminos)[a-z0-9-]+\/$/.test(u)) continue;
      labels.set(u, `${labels.get(u) || ''} ${textOf(m[2])}`);
    }
    for (const [u, lab] of [...labels.entries()].sort()) if (!SOLD.test(lab)) list.push({ kind: 'project', url: u, label: lab.trim() });
  } catch { /* projects optional */ }
  // 2. lot developments
  try {
    const j = await fetchJson(config.lots_api || 'https://inmo.com.py/loteamientos/bff/v1/development-groups/', { timeoutMs: 60000 });
    const devs = [];
    for (const g of j?.features || []) {
      for (const d of g.properties?.developments?.features || []) {
        if (Number(d.properties?.available_parcels) > 0) devs.push({ kind: 'lots', d, group: g.properties?.name || '' });
      }
    }
    devs.sort((a, b) => Number(a.d.id) - Number(b.d.id));
    list.push(...devs);
  } catch { /* lots optional */ }
  cache.set(base, { t: Date.now(), list });
  return list;
}

async function fetchPage(config, filters, skip = 0, top = 50) {
  const list = await load(config);
  const items = await pool(list.slice(skip, skip + top), 3, async (it) => {
    if (it.kind !== 'project') return it;
    const f = parseDetail(await fetchText(it.url), it.url, { ...config, no_price: true, default_type: 'departamento', title_strip: '\\s*[·|–-]\\s*INMO.*$' });
    delete f.pageText;
    return { ...it, f };
  });
  return { total: list.length, items: items.filter(Boolean) };
}

function mapListing(it, ctx) {
  if (it.kind === 'project') {
    const slug = new URL(it.url).pathname.replace(/\//g, '');
    return siteRow({ ...it.f, id: `proyecto-${slug}`, city: it.f.city || 'Asunción', extra: { status_label: it.label.slice(0, 120) } }, ctx);
  }
  const { d, group } = it;
  const p = d.properties || {};
  const slug = String(p.name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const fmt = (n) => Number(n).toLocaleString('es-PY');
  const name = titleCase(p.name);
  const city = titleCase(p.district?.name);
  return siteRow({
    id: `inmo-dev-${d.id}`,
    url: `https://inmo.com.py/loteamientos/${slug}/explorar/`,
    title: `Loteamiento ${name}${city ? ` – ${city}` : ''}`,
    description: `${name}${group && titleCase(group) !== name ? ` (${titleCase(group)})` : ''}. ${p.available_parcels} lotes disponibles de ${p.total_parcels}.`
      + (p.min_price ? ` Cuotas desde Gs. ${fmt(p.min_price)}${p.max_price ? ` hasta Gs. ${fmt(p.max_price)}` : ''} por mes.` : ''),
    price: null, currency: null,
    listingType: 'sale', propertyType: 'loteamiento',
    city, province: titleCase(p.district?.department?.name), neighborhood: titleCase(group) || null,
    lat: d.geometry?.coordinates?.[1], lng: d.geometry?.coordinates?.[0],
    phone: p.whatsapp_number || null,
    images: [],
    extra: { available_parcels: p.available_parcels, total_parcels: p.total_parcels, cuota_min: p.min_price ?? null, cuota_max: p.max_price ?? null },
  }, ctx);
}

export default { fetchPage, mapListing };
