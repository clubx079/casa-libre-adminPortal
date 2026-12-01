// In-run cost circuit breaker for Casa Libre scrapes (parity with DeelMap's).
// Checked once per listing inside the scrape loop, it aborts a run for any of
// three reasons — bounding a run's Google Vision spend even if the source_hash
// dedup somehow stops skipping:
//
//   1. RUNAWAY CAP — once more than CASALIBRE_MAX_VISION_IMAGES_PER_RUN images
//      (default 2500) have been sent to Vision this run (the paid path), abort.
//   2. KILL SWITCH — if the source's scrape_sources.cron_enabled has been flipped
//      to false mid-run (by this breaker, the hourly usage monitor or a person), abort
//      within ~60s (throttled re-read).
//   3. COST LIMIT (2026-12-01, lib/costBudgetCore.js) — at the same throttled read, the
//      source's billable calls in its own country's api_usage_log over the last hour /
//      24 h; over a limit → abort, and onKill(reason) PAUSES the source for the rest of the
//      day (config.cost_guard.until, lib/costGuardAlert.js) + alerts the team. It is NOT
//      switched off: the next daily run after the pause starts it again. All 5 countries.
//   4. PAUSED — while config.cost_guard.until is in the future, a run stops at once.
//
// Normal server runtime (not a workflow script) → Date.now() is available.
// `selectFn` (and onKill) are injected (scrape.js passes its country db) so this module is
// dependency-free and unit-testable with fakes.
import { budgetLimits, budgetState, budgetReason, usageQuery } from './costBudgetCore.js';

const MAX_IMAGES = Math.max(200, Number(process.env.CASALIBRE_MAX_VISION_IMAGES_PER_RUN || 2500));
const KILL_TTL_MS = 60_000;

export function makeCostBreaker(sourceKey, selectFn, { onKill = null, now = () => Date.now(), limits = budgetLimits() } = {}) {
  let images = 0;
  let killed = null;
  let modeAt = 0;
  let disabled = false;
  let over = null;
  let pausedUntil = null;

  return {
    recordImages(n) { images += Math.max(0, Number(n) || 0); },
    imagesScreened() { return images; },
    maxImages: MAX_IMAGES,
    limits,

    // Returns a reason string to abort the run, or null to continue.
    async shouldAbort() {
      if (killed) return killed;
      if (images >= MAX_IMAGES) {
        killed = `circuit breaker: ${images} images sent to Vision this run (cap ${MAX_IMAGES}) — aborting to bound cost`;
        return killed;
      }
      const t = now();
      if (selectFn && t - modeAt > KILL_TTL_MS) {
        modeAt = t;
        try {
          const rows = await selectFn('scrape_sources', `select=cron_enabled,config&key=eq.${encodeURIComponent(sourceKey)}`);
          disabled = !!(rows && rows[0] && rows[0].cron_enabled === false);
          const until = Date.parse((rows && rows[0] && rows[0].config && rows[0].config.cost_guard && rows[0].config.cost_guard.until) || '');
          if (Number.isFinite(until) && until > t) pausedUntil = new Date(until).toISOString();
        } catch { /* transient read error → don't abort on it */ }
        if (!disabled) {
          try {
            const usage = await selectFn('api_usage_log', usageQuery(sourceKey, new Date(t - 86_400_000).toISOString()));
            const st = budgetState(Array.isArray(usage) ? usage : [], t, limits);
            if (st.over) over = st;
          } catch { /* usage table missing / transient → no budget decision */ }
        }
      }
      if (pausedUntil) {   // already paused today: just stop (no second pause, no second email)
        killed = `paused by the cost limit until ${pausedUntil} — runs again automatically after that`;
        return killed;
      }
      if (over) {
        killed = budgetReason(sourceKey, over, limits);
        if (onKill) { try { await onKill(killed, over); } catch { /* the run still stops */ } }
        return killed;
      }
      if (disabled) {
        killed = `kill switch: scrape_sources.cron_enabled=false for "${sourceKey}" — aborting run`;
        return killed;
      }
      return null;
    },
  };
}
