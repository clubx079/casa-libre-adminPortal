import { test } from 'vitest';
import assert from 'node:assert/strict';
import { budgetState, budgetLimits, usageQuery } from '../lib/costBudgetCore.js';
import { makeCostBreaker } from '../lib/costBreaker.js';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const L = { perHour: 1000, perDay: 5000 };

test('limits default to 3000 / hour and 15000 / day, and can be set by env', () => {
  assert.deepEqual(budgetLimits({}), { perHour: 3000, perDay: 15000 });
  assert.deepEqual(budgetLimits({ CASALIBRE_SPIKE_CALLS_PER_HOUR: '2000', CASALIBRE_SPIKE_CALLS_PER_DAY: 'x' }), { perHour: 2000, perDay: 15000 });
});

test('counts the last hour and the last 24 hours; older rows are ignored', () => {
  const st = budgetState([{ calls: 600, created_at: ago(10) }, { calls: 500, created_at: ago(50) }, { calls: 3000, created_at: ago(300) }, { calls: 9999, created_at: ago(60 * 25) }], NOW, L);
  assert.deepEqual(st, { hour: 1100, day: 4100, over: 'hour' });
  assert.equal(budgetState([{ calls: 900, created_at: ago(5) }, { calls: 4200, created_at: ago(120) }], NOW, L).over, 'day');
  assert.equal(budgetState([{ calls: 999, created_at: ago(5) }], NOW, L).over, null);
});

test('the usage query asks only for this source and paid Google APIs', () => {
  const q = usageQuery('remax_bo', ago(1440));
  assert.match(q, /source=eq\.remax_bo/);
  assert.match(q, /api=in\.\(vision,places,geocoding\)/);
});

const fakeSelect = ({ cronEnabled = true, usage = [] } = {}) => async (table) => (table === 'scrape_sources' ? [{ cron_enabled: cronEnabled }] : usage);

test('over the hourly limit → the run stops and the source is switched off once', async () => {
  const kills = [];
  const b = makeCostBreaker('remax_bo', fakeSelect({ usage: [{ calls: 1200, created_at: ago(20) }] }), { onKill: async (r, st) => kills.push([r, st.hour]), now: () => NOW, limits: L });
  const r1 = await b.shouldAbort();
  assert.match(r1, /cost limit: "remax_bo" used 1200 paid Google calls in the last hour \(limit 1000\) — run stopped, scraper paused/);
  assert.equal(await b.shouldAbort(), r1);
  assert.equal(kills.length, 1);
  assert.equal(kills[0][1], 1200);
});

test('under the limits → the run goes on; a switched-off source still stops (kill switch)', async () => {
  const ok = makeCostBreaker('c21_py', fakeSelect({ usage: [{ calls: 100, created_at: ago(5) }] }), { now: () => NOW, limits: L });
  assert.equal(await ok.shouldAbort(), null);
  const off = makeCostBreaker('c21_py', fakeSelect({ cronEnabled: false }), { now: () => NOW, limits: L });
  assert.match(await off.shouldAbort(), /kill switch/);
});

test('a usage read error never stops a run by itself', async () => {
  const b = makeCostBreaker('x', async (t) => { if (t === 'api_usage_log') throw new Error('down'); return [{ cron_enabled: true }]; }, { now: () => NOW, limits: L });
  assert.equal(await b.shouldAbort(), null);
});

test('paused by the cost limit: runs stop at once until the pause ends, then go on (never dead)', async () => {
  const sel = (until) => async (t) => (t === 'scrape_sources' ? [{ cron_enabled: true, config: { cost_guard: { until } } }] : []);
  const paused = makeCostBreaker('remax_py', sel(new Date(NOW + 3600_000).toISOString()), { now: () => NOW, limits: L });
  assert.match(await paused.shouldAbort(), /paused by the cost limit until/);
  const after = makeCostBreaker('remax_py', sel(new Date(NOW - 60_000).toISOString()), { now: () => NOW, limits: L });
  assert.equal(await after.shouldAbort(), null);
});
