// CAPROINCO C. A. (Valencia, Venezuela) — site_ve_caproinco, 2026-12-01.
// www.caproinco.com sends visitors to buscar.caproinco.com, whose page loads the agency's live inventory
// from its own public JSON (the same call the page makes):
//   GET https://buscar.caproinco.com/api/buscar?op=venta|alquiler&skip=N&take=100
//   → { total, items: [{ id, title, op, sale_num, rent_num, bed, bath, area, city, zone, region, img, url }] }
// (the server returns 24 items per call whatever `take` says, so skip advances by what came back).
// The items are the agency's Wasi properties (url → caproincorealty.inmo.co/<slug>/<id>); the summary
// records are used as they are (one photo each, no detail page), and raw_data.same_as = "wasi:<id>" so the
// pipeline treats them as the same listing as the agency's Wasi site. Index sorted by id (stable order).
// config: contact_phone (the office WhatsApp; the JSON has no phone), contact_name, api (optional override).
import { siteRow, getJson, cached, finish, num, int, typeOf, opOf, decode } from './ve_core.js';

const API = 'https://buscar.caproinco.com/api/buscar';

async function index(config) {
  const api = config.api || API;
  return cached(`ve_caproinco:${api}`, async () => {
    const byId = new Map();
    for (const op of ['venta', 'alquiler']) {
      let total = null;
      for (let skip = 0, calls = 0; skip < 20000 && calls < 400; calls++) {
        const r = await getJson(`${api}?op=${op}&skip=${skip}&take=100`, { gapMs: 500 });
        const items = r.json?.items || [];
        if (!r.ok && !items.length) { if (skip === 0 && op === 'venta') throw new Error(`ve_caproinco: HTTP ${r.status || r.error}`); break; }
        if (total == null && r.json?.total != null) total = Number(r.json.total);
        for (const it of items) {
          const k = String(it.id);
          const prev = byId.get(k);
          if (prev) prev.ops.add(op); else byId.set(k, { ...it, ops: new Set([op]) });
        }
        skip += items.length;
        if (!items.length || (total != null && skip >= total)) break;
      }
    }
    return [...byId.values()].sort((a, b) => Number(a.id) - Number(b.id));
  });
}

async function fetchPage(config, filters, skip, top) {
  const list = await index(config);
  return { total: list.length, items: list.slice(skip, skip + top) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const sale = it.ops?.has ? it.ops.has('venta') : it.op === 'venta';
  const rent = it.ops?.has ? it.ops.has('alquiler') : it.op === 'alquiler';
  const p = sale ? num(it.sale_num) : num(it.rent_num);
  const title = decode(it.title || '').trim();
  const f = finish({
    id: String(it.id), url: String(it.url || '').replace(/^http:/, 'https:'),
    title,
    price: p && p > 0 ? p : null, currency: 'USD',
    listingType: sale ? 'sale' : rent ? 'rent' : opOf(title),
    propertyType: typeOf(title, it.url),
    bedrooms: int(it.bed) || null, bathrooms: int(it.bath) || null,
    coveredArea: num(it.area) || null,
    city: it.city || null, neighborhood: it.zone || null, province: it.region || null,
    images: it.img ? [it.img] : [],
    extra: { same_as: `wasi:${it.id}`, also_for_rent: sale && rent ? num(it.rent_num) || true : undefined },
  }, config);
  return siteRow(f, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
