// Scrape orchestrator as a CONTROLLABLE, PERSISTED job.
// The job runs in the background (server), writing progress to scrape_runs so a
// refreshing browser can reconnect. It polls its own `control` flag each item to
// support pause / resume / stop.
import 'server-only';
import crypto from 'crypto';
import { dbFor } from './db';
import { activeCountry } from './adminCountry';
import * as b2 from './b2';
import { isLandType } from './land';
import { classifyPropertyType } from './aiClassify';
import { getUsdRate } from './fx';
import { currencyFor } from './currency';
import { normalizeZone, dedupeKey, isDuplicate, isSameListing, validateListing, quarantine } from './ingest';
import { looseFor, splitReasons, persistedPriceUsd, publishWithoutPhotos } from './unverified';
import { screenPropertyImages } from './imageScreen';
import { removeWatermark } from './watermarkRemover';
import { makeCostBreaker } from './costBreaker';
import { costLimitHit } from './costGuardAlert';
import { stampWatermark } from './watermark';
import remax from './adapters/remax';
import century21 from './adapters/century21';
import raices from './adapters/raices';
import inmob123 from './adapters/inmob123';
import onbienesraices from './adapters/onbienesraices';
import aurora from './adapters/aurora';
import wploteamiento from './adapters/wploteamiento';
import houzez from './adapters/houzez';
import habitamia from './adapters/habitamia';
import wasi from './adapters/wasi';
import siteAdapters from './adapters/sites/index.js';
import infocasas from './adapters/infocasas';
import skyone from './adapters/skyone';
import remaxbo from './adapters/remaxbo';
import remaxuy from './adapters/remaxuy';
import remaxsv from './adapters/remaxsv';
import xitios from './adapters/xitios';
import coldwell from './adapters/coldwell';
import { belongsToCountry } from './inCountry';
import { genShortCode } from './shortcode';
import { pageIsAllKnown } from './scrapePageActivity';
import { isFullPassDue, FULL_PASS_MAX, delistUnseen } from './delisting';

const ADAPTERS = {
  remax_gryphtech: remax,
  century21_symfony: century21,
  raices_html: raices,
  inmob123_html: inmob123,
  onbienesraices_api: onbienesraices,
  aurora_api: aurora,
  wp_loteamiento: wploteamiento,
  houzez_wp: houzez,
  habitamia_html: habitamia,
  wasi_html: wasi,             // any Wasi.co agency site, any country (config: base_url, country, phone_prefix, local_currency)
  infocasas_gql: infocasas,
  skyone_api: skyone,
  remax_bo_api: remaxbo,
  remax_sv_html: remaxsv,
  xitios_html: xitios,
  remax_uy_api: remaxuy,
  coldwell_html: coldwell,
  ...siteAdapters,             // per-agency site adapters (lib/adapters/sites/*.js → 'site_<name>')
};
const PAGE = 50;
const RECENT_MAX = 40;
const FLUSH_MS = 700;
const STALE_MS = 30000; // a running/paused run with no heartbeat in this long = orphaned

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const basename = (u) => u.split('/').pop().split('?')[0];
const nowIso = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Re-exported for convenience/back-compat; see lib/scrapePageActivity.js for
// why the pure logic lives in its own module (unit-testable without pulling
// in the `server-only` guard this file starts with).
export { pageIsAllKnown };

async function getSourceById(db, id) {
  const { select } = db;
  const rows = await select('scrape_sources', `id=eq.${id}&limit=1`);
  if (!rows.length) throw new Error('Source not found');
  return rows[0];
}
export async function getSourceByKey(key, country) {
  const { select } = dbFor(country || activeCountry());
  const rows = await select('scrape_sources', `key=eq.${encodeURIComponent(key)}&limit=1`);
  if (!rows.length) throw new Error(`Unknown source '${key}'`);
  return rows[0];
}

async function readControl(db, runId) {
  const { select } = db;
  const rows = await select('scrape_runs', `id=eq.${runId}&select=control`);
  return rows[0]?.control || 'run';
}

// A run is orphaned if it claims to be running/paused but hasn't heartbeat lately
// (its background job died — e.g. the container restarted).
function runIsStale(run) {
  const hb = run.progress && run.progress.heartbeat;
  const t = hb ? Date.parse(hb) : Date.parse(run.started_at);
  return !t || Date.now() - t > STALE_MS;
}

async function reap(db, id, status = 'failed') {
  const { update } = db;
  await update('scrape_runs', `id=eq.${id}`, { status, finished_at: nowIso() }, { returning: 'minimal' });
}

// The genuinely-alive active run for a source (reaps stale ones). null if none.
export async function getActiveRun(sourceId, country) {
  const db = dbFor(country || activeCountry());
  const { select } = db;
  const rows = await select(
    'scrape_runs',
    `source_id=eq.${sourceId}&status=in.(running,paused)&select=id,status,control,progress,started_at&order=started_at.desc`
  );
  let alive = null;
  for (const r of rows) {
    if (runIsStale(r)) await reap(db, r.id);
    else if (!alive) alive = r;
  }
  return alive;
}

// Set a control flag; if stopping an already-dead run, finalize it directly.
export async function requestControl(runId, control, country) {
  const db = dbFor(country || activeCountry());
  const { select, update } = db;
  await update('scrape_runs', `id=eq.${runId}`, { control }, { returning: 'minimal' });
  if (control === 'stop') {
    const [r] = await select('scrape_runs', `id=eq.${runId}&select=id,status,progress,started_at&limit=1`);
    if (r && (r.status === 'running' || r.status === 'paused') && runIsStale(r)) {
      await reap(db, r.id, 'stopped');
    }
  }
}

// bounded-concurrency map (slow image hosts choke on 30+ parallel downloads)
async function poolMap(items, n, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) { const idx = i++; await fn(items[idx], idx); }
    })
  );
}

async function mirrorImages(db, source, externalId, propertyId, images) {
  const { insert } = db;
  let uploaded = 0;
  const rows = [];
  await poolMap(images, 4, async (img) => {
      // Pre-uploaded (e.g. watermark-cleaned) image — already in B2, just record it.
      if (img.storage_url && img.storage_key) {
        rows.push({
          property_id: propertyId,
          source_url: img.source_url,
          storage_key: img.storage_key,
          storage_url: img.storage_url,
          content_type: 'image/webp',
          bytes: null,
          is_feature: img.is_feature,
          position: img.position,
          uploaded_at: nowIso(),
        });
        uploaded++;
        return;
      }
      const key = `${source.key}/${externalId}/${basename(img.source_url)}`;
      let storage;
      if (await b2.exists(key)) {
        storage = { key, url: b2.storageUrl(key), contentType: null, bytes: null };
      } else {
        const up = await b2.mirror(img.source_url, key);
        if (!up) return;
        storage = up;
        uploaded++;
      }
      rows.push({
        property_id: propertyId,
        source_url: img.source_url,
        storage_key: storage.key,
        storage_url: storage.url,
        content_type: storage.contentType,
        bytes: storage.bytes,
        is_feature: img.is_feature,
        position: img.position,
        uploaded_at: nowIso(),
      });
  });
  if (rows.length) {
    await insert('property_images', rows, { upsert: true, onConflict: 'property_id,source_url', returning: 'minimal' });
  }
  const feature = rows.find((r) => r.is_feature) || rows.sort((a, b) => a.position - b.position)[0];
  return { uploaded, featureUrl: feature?.storage_url || null };
}

// --- Casa Libre logo stamping (new complete listings are branded at capture) ---
const STAMP_LOGO = process.env.STAMP_LOGO !== 'false'; // default on; STAMP_LOGO=false disables
const stampedKey = (key) => { const d = key.lastIndexOf('.'); return d > 0 ? `${key.slice(0, d)}-wm${key.slice(d)}` : `${key}-wm`; };
const alreadyStamped = (key) => /-wm(\.[^.]+)?$/.test(String(key || ''));
async function streamToBuf(body) { const chunks = []; for await (const c of body) chunks.push(c); return Buffer.concat(chunks); }

// Stamp the approved Casa Libre logo onto every image of a marketplace-complete
// listing: read each mirrored/cleaned B2 object, composite the mascot, write a new
// `-wm` copy, and repoint the property_images row. Idempotent (skips `-wm`),
// reversible (original kept). Returns the stamped feature-image URL. On per-image
// failure the original is left in place (an unstamped photo beats no photo).
async function stampListingImages(db, propertyId) {
  const { select, update } = db;
  const rows = await select('property_images', `property_id=eq.${propertyId}&select=id,storage_key,storage_url,is_feature,position`);
  const finalUrl = new Map();
  await poolMap(rows, 4, async (r) => {
    finalUrl.set(r.id, r.storage_url);
    if (!r.storage_key || alreadyStamped(r.storage_key)) return;
    try {
      const obj = await b2.getObject(r.storage_key);
      const buf = await streamToBuf(obj.body);
      const out = await stampWatermark(buf, {}); // approved defaults (mascot 0.72 / 0.22)
      const nk = stampedKey(r.storage_key);
      await b2.put(nk, out, 'image/webp');
      const url = b2.storageUrl(nk);
      await update('property_images', `id=eq.${r.id}`, { storage_key: nk, storage_url: url, content_type: 'image/webp' }, { returning: 'minimal' });
      finalUrl.set(r.id, url);
    } catch { /* leave original image in place on failure */ }
  });
  const feature = rows.find((r) => r.is_feature) || rows.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
  return { featureUrl: feature ? (finalUrl.get(feature.id) || feature.storage_url) : null };
}

// Create the run row up front so the client gets a runId to poll immediately.
// Returns the runId. If a run is already active for the source, returns it.
export async function startRun({ sourceKey, filters = {}, trigger = 'manual', country }) {
  const country_ = country || activeCountry();
  const { insert } = dbFor(country_);
  const source = await getSourceByKey(sourceKey, country_);
  const active = await getActiveRun(source.id, country_); // reaps stale runs, returns a live one or null
  if (active) return { runId: active.id, source, attached: true, country: country_ };

  const [run] = await insert('scrape_runs', [
    {
      source_id: source.id,
      trigger,
      status: 'running',
      control: 'run',
      filters,
      progress: { found: 0, inserted: 0, updated: 0, skipped: 0, images: 0, target: 0, page: 0, recent: [], heartbeat: nowIso() },
    },
  ]);
  return { runId: run.id, source, attached: false, country: country_ };
}

// The background job. Loads the run + source, works, flushes progress, obeys control.
export async function runJob({ runId, country }) {
  const cc = country || activeCountry();
  const db = dbFor(cc);
  const { select, insert, update, remove } = db;
  const [run] = await select('scrape_runs', `id=eq.${runId}&limit=1`);
  if (!run) throw new Error('Run not found');
  const source = await getSourceById(db, run.source_id);
  const adapter = ADAPTERS[source.adapter];
  if (!adapter) throw new Error(`No adapter '${source.adapter}'`);

  const cfg = source.config || {};
  const merged = { ...(source.default_filters || {}), ...(run.filters || {}) };
  // FULL PASS (lib/delisting.js): once a week (config.full_pass_days, default 7) — or when a
  // run asks for it — a cron run reads the source's WHOLE catalog (no page limit, no early
  // stop). Listings it no longer finds are then marked delisted (with safety checks).
  const runStartIso = nowIso();
  // DAILY PACE (2026-12-01, big network catalogues catching up): config.daily_new = at most N NEW
  // listings saved per run. Each run first reads the top of the site (config.head_check, default
  // 100 — the newest listings), then jumps to where the last run stopped (config.cursor) and goes
  // on; the position is saved for the next run (back to 0 at the end of the catalogue). The weekly
  // full pass (delisting) needs a complete read, so it waits while a source is on a daily pace.
  const pace = Math.max(0, Number(cfg.daily_new) || 0);
  const headCheck = pace ? Math.max(0, Number(cfg.head_check ?? 100)) : 0;
  const resumeAt = pace ? Math.max(0, Number(cfg.cursor) || 0) : 0;
  const fullPass = !pace && isFullPassDue({ filters: run.filters, config: cfg, trigger: run.trigger });
  if (fullPass) delete merged.stopWhenKnown;
  const limit = fullPass ? FULL_PASS_MAX : Math.max(1, Number(merged.limit) || 200);
  const pygPerUsd = Number(process.env.PYG_PER_USD) || 7300;
  // Live FX rate for THIS country's currency (guaraníes, bolivianos, pesos; 1 for US$):
  // validation floors, the stored price_usd, and the adapters' local→USD conversion.
  // Paraguay's adapters keep their env/7300 rate exactly as before; elsewhere they used
  // to get the guaraní rate too, which made 22,800 Uruguayan pesos "US$3".
  const cur = currencyFor(cc);
  let fxRate = cc === 'py' ? pygPerUsd : (Number(process.env[`${cur.code}_PER_USD`]) || cur.fallbackRate);
  try { fxRate = (await getUsdRate(cc)) || fxRate; } catch { /* keep fallback */ }
  const adapterRate = cc === 'py' ? pygPerUsd : fxRate;

  const s = { found: 0, inserted: 0, updated: 0, skipped: 0, images: 0, imagesRejected: 0, watermarksRemoved: 0, quarantined: 0, duplicates: 0, target: limit, page: 0 };
  const recent = [];
  const errors = [];
  const pushRecent = (e) => { recent.push(e); if (recent.length > RECENT_MAX) recent.shift(); };

  let lastFlush = 0;
  const flush = async (force = false, statusOverride) => {
    const now = Date.now();
    if (!force && now - lastFlush < FLUSH_MS) return;
    lastFlush = now;
    const patch = {
      progress: { ...s, recent, heartbeat: nowIso() },
      total_found: s.found,
      inserted_count: s.inserted,
      updated_count: s.updated,
      skipped_count: s.skipped,
      images_uploaded: s.images,
    };
    if (statusOverride) patch.status = statusOverride;
    await update('scrape_runs', `id=eq.${runId}`, patch, { returning: 'minimal' });
  };

  // Returns 'run' | 'stop' after handling any pause (blocks while paused).
  const gate = async () => {
    let c = await readControl(db, runId);
    if (c === 'pause') {
      await flush(true, 'paused');
      while ((c = await readControl(db, runId)) === 'pause') {
        await sleep(1500);
        await flush(true, 'paused'); // keep heartbeating so a paused run isn't reaped as stale
      }
      if (c !== 'stop') await flush(true, 'running');
    }
    return c === 'stop' ? 'stop' : 'run';
  };

  let stopped = false;
  let stoppedKnown = false; // reached a page of all-known, unchanged items (stopWhenKnown)
  // in-run cost breaker (runaway cap + mid-run kill switch + hourly/daily cost limit, lib/costBreaker.js).
  // Over the cost limit → switch THIS country's source off and tell the team (lib/costGuardAlert.js).
  const breaker = makeCostBreaker(source.key, select, { onKill: (reason, st) => costLimitHit({ db, country: cc, source, reason, usage: st }) });
  try {
    let skip = Math.max(0, Number(merged.skip) || 0);   // shard resume: cron passes the shard's page cursor
    let total = Infinity;
    let jumped = false;      // daily pace: already jumped from the head check to the saved position
    let paceStopAt = null;   // daily pace: where this run stopped (saved as the next run's position)

    while (s.found < limit && skip < total) {
      if ((await gate()) === 'stop') { stopped = true; break; }
      if (pace && !jumped && skip >= headCheck) { jumped = true; if (resumeAt > skip) skip = resumeAt; }
      const pageStart = skip;

      const top = Math.min(PAGE, limit - s.found);
      const { total: t, items } = await adapter.fetchPage(cfg, merged, skip, top);
      total = t;
      s.target = Math.min(limit, total);
      s.page += 1;
      if (!items.length) break;
      skip += items.length;
      s.found += items.length;
      pushRecent({ kind: 'page', page: s.page, fetched: items.length });
      await flush(true);

      // class filter: 'buildings' (default) | 'land' | 'all'
      const wantClass = ['buildings', 'land', 'all'].includes(merged.class) ? merged.class : 'buildings';
      const mapped = items
        .map((c) => adapter.mapListing(c, { source, baseUrl: source.base_url, config: cfg, pygPerUsd: adapterRate }))
        .filter((m) => {
          if (!m.external_id) return false;
          // Listings the team deleted on purpose (e.g. a wrong pin) never come back:
          // scrape_sources.config.blocked_external_ids = ['30', …]
          if ((cfg.blocked_external_ids || []).map(String).includes(String(m.external_id))) return false;
          if (wantClass === 'all') return true;
          const land = isLandType(m.row.property_type);
          return wantClass === 'land' ? land : !land;
        });
      const inList = mapped.map((m) => `"${String(m.external_id).replace(/"/g, '')}"`).join(',');
      const existing = inList
        ? await select('properties', `select=id,external_id,source_hash,price,feature_image_url,is_delisted&source_id=eq.${source.id}&external_id=in.(${encodeURIComponent(inList)})`)
        : [];
      const byExt = new Map(existing.map((e) => [e.external_id, e]));

      // Counts non-"plain skip" outcomes for this page (inserts, updates,
      // quarantines, duplicates, errors) — feeds the `stopWhenKnown` decision
      // once the inner loop finishes (see pageIsAllKnown above).
      let pageActivity = 0;

      for (const m of mapped) {
        if (pace && s.inserted >= pace) { paceStopAt = pageStart; break; }   // today's new listings saved
        if ((await gate()) === 'stop') { stopped = true; break; }
        const cbAbort = await breaker.shouldAbort();
        if (cbAbort) { stopped = true; s.message = cbAbort; console.warn(`[SCRAPE] ${source.key}: ${cbAbort}`); pushRecent({ kind: 'earlystop', reason: cbAbort }); break; }
        try {
          const hash = sha(m.hashInput);
          let prev = byExt.get(m.external_id);
          const ts = nowIso();
          let propertyId;
          let action;

          // Each country's scrapers keep only that country: a listing located elsewhere is
          // dropped here, before any AI or image work, and is never saved.
          const place = belongsToCountry(m.row, cc);
          if (!place.ok) {
            if (prev) await update('properties', `id=eq.${prev.id}`, { last_seen_at: ts }, { returning: 'minimal' }).catch(() => {});
            s.skipped++;
            pushRecent({ kind: 'item', action: 'skip', id: m.external_id, title: m.row.address, reasons: [place.reason] });
            await flush();
            continue;
          }

          // Already saved and unchanged at the source → only mark it seen (and re-list it if it
          // had been delisted). Same outcome as the unchanged branch further down, decided BEFORE
          // the AI type call: that answer was thrown away for unchanged listings, and it was
          // ~15,000 Groq calls in 14 days for 3 new listings (2026-12-01).
          if (prev && prev.source_hash === hash) {
            await update('properties', `id=eq.${prev.id}`, { last_seen_at: ts, last_scraped_at: ts, ...relist(prev) }, { returning: 'minimal' });
            s.skipped++;
            pushRecent({ kind: 'item', action: 'skip', id: m.external_id, title: m.row.address, price: m.row.price, currency: m.row.currency, images: 0 });
            await flush();
            continue;
          }

          // AI classifies the property into an internal type (new or changed listings only); on any failure
          // (Groq outage, rate-limit, timeout) it returns null and we keep the
          // source's own type — never let classification break a scrape run.
          try {
            const aiType = await classifyPropertyType(m.row);
            if (aiType) m.row.property_type = aiType;
          } catch { /* never break a scrape run over classification */ }

          // #13 Zone taxonomy — clean marketing text, resolve a canonical zone.
          const zone = normalizeZone(m.row);
          m.row.neighborhood = zone.neighborhood;
          m.row.city = zone.city;
          m.row.zone_canonical = zone.zone_canonical;

          // #4 De-dup signature (zone + type + area/price/beds buckets).
          const dk = dedupeKey(m.row, zone.zone_canonical);
          m.row.dedupe_key = dk;

          // #2 Source-side validation — hold suspect records for review instead
          // of polluting `properties` (mirrors the buyer completeness gate).
          const v = validateListing(m.row, fxRate, cc);
          // Looser rule (lib/unverified.js): when the only problems are fields we couldn't
          // verify (price, built area, bedrooms, bathrooms, parking), the listing goes
          // live and the buyer site shows "Contact seller for …" for those fields.
          const unv = v.ok ? { blocking: [], unverified: [] } : splitReasons(v.reasons);
          if (!v.ok && !(looseFor(cc) && unv.blocking.length === 0)) {
            // still listed at the source → seen (never delisted for failing our checks)
            if (prev) await update('properties', `id=eq.${prev.id}`, { last_seen_at: ts }, { returning: 'minimal' }).catch(() => {});
            await quarantine({ sourceId: source.id, externalId: m.external_id, row: m.row, reasons: v.reasons, dedupeKey: dk, db });
            s.quarantined++;
            pageActivity++;
            pushRecent({ kind: 'item', action: 'quarantine', id: m.external_id, title: m.row.address, reasons: v.reasons });
            await flush();
            continue;
          }

          // Not in this page's snapshot — look again before treating it as new: an
          // overlapping job on this source may have inserted it since the snapshot.
          if (!prev) {
            const [fresh] = await select('properties', `select=id,external_id,source_hash,price,feature_image_url,is_delisted&source_id=eq.${source.id}&external_id=eq.${encodeURIComponent(m.external_id)}&limit=1`);
            if (fresh) { prev = fresh; byExt.set(m.external_id, fresh); }
          }

          // #4 Cross-source duplicate — a NEW external that collides with an
          // already-active listing (any source) is held, not inserted. Its own
          // row (same source + external) never counts as the duplicate.
          if (!prev && (dk || m.row.raw_data?.same_as)) {
            const dupOf = (await isSameListing(m.row.raw_data?.same_as, db, { sourceId: source.id }))
              || (dk ? await isDuplicate(dk, db, { sourceId: source.id, externalId: m.external_id }) : null);
            if (dupOf) {
              await quarantine({ sourceId: source.id, externalId: m.external_id, row: m.row, reasons: ['duplicate'], dedupeKey: dk, duplicateOf: dupOf, db });
              s.duplicates++;
              pageActivity++;
              pushRecent({ kind: 'item', action: 'duplicate', id: m.external_id, title: m.row.address, duplicate_of: dupOf });
              await flush();
              continue;
            }
          }

          // Reaching here means the listing PASSED validateListing (the buyer
          // completeness gate) and isn't a duplicate → it's marketplace-visible.
          // Flag it + persist the normalized USD price so the buyer portal's
          // server-side search (which filters is_complete) shows it immediately.
          // dualPrice only understands USD & PYG; any other currency (BOB, UYU, …)
          // it wrongly treats as USD. For those, trust the adapter's own USD figure
          // (derived from the listing's USD price) when it set one. PY (USD/PYG) is
          // byte-identical to before.
          // A price we couldn't verify gets no price_usd (search price filters skip it).
          const priceUsd = persistedPriceUsd(m.row, fxRate, unv.unverified, cc);
          if (!prev) {
            const [ins] = await insert('properties', [
              // short_code is the compact WhatsApp share slug (/s/<code>). PY-only:
              // the column exists on the PY DB, and stamping it here means scraped
              // listings get the short link on insert just like user-published ones.
              { ...m.row, is_complete: true, price_usd: priceUsd, source_hash: hash, first_scraped_at: ts, last_scraped_at: ts, last_seen_at: ts, is_delisted: false,
                ...(cc === 'py' ? { short_code: genShortCode() } : {}) },
            ]);
            propertyId = ins.id; s.inserted++; action = 'insert'; pageActivity++;
            // Known from here on: a second sighting in this page updates/skips it.
            byExt.set(m.external_id, { id: ins.id, external_id: m.external_id, source_hash: hash, price: m.row.price });
          } else if (prev.source_hash !== hash) {
            const patch = { ...m.row, is_complete: true, price_usd: priceUsd, source_hash: hash, last_scraped_at: ts, last_seen_at: ts, is_delisted: false };
            if (prev.price != null && Number(prev.price) !== Number(m.row.price)) {
              patch.previous_price = prev.price; patch.price_changed_at = ts;
            }
            await update('properties', `id=eq.${prev.id}`, patch, { returning: 'minimal' });
            byExt.set(m.external_id, { ...prev, source_hash: hash, price: m.row.price });
            propertyId = prev.id; s.updated++; action = 'update'; pageActivity++;
          } else {
            await update('properties', `id=eq.${prev.id}`, { last_seen_at: ts, last_scraped_at: ts, ...relist(prev) }, { returning: 'minimal' });
            s.skipped++;
            pushRecent({ kind: 'item', action: 'skip', id: m.external_id, title: m.row.address, price: m.row.price, currency: m.row.currency, images: 0 });
            await flush();
            continue;
          }

          // A listing that previously failed validation (e.g. no_contact) and now
          // passes has just been inserted/updated into `properties` — clear its
          // stale quarantine row so the review queue reflects the rescue.
          remove('ingest_quarantine', `source_id=eq.${source.id}&external_id=eq.${encodeURIComponent(m.external_id)}`).catch(() => {});

          // #28 AI image screening — Google Vision drops logos/maps/branded/
          // watermarked/people/other non-property images; only genuine property
          // photos are mirrored. Degrades gracefully without GOOGLE_VISION_API_KEY.
          let imgUploaded = 0;
          let featureUrl = null;
          let screened = [];
          // A listing already in our database: its photos are NEVER looked at again (no Vision,
          // no download, no comparison) — only the listing's data is refreshed. Photos are
          // checked once, when the listing is first saved.
          if (prev) {
            s.imagesSkipped = (s.imagesSkipped || 0) + m.images.length;
            pushRecent({ kind: 'item', action, id: m.external_id, title: m.row.address, price: m.row.price, currency: m.row.currency, images: 0 });
            await flush();
            continue;
          }
          const photos = m.images;
          if (photos.length) {
            if (cfg.skip_image_screen) {
              // Trusted source (config flag) — curated portal with clean, un-watermarked
              // property photos (e.g. InfoCasas). Skip the slow Google Vision screening
              // + LaMa watermark-removal path and mirror all images directly. This is the
              // dominant cost per listing, so skipping it makes bulk backfill viable.
              screened = photos;
            } else {
              // config.vision_off: photos clean at the source (RE/MAX /Large/, Century 21) → only the free
              // checks, no paid Vision call and no watermark step. Coldwell / RE/MAX SV keep Vision.
              if (!cfg.vision_off) breaker.recordImages(photos.length); // Vision billed for these images (runaway-cap accounting)
              const { kept, branded, rejected } = await screenPropertyImages(photos.map((i) => i.source_url), source.key, cc, { vision: !cfg.vision_off });
              const keptSet = new Set(kept);
              const brandedSet = new Set(branded);
              // Clean watermarked property photos (keep the photo, drop the mark);
              // if cleaning fails, keep the original rather than lose a real photo.
              for (const img of photos) {
                if (keptSet.has(img.source_url)) { screened.push(img); continue; }
                if (brandedSet.has(img.source_url)) {
                  const cleanKey = `${source.key}/${m.external_id}/clean-${basename(img.source_url)}.webp`;
                  const cleaned = await removeWatermark(img.source_url, cleanKey, source.key, cc);
                  if (cleaned) { s.watermarksRemoved = (s.watermarksRemoved || 0) + 1; screened.push({ ...img, storage_key: cleaned.key, storage_url: cleaned.url }); }
                  else s.imagesRejected = (s.imagesRejected || 0) + 1; // can't clean → DROP (never show competitor branding on the site)
                }
                // rejected → dropped
              }
              if (rejected.length) {
                s.imagesRejected = (s.imagesRejected || 0) + rejected.length;
                pushRecent({ kind: 'item', action: 'img_screen', id: m.external_id, rejected: rejected.length, cleaned: branded.length, kept: keptSet.size, reasons: [...new Set(rejected.map((r) => r.reason))] });
              }
            }
            if (screened.length) {
              const r = await mirrorImages(db, source, m.external_id, propertyId, screened);
              imgUploaded = r.uploaded; s.images += r.uploaded; featureUrl = r.featureUrl;
              // Brand this marketplace-complete listing's images with the Casa Libre
              // logo at capture (so new deals need no backfill). Uses the stamped
              // feature URL for feature_image_url below.
              if (STAMP_LOGO) {
                try { const st = await stampListingImages(db, propertyId); if (st.featureUrl) featureUrl = st.featureUrl; }
                catch (e) { pushRecent({ kind: 'item', action: 'stamp_error', id: m.external_id, error: String(e.message || e) }); }
              }
            }
          }
          // image_status: none (no source imgs) | rejected (AI dropped all) |
          //               broken (kept some but none mirrored) | ok
          let imgStat;
          if (!m.images.length) imgStat = 'none';
          else if (!screened.length) imgStat = 'rejected';
          else imgStat = featureUrl ? 'ok' : 'broken';
          const imgPatch = { image_status: imgStat };
          if (featureUrl) imgPatch.feature_image_url = featureUrl;
          await update('properties', `id=eq.${propertyId}`, imgPatch, { returning: 'minimal' });
          // No photo at all. Since Nov 17 2026 (lib/unverified.publishWithoutPhotos) it
          // stays live — it already passed every other check above (contact, location,
          // country, duplicates) — and the website shows the "Todavía no tengo foto"
          // mascot placeholder. With PUBLISH_WITHOUT_PHOTOS=0 it is switched off and held
          // in Quarantine as "No images" as before (a listing that kept a photo from an
          // earlier scrape stays). A later scrape that finds photos sets it live again.
          if (!featureUrl && publishWithoutPhotos()) {
            s.noImagesLive = (s.noImagesLive || 0) + 1;
          } else if (!featureUrl) {
            const [cur] = await select('properties', `select=feature_image_url&id=eq.${propertyId}`);
            if (!cur?.feature_image_url) {
              await update('properties', `id=eq.${propertyId}`, { admin_status: 'inactive' }, { returning: 'minimal' });
              await quarantine({ sourceId: source.id, externalId: m.external_id, row: m.row, reasons: ['no_images'], dedupeKey: m.row.dedupe_key, db });
              s.noImages = (s.noImages || 0) + 1;
              action = 'no_images';
            }
          }
          pushRecent({ kind: 'item', action, id: m.external_id, title: m.row.address, price: m.row.price, currency: m.row.currency, images: imgUploaded });
          await flush();
        } catch (e) {
          errors.push({ external_id: m.external_id, error: String(e.message || e) });
          pageActivity++;
          pushRecent({ kind: 'item', action: 'error', id: m.external_id, title: m.row?.address, error: String(e.message || e) });
        }
      }
      if (stopped || paceStopAt != null) break;

      // Incremental refresh optimizer: once a whole page of already-known,
      // unchanged listings is hit, the newest-first tail is fully caught up —
      // stop early instead of continuing to scan known territory. The run
      // still finalizes as 'success' (see finalStatus below), not 'stopped'.
      if (merged.stopWhenKnown && pageIsAllKnown(mapped.length, pageActivity)) {
        stoppedKnown = true;
        pushRecent({ kind: 'earlystop', page: s.page });
        break;
      }
    }

    // Daily pace: remember where to go on tomorrow (the start of the page it stopped in — the known
    // listings there are skipped quickly), or start over once the whole catalogue has been read.
    if (pace) {
      const next = paceStopAt != null ? paceStopAt : (skip >= total ? 0 : skip);
      s.paceCursor = next;
      try {
        const [fresh] = await select('scrape_sources', `select=config&id=eq.${source.id}&limit=1`);
        await update('scrape_sources', `id=eq.${source.id}`, { config: { ...((fresh && fresh.config) || cfg), cursor: next, cursor_at: nowIso() } }, { returning: 'minimal' });
      } catch { /* the next run just starts from the last saved position */ }
      if (paceStopAt != null) pushRecent({ kind: 'earlystop', reason: `daily limit: ${pace} new listings saved — goes on from position ${next} next run` });
    }

    // A full pass that read the whole catalog → mark what the source no longer lists.
    if (fullPass) {
      const reachedEnd = !stopped && !stoppedKnown && s.found < limit;
      const d = await delistUnseen({ db, source, runStartIso, reachedEnd, found: s.found }).catch((e) => ({ skipped: `delisting failed: ${String(e.message || e).slice(0, 160)}` }));
      s.fullPass = true;
      s.delisted = d.delisted || 0;
      if (d.skipped) s.delistSkipped = d.skipped;
      pushRecent({ kind: 'full_pass', delisted: s.delisted, skipped: d.skipped || null });
    }

    const finalStatus = stopped ? 'stopped' : errors.length ? 'partial' : 'success';
    pushRecent({ kind: 'done', status: finalStatus });
    await update('scrape_runs', `id=eq.${runId}`, {
      status: finalStatus,
      control: 'run',
      progress: { ...s, recent },
      total_found: s.found, inserted_count: s.inserted, updated_count: s.updated,
      skipped_count: s.skipped, images_uploaded: s.images,
      errors: errors.slice(0, 50), finished_at: nowIso(),
    }, { returning: 'minimal' });
    await update('scrape_sources', `id=eq.${source.id}`, { last_run_at: nowIso(), last_run_status: finalStatus }, { returning: 'minimal' });
    return { runId, status: finalStatus, stoppedKnown, ...s, errors };
  } catch (e) {
    errors.push({ fatal: String(e.message || e) });
    await update('scrape_runs', `id=eq.${runId}`, {
      status: 'failed', progress: { ...s, recent }, errors: errors.slice(0, 50), finished_at: nowIso(),
    }, { returning: 'minimal' });
    throw e;
  }
}

// Back on the source after a full pass delisted it (lib/delisting.js) → live again, as long as
// it has a cover photo (one without photos stays held as "No images").
// (With publishWithoutPhotos on, one without photos goes live too — placeholder on the site.)
const relist = (prev) => (prev?.is_delisted ? { is_delisted: false, ...(prev.feature_image_url || publishWithoutPhotos() ? { admin_status: 'active' } : {}) } : {});

// Convenience for cron: start + run to completion in one call.
// If the source already has a live run, its own job is working it — don't start a
// second job on it (two jobs over the same listings each insert what the other
// then sees as new, and it gets held as a duplicate of itself).
export async function runScrape({ sourceKey, filters = {}, trigger = 'cron', country }) {
  const { runId, attached, country: c } = await startRun({ sourceKey, filters, trigger, country });
  if (attached) return { runId, attached: true, status: 'already_running' };
  return runJob({ runId, country: c });
}
