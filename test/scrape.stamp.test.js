// Every photo a scraper stores carries the Casa Libre logo (owner rule 2026-12-05), and no
// photo is cleaned. Part 1 drives the real runJob against an in-memory DB + in-memory B2 and
// checks each stored photo went through the stamp; part 2 runs the REAL stamp (sharp +
// assets/mascot.png) through storeStampedImage on a generated photo.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';

const h = vi.hoisted(() => ({ db: null, page: [], images: {}, store: new Map(), stamped: 0, realStamp: false, stampFail: new Set() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/db', () => ({ dbFor: () => h.db }));
vi.mock('../lib/adminCountry', () => ({ activeCountry: () => 'py' }));
vi.mock('../lib/fx', () => ({ getUsdRate: async () => 7300 }));
vi.mock('../lib/costBreaker', () => ({ makeCostBreaker: () => ({ shouldAbort: async () => null, recordImages: () => {} }) }));
vi.mock('../lib/b2', () => ({
  exists: async (k) => h.store.has(k),
  storageUrl: (k) => `https://media.test/${k}`,
  put: async (k, bytes, contentType) => { h.store.set(k, { bytes, contentType }); return { key: k, url: `https://media.test/${k}`, bytes: bytes.length, contentType }; },
}));
vi.mock('../lib/watermark', async (orig) => {
  const real = await orig();
  return {
    stampWatermark: async (buf, opts) => {
      if (h.stampFail.has(buf.toString())) throw new Error('not an image');
      h.stamped++;
      return h.realStamp ? real.stampWatermark(buf, opts) : Buffer.concat([Buffer.from('STAMPED:'), buf]);
    },
  };
});
vi.mock('../lib/adapters/habitamia', () => ({
  default: {
    fetchPage: async (cfg, f, skip, top) => ({ total: h.page.length, items: h.page.slice(skip, skip + top) }),
    mapListing: (c, { source }) => ({ external_id: c.id, row: listingRow(source.id, c.id), images: h.images[c.id] || [], hashInput: c.id + (c.v || '') }),
  },
}));

import { runJob } from '../lib/scrape';
import { storeStampedImage, stampedKey } from '../lib/scrapeImages';
import { fakeDb } from './fixtures/fakePostgrest.js';

const SRC = 'src-habitamia';
function listingRow(sourceId, ext) {
  return {
    source_id: sourceId, external_id: ext, origin: 'scraped', address: `Calle ${ext}, Villa Morra, Asunción`,
    price: 150000 + Number(String(ext).slice(-3)), currency: 'USD', listing_type: 'sale', bedrooms: 3, bathrooms: 2,
    covered_area: 180 + Number(String(ext).slice(-2)), city: 'Asunción', neighborhood: 'Villa Morra', property_type: 'casa',
    contact_phone: '595981000000', admin_status: 'active', status: 'published',
  };
}
const imgs = (ext, n) => Array.from({ length: n }, (_, i) => ({ source_url: `https://agency.test/fotos/${ext}/foto${i + 1}.jpg`, position: i, is_feature: i === 0 }));
function seed() {
  const tables = {
    scrape_sources: [{ id: SRC, key: 'habitamia', adapter: 'habitamia_html', base_url: 'https://habitamia.com', config: {}, default_filters: {} }],
    scrape_runs: [], properties: [], property_images: [], ingest_quarantine: [],
  };
  h.db = fakeDb(tables);
  return tables;
}
const addRun = (tables) => {
  const id = `run-${tables.scrape_runs.length + 1}`;
  tables.scrape_runs.push({ id, source_id: SRC, status: 'running', control: 'run', filters: {}, progress: { heartbeat: new Date().toISOString() }, started_at: new Date().toISOString() });
  return id;
};

beforeEach(() => {
  h.page = []; h.images = {}; h.store = new Map(); h.stamped = 0; h.realStamp = false; h.stampFail = new Set();
  // Source photos: HEAD (size check) says 50 KB; GET returns bytes named after the URL.
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    if (String(url).includes('/broken')) return new Response('nope', { status: 404 });
    if (opts.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': '50000' } });
    return new Response(Buffer.from(`PHOTO ${url}`), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('scraped photos are always stamped with the Casa Libre logo', () => {
  it('a new listing: every stored photo is the stamped copy (no unstamped original in storage)', async () => {
    const tables = seed();
    h.page = [{ id: '70000101' }];
    h.images['70000101'] = imgs('70000101', 3);

    const out = await runJob({ runId: addRun(tables), country: 'py' });

    const rows = tables.property_images;
    expect(rows).toHaveLength(3);
    expect(h.stamped).toBe(3);
    for (const r of rows) {
      expect(r.storage_key).toMatch(/-wm\.jpg$/);
      expect(r.content_type).toBe('image/webp');
      expect(h.store.get(r.storage_key).bytes.toString()).toBe(`STAMPED:PHOTO ${r.source_url}`);
    }
    expect([...h.store.keys()].every((k) => /-wm\.jpg$/.test(k))).toBe(true);   // nothing unstamped stored
    const [p] = tables.properties;
    expect(p.feature_image_url).toBe('https://media.test/habitamia/70000101/foto1-wm.jpg');
    expect(p.image_status).toBe('ok');
    expect(out).toMatchObject({ inserted: 1, images: 3, imagesStamped: 3 });
  });

  it('a photo that cannot be stamped or downloaded is dropped, never stored unstamped', async () => {
    const tables = seed();
    h.page = [{ id: '70000102' }];
    h.images['70000102'] = [...imgs('70000102', 2), { source_url: 'https://agency.test/broken/x.jpg', position: 2, is_feature: false }];
    h.stampFail.add('PHOTO https://agency.test/fotos/70000102/foto2.jpg');

    const out = await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.property_images.map((r) => r.source_url)).toEqual(['https://agency.test/fotos/70000102/foto1.jpg']);
    expect([...h.store.keys()]).toEqual(['habitamia/70000102/foto1-wm.jpg']);
    expect(out).toMatchObject({ imagesStamped: 1, imagesFailed: 2, stampFailed: 1 });
  });

  it('a stamped copy already in storage (earlier run) is reused, not stamped again', async () => {
    const tables = seed();
    h.store.set('habitamia/70000103/foto1-wm.jpg', { bytes: Buffer.from('old stamp'), contentType: 'image/webp' });
    h.page = [{ id: '70000103' }];
    h.images['70000103'] = imgs('70000103', 2);

    await runJob({ runId: addRun(tables), country: 'py' });

    expect(h.stamped).toBe(1);
    expect(tables.property_images.every((r) => /-wm\.jpg$/.test(r.storage_key))).toBe(true);
  });

  it('a listing saved without photos (e.g. released from Quarantine) gets the source photos, stamped', async () => {
    const tables = seed();
    const row = listingRow(SRC, '70000104');
    tables.properties.push({ ...row, id: 'released-1', source_hash: null, is_delisted: false, feature_image_url: null });
    h.page = [{ id: '70000104' }];
    h.images['70000104'] = imgs('70000104', 2);

    const out = await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.property_images.map((r) => r.property_id)).toEqual(['released-1', 'released-1']);
    expect(tables.property_images.every((r) => /-wm\.jpg$/.test(r.storage_key))).toBe(true);
    expect(tables.properties[0].feature_image_url).toBe('https://media.test/habitamia/70000104/foto1-wm.jpg');
    expect(out).toMatchObject({ updated: 1, photosBackfilled: 1 });
  });

  it('a listing that already has photos is not re-downloaded', async () => {
    const tables = seed();
    const row = listingRow(SRC, '70000105');
    tables.properties.push({ ...row, id: 'has-photo', source_hash: 'older', is_delisted: false, feature_image_url: 'https://media.test/x-wm.jpg' });
    h.page = [{ id: '70000105' }];
    h.images['70000105'] = imgs('70000105', 2);

    await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.property_images).toEqual([]);
    expect(h.stamped).toBe(0);
  });
});

describe('storeStampedImage with the REAL stamp (sharp + mascot)', () => {
  it('writes a webp of the same size with the mascot composited in', async () => {
    h.realStamp = true;
    const src = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 40, g: 90, b: 140 } } }).jpeg().toBuffer();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(src, { status: 200, headers: { 'content-type': 'image/jpeg' } })));

    const r = await storeStampedImage('https://agency.test/a/photo.jpg', 'remax_py/123/photo.jpg');

    expect(r).toMatchObject({ ok: true, key: 'remax_py/123/photo-wm.jpg', contentType: 'image/webp', reused: false });
    const out = h.store.get('remax_py/123/photo-wm.jpg').bytes;
    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 800, height: 600 });
    // the centre (where the mascot sits) differs from the flat source colour
    const plain = await sharp(src).extract({ left: 300, top: 200, width: 200, height: 200 }).raw().toBuffer();
    const stamped = await sharp(out).extract({ left: 300, top: 200, width: 200, height: 200 }).removeAlpha().raw().toBuffer();
    let diff = 0; for (let i = 0; i < plain.length; i++) diff += Math.abs(plain[i] - stamped[i]);
    expect(diff / plain.length).toBeGreaterThan(2);
  });

  it('stampedKey only touches the file name', () => {
    expect(stampedKey('remax_py/1/a.jpg')).toBe('remax_py/1/a-wm.jpg');
    expect(stampedKey('site.x/1/photo')).toBe('site.x/1/photo-wm');
  });
});
