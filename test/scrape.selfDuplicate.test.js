// Regression: on 2026-10-07 Habitamia inserted 56 listings and, the same day,
// held every one of them in quarantine as a "duplicate" whose duplicate_of was
// that listing's OWN new properties row. runJob decides "new vs known" from a
// per-page snapshot (`existing`); a listing that was inserted after that
// snapshot (by an overlapping job on the same source, or earlier on the same
// page) looked new, and isDuplicate's dedupe_key lookup then matched itself.
//
// Drives the real runJob / runScrape / isDuplicate against an in-memory
// PostgREST fake. The adapter, AI classifier and image services are stubbed
// (no listing images, so nothing is mirrored).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ db: null, page: [], onClassify: null, fetchPage: null }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/db', () => ({ dbFor: () => h.db }));
vi.mock('../lib/adminCountry', () => ({ activeCountry: () => 'py' }));
vi.mock('../lib/fx', () => ({ getUsdRate: async () => 7300 }));
// The type step is free keyword rules now (no AI, 2026-12-04); it is still the point where
// an overlapping job can slip its insert in, so the test hooks it here.
vi.mock('../lib/freeType', () => ({
  freePropertyType: (row) => { if (h.onClassify) h.onClassify(row); return null; },
}));
vi.mock('../lib/imageScreen', () => ({ screenPropertyImages: async () => ({ kept: [], branded: [], rejected: [] }) }));
vi.mock('../lib/watermark', () => ({ stampWatermark: async (b) => b }));
vi.mock('../lib/b2', () => ({}));
vi.mock('../lib/costBreaker', () => ({ makeCostBreaker: () => ({ shouldAbort: async () => null, recordImages: () => {} }) }));
vi.mock('../lib/adapters/habitamia', () => ({
  default: {
    fetchPage: (...a) => h.fetchPage(...a),
    mapListing: (c, { source }) => ({ external_id: c.id, row: listingRow(source.id, c.id), images: [], hashInput: c.id }),
  },
}));

import { runJob, runScrape } from '../lib/scrape';
import { isDuplicate, isSameListing, dedupeKey, normalizeZone } from '../lib/ingest';
import { fakeDb } from './fixtures/fakePostgrest.js';

const SRC = 'src-habitamia';

// A complete, valid Paraguay listing (passes validateListing, has a dedupe key).
function listingRow(sourceId, ext) {
  return {
    source_id: sourceId, external_id: ext, origin: 'scraped', address: 'Villa Morra, Asunción',
    price: 150000, currency: 'USD', listing_type: 'sale', bedrooms: 3, bathrooms: 2,
    covered_area: 180, city: 'Asunción', neighborhood: 'Villa Morra', property_type: 'casa',
    contact_phone: '595981000000', admin_status: 'active', status: 'published',
  };
}
const keyOf = (row) => dedupeKey(row, normalizeZone(row).zone_canonical);

function seed() {
  const tables = {
    scrape_sources: [{ id: SRC, key: 'habitamia', adapter: 'habitamia_html', base_url: 'https://habitamia.com', config: {}, default_filters: {} }],
    scrape_runs: [],
    properties: [],
    ingest_quarantine: [],
  };
  h.db = fakeDb(tables);
  return tables;
}
const addRun = (tables, o = {}) => {
  const run = { id: `run-${tables.scrape_runs.length + 1}`, source_id: SRC, status: 'running', control: 'run', filters: {}, progress: { heartbeat: new Date().toISOString() }, started_at: new Date().toISOString(), ...o };
  tables.scrape_runs.push(run);
  return run.id;
};

beforeEach(() => {
  h.page = [];
  h.onClassify = null;
  h.fetchPage = vi.fn(async (cfg, f, skip, top) => ({ total: h.page.length, items: h.page.slice(skip, skip + top) }));
});

describe('a listing is never quarantined as a duplicate of its own row', () => {
  it('the same listing twice in one run: inserted once, then known (not "new")', async () => {
    const tables = seed();
    h.page = [{ id: '52500001' }, { id: '52500001' }];

    const out = await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.properties.filter((p) => p.external_id === '52500001')).toHaveLength(1);
    expect(tables.ingest_quarantine.filter((q) => q.reasons.includes('duplicate'))).toEqual([]);
    expect(out).toMatchObject({ inserted: 1, duplicates: 0, skipped: 1, quarantined: 0 });
  });

  it('a listing an overlapping job inserted after this page was read is updated, not held as its own duplicate', async () => {
    const tables = seed();
    h.page = [{ id: '52500002' }];
    // Another job on this source inserts the listing between this job's page
    // snapshot and its duplicate check (what happened on 2026-10-07).
    h.onClassify = async () => {
      h.onClassify = null;
      const row = listingRow(SRC, '52500002');
      tables.properties.push({ ...row, id: 'prop-other-job', dedupe_key: keyOf(row), is_delisted: false, source_hash: 'older' });
    };

    const out = await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.properties.filter((p) => p.external_id === '52500002')).toHaveLength(1);
    expect(tables.ingest_quarantine.filter((q) => q.reasons.includes('duplicate'))).toEqual([]);
    expect(out).toMatchObject({ inserted: 0, updated: 1, duplicates: 0 });
  });

  it('isDuplicate skips the listing itself but still finds other sources and owner listings', async () => {
    const tables = seed();
    const row = listingRow(SRC, '52500003');
    const dk = keyOf(row);
    const live = { admin_status: 'active', is_delisted: false, dedupe_key: dk };
    tables.properties.push({ id: 'own', source_id: SRC, external_id: '52500003', ...live });
    const self = { sourceId: SRC, externalId: '52500003' };

    expect(await isDuplicate(dk, h.db, self)).toBe(null);

    tables.properties.push({ id: 'owner-listing', source_id: null, external_id: null, ...live });
    expect(await isDuplicate(dk, h.db, self)).toBe('owner-listing');

    tables.properties.splice(1);
    tables.properties.push({ id: 'other-source', source_id: 'src-remax', external_id: '52500003', ...live });
    expect(await isDuplicate(dk, h.db, self)).toBe('other-source');
  });

  it('runScrape does not start a second job on a run that is already live', async () => {
    const tables = seed();
    const live = addRun(tables);

    const out = await runScrape({ sourceKey: 'habitamia', trigger: 'cron', country: 'py' });

    expect(out).toMatchObject({ runId: live, attached: true });
    expect(h.fetchPage).not.toHaveBeenCalled();
    expect(tables.scrape_runs).toHaveLength(1);
  });
});

describe('a listing with no photo (PUBLISH_WITHOUT_PHOTOS, default on)', () => {
  it('goes live without a photo (the site shows the placeholder) and is not quarantined', async () => {
    const tables = seed();
    h.page = [{ id: '52500012' }];   // the stubbed adapter returns no images

    const out = await runJob({ runId: addRun(tables), country: 'py' });

    const [p] = tables.properties.filter((x) => x.external_id === '52500012');
    expect(p.admin_status).toBe('active');
    expect(p.image_status).toBe('none');
    expect(p.feature_image_url ?? null).toBe(null);
    expect(tables.ingest_quarantine).toEqual([]);
    expect(out.noImagesLive).toBe(1);
  });

  it('a duplicate without a photo is still held as a duplicate', async () => {
    const tables = seed();
    const row = listingRow('src-remax', 'other-1');
    tables.properties.push({ ...row, id: 'live-twin', dedupe_key: keyOf(row), is_delisted: false, feature_image_url: 'https://cdn.example/y.webp' });
    h.page = [{ id: '52500013' }];

    await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.properties.filter((x) => x.external_id === '52500013')).toEqual([]);
    expect(tables.ingest_quarantine).toMatchObject([{ external_id: '52500013', reasons: ['duplicate'] }]);
  });
});

describe('a listing with no photo is not published (PUBLISH_WITHOUT_PHOTOS=0)', () => {
  beforeEach(() => { process.env.PUBLISH_WITHOUT_PHOTOS = '0'; return () => { delete process.env.PUBLISH_WITHOUT_PHOTOS; }; });
  it('is switched off and held in Quarantine as "No images"', async () => {
    const tables = seed();
    h.page = [{ id: '52500010' }];   // the stubbed adapter returns no images

    await runJob({ runId: addRun(tables), country: 'py' });

    const [p] = tables.properties.filter((x) => x.external_id === '52500010');
    expect(p.admin_status).toBe('inactive');
    expect(tables.ingest_quarantine).toMatchObject([{ source_id: SRC, external_id: '52500010', reasons: ['no_images'], status: 'pending' }]);
  });

  it('a listing that kept a photo from an earlier scrape stays live', async () => {
    const tables = seed();
    const row = listingRow(SRC, '52500011');
    tables.properties.push({ ...row, id: 'prop-with-photo', dedupe_key: keyOf(row), is_delisted: false, source_hash: 'older', feature_image_url: 'https://cdn.example/x.webp' });
    h.page = [{ id: '52500011' }];

    await runJob({ runId: addRun(tables), country: 'py' });

    expect(tables.properties.find((x) => x.id === 'prop-with-photo').admin_status).toBe('active');
    expect(tables.ingest_quarantine).toEqual([]);
  });
});

it('isSameListing: the same listing already live from ANOTHER source is the original; our own row is not', async () => {
  const db = { select: async () => [{ id: 'p1', source_id: 'srcA' }] };
  expect(await isSameListing('wasi:1', db, { sourceId: 'srcB' })).toBe('p1');
  expect(await isSameListing('wasi:1', db, { sourceId: 'srcA' })).toBe(null);
  expect(await isSameListing(null, db, {})).toBe(null);
});
