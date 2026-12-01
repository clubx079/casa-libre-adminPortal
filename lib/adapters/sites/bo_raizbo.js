// RaizBo (raizbo.com, Cochabamba), Vite/React SPA, bo batch 2026-12-01.
// "Condominio Abedules Norte" (pre-sale, Tupuraya): the unit inventory is not in the HTML; the page's own bundle
// /assets/abedulesInventory-*.js loads a PUBLIC published spreadsheet as CSV (docs.google.com/…/export?format=csv,
// a plain file download, no key, no API) and builds one unit per row; unit pages are
// /abedules-norte-cochabamba/departamento-<NRO>. We read that same CSV, in sheet order (stable).
// Columns used: Piso, NRO D, MODELO, N. DORM, M2 TOTAL, 100% CONTADO (price, US$), ESTADO, Asesor / Contacto.
// The buyer columns ("Cliente", "Fecha de Reserva") are never read into the listing. Sold units are skipped.
// Torre Cumbre units are titled "(ejemplo)" on the site (demo) and are not listed.
// Config: { cc:'bo', base_url, project_path?, contact_phone, contact_name, default_city }
import { siteRow, fetchText, stripHtml } from './kit.js';

const cache = new Map();
const csvSplit = (line) => { const out = []; let cur = ''; let q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === ',' && !q) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
const money = (s) => { const n = parseFloat(String(s || '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };

async function inventory(config) {
  const origin = String(config.base_url || 'https://raizbo.com').replace(/\/$/, '');
  const project = `${origin}${config.project_path || '/abedules-norte-cochabamba'}`;
  const c = cache.get(project);
  if (c && Date.now() - c.t < 180000) return c.v;
  const page = await fetchText(`${project}/departamento-101`, { timeoutMs: 60000 });
  const bundle = (page.match(/\/assets\/abedulesInventory-[A-Za-z0-9_-]+\.js/) || [])[0];
  if (!bundle) throw new Error('raizbo: inventory bundle not found');
  const js = await fetchText(origin + bundle, { timeoutMs: 60000 });
  const sheet = (js.match(/https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+\/export\?format=csv/) || [])[0];
  if (!sheet) throw new Error('raizbo: sheet url not found in bundle');
  const projHtml = await fetchText(project, { timeoutMs: 60000 });
  const projText = (stripHtml(projHtml) || '').replace(/\s+/g, ' ');
  const projDesc = (projText.match(/Condominio Abedules Norte (Edificio de 17 pisos[\s\S]*?)\$/) || [])[1]?.trim() || null;
  const imgs = [...new Set([...projHtml.matchAll(/<meta property="og:image" content="([^"]+)"/g)].map((m) => m[1]))];
  const csv = await fetchText(sheet, { timeoutMs: 60000, headers: { Accept: 'text/csv,*/*' } });
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  const head = csvSplit(lines[0]).map((x) => x.trim());
  const KEEP = ['Piso', 'NRO D', 'MODELO', 'N. DORM', 'M2 TOTAL *', '40% INICIAL *', '60% INICIAL *', '100% CONTADO *', 'ESTADO *', 'Asesor / Contacto', 'Observaciones'];
  const units = [];
  for (const l of lines.slice(1)) {
    const f = csvSplit(l);
    const rec = {};
    head.forEach((k, i) => { if (KEEP.includes(k)) rec[k] = (f[i] ?? '').trim(); });
    const nro = rec['NRO D'] || (f[1] || '').trim();
    if (!/^\d{3,4}$/.test(nro)) continue;
    if (/^vendid/i.test(rec['ESTADO *'] || '')) continue;
    units.push({ nro, rec });
  }
  const v = { project, units, projDesc, imgs };
  cache.set(project, { t: Date.now(), v });
  return v;
}

async function fetchPage(config, filters, skip, top) {
  const inv = await inventory(config);
  return { total: inv.units.length, items: inv.units.slice(skip, skip + top).map((u) => ({ ...u, project: inv.project, projDesc: inv.projDesc, imgs: inv.imgs })) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const r = it.rec;
  const beds = Number(r['N. DORM']);
  const phone = String(r['Asesor / Contacto'] || '').replace(/\D/g, '');
  return siteRow({
    id: it.nro,
    url: `${it.project}/departamento-${it.nro}`,
    title: `Departamento ${it.nro} · ${r.MODELO || ''} · Condominio Abedules Norte, Cochabamba`.replace(' ·  ·', ' ·'),
    description: [`Estado: ${r['ESTADO *'] || ''}`, r.Piso ? `Piso ${r.Piso}` : null, `Precio contado ${r['100% CONTADO *'] || ''}; con 40% inicial ${r['40% INICIAL *'] || ''}; con 60% inicial ${r['60% INICIAL *'] || ''}`, r.Observaciones || null, it.projDesc].filter(Boolean).join('\n'),
    price: money(r['100% CONTADO *']), currency: 'USD',
    listingType: 'sale',
    propertyType: 'departamento',
    bedrooms: Number.isFinite(beds) ? beds : null,
    coveredArea: money(r['M2 TOTAL *']),
    city: 'Cochabamba', neighborhood: 'Tupuraya',
    address: 'Calles Miguel de Aguirre, Hermógenes Sejas y Bernardo Monteagudo, zona Tupuraya, Cochabamba',
    phone: phone.length >= 8 ? phone : null,
    images: it.imgs || [],
    extra: { estado: r['ESTADO *'] || null, modelo: r.MODELO || null, piso: r.Piso || null },
  }, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
