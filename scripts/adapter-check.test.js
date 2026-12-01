// Dev check for one site adapter, live, read-only (no DB, no paid APIs):
//   ADAPTER=lib/adapters/sites/foo.js CONFIG='{"base_url":"https://…","cc":"py"}' N=2 OUT=L:/tmp/out.json npx vitest run scripts/adapter-check.test.js
// Prints total + the mapped rows' key fields + what validation would say (quarantine reasons).
import { test, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import fs from 'node:fs';
import path from 'node:path';
import { validateListing } from '../lib/ingest.js';
const RATE = { py: 7300, bo: 6.96, uy: 40, ve: 40, sv: 1 };
test.skipIf(!process.env.ADAPTER)('adapter check', async () => {
  const mod = (await import(path.resolve(process.env.ADAPTER))).default;
  const config = JSON.parse(process.env.CONFIG || '{}');
  const cc = config.cc || 'py';
  const n = Number(process.env.N || 2);
  const source = { id: 'test', key: process.env.KEY || 'site_test', name: config.contact_name || 'Test' };
  const out = { adapter: process.env.ADAPTER, config, ok: false };
  try {
    const { total, items } = await mod.fetchPage(config, {}, 0, n);
    out.total = total;
    out.rows = items.filter(Boolean).map((it) => {
      const m = mod.mapListing(it, { source, config, pygPerUsd: RATE[cc] });
      const r = m.row;
      const v = validateListing(r, RATE[cc], cc);
      return { external_id: m.external_id, url: r.external_url, title: r.seo_title, type: r.property_type, op: r.listing_type, price: r.price, currency: r.currency, usd: r.price_usd,
        beds: r.bedrooms, baths: r.bathrooms, area: r.covered_area, land: r.land_area, city: r.city, nb: r.neighborhood, country: r.country, pin: [r.latitude, r.longitude],
        phone: r.contact_phone, name: r.contact_name, images: m.images.length, firstImage: m.images[0]?.source_url || null, desc: (r.description || '').slice(0, 80), valid: v.ok, reasons: v.reasons };
    });
    out.ok = out.rows.length > 0;
  } catch (e) { out.error = String(e?.stack || e).slice(0, 600); }
  fs.writeFileSync(process.env.OUT || 'adapter-check.json', JSON.stringify(out, null, 1));
}, 300000);
