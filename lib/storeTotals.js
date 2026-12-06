// Store numbers for Notifications → Allow → "Right now" (owner 2026-12-06: "the downloads are more
// than 200"): App Store + Google Play downloads in the last 12 months, iPhone downloads in this
// country, and Google Play's Active Device Installs (Android phones with the app installed NOW,
// every country). Same sources as Admin → App installs (lib/storeReports.js + lib/appInstalls.js).
// Cached 3 hours in memory; a slow first load never holds the page (timeout → shown next time).
import 'server-only';
import { storeSetup, fetchPlayDaily, fetchAppleDaily } from './storeReports.js';
import { mergeInstalls } from './appInstalls.js';

const TTL = 3 * 3600 * 1000;
let cached = null;   // { at, body }
let running = null;
const settle = async (fn) => { try { return { ok: true, data: await fn() }; } catch (e) { return { ok: false, error: String(e?.message || e).slice(0, 160) } } };

async function load() {
  const setup = storeSetup();
  const [play, apple] = await Promise.all([
    setup.play ? settle(() => fetchPlayDaily({ months: 13 })) : { ok: false, error: 'Google Play not connected' },
    setup.apple ? settle(() => fetchAppleDaily({ days: 365 })) : { ok: false, error: 'App Store not connected' },
  ]);
  const m = mergeInstalls({ play: play.ok ? play.data : {}, apple: apple.ok ? apple.data : {}, days: 365 });
  return {
    ios: apple.ok ? m.total.ios : null,
    android: play.ok ? m.total.android : null,
    iosByTerritory: apple.ok ? m.total.iosByTerritory || {} : {},
    androidActive: play.ok ? m.total.androidActive : null,
    errors: [play.ok ? null : `Google Play: ${play.error}`, apple.ok ? null : `App Store: ${apple.error}`].filter(Boolean),
  };
}

export async function storeTotals({ waitMs = 12_000 } = {}) {
  if (cached && Date.now() - cached.at < TTL) return cached.body;
  if (!running) {
    running = load().then((body) => { cached = { at: Date.now(), body }; return body; }).finally(() => { running = null; });
  }
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), waitMs));
  return (await Promise.race([running.catch(() => null), timeout])) || (cached?.body ?? null);
}
