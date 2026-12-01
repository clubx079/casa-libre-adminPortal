// POST/GET /api/cron/scrape-all — the daily scrape for ALL countries in one scheduled call
// (2026-12-01: Bolivia, Uruguay, Venezuela and El Salvador had no scheduled scrape at all —
// only Paraguay's per-source jobs existed). For each country it runs, one after another, every
// source with cron_enabled=true AND is_active=true AND not config.cron_paused, skipping any
// source that already ran in the last 20 hours (so Paraguay's own per-source jobs don't run twice).
// Answers at once (202); each source's result is in scrape_runs. ?wait=1 waits; ?countries=bo,uy
// limits it; ?force=1 ignores the 20-hour skip. Auth: Bearer CRON_SECRET.
import { NextResponse } from 'next/server';
import { dbFor } from '@/lib/db';
import { runScrape } from '@/lib/scrape';

export const runtime = 'nodejs';
export const maxDuration = 300;

const ALL = ['py', 'bo', 'uy', 've', 'sv'];
const RECENT_MS = 20 * 3600_000;

async function handle(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!process.env.CRON_SECRET || token !== process.env.CRON_SECRET) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const url = new URL(req.url);
  const only = (url.searchParams.get('countries') || '').toLowerCase().split(',').map((s) => s.trim()).filter((c) => ALL.includes(c));
  const countries = only.length ? only : ALL;
  const force = url.searchParams.get('force') === '1';

  const plan = {};
  for (const cc of countries) {
    try {
      const rows = await dbFor(cc).select('scrape_sources', 'select=key,config,last_run_at&cron_enabled=eq.true&is_active=eq.true&order=key.asc');
      plan[cc] = rows
        .filter((s) => !(s.config && s.config.cron_paused))
        .filter((s) => !(Date.parse((s.config && s.config.cost_guard && s.config.cost_guard.until) || '') > Date.now()))   // paused by the cost limit today
        .filter((s) => force || !s.last_run_at || Date.now() - Date.parse(s.last_run_at) > RECENT_MS)
        .map((s) => s.key);
    } catch (e) { plan[cc] = { error: String(e?.message || e).slice(0, 160) }; }
  }

  // countries side by side, each country's sources one after another
  const runCountry = async (cc) => {
    const out = [];
    for (const key of Array.isArray(plan[cc]) ? plan[cc] : []) {
      try { const r = await runScrape({ sourceKey: key, filters: {}, trigger: 'cron', country: cc }); out.push({ source: key, status: r.status, inserted: r.inserted, message: r.message || null }); }
      catch (e) { out.push({ source: key, error: String(e?.message || e).slice(0, 200) }); }
    }
    return [cc, out];
  };
  const all = Promise.all(countries.map(runCountry)).then((r) => Object.fromEntries(r));
  if (url.searchParams.get('wait') === '1') return NextResponse.json({ ok: true, results: await all });
  all.catch((e) => console.error('[cron scrape-all]', e));
  return NextResponse.json({ ok: true, started: plan }, { status: 202 });
}

export const POST = handle;
export const GET = handle;
