// Scraper cost budget (2026-12-01): each scraper may spend at most N billable Google calls
// (Vision; Places / Geocoding if ever used) per hour and per day, counted in ITS OWN
// country's api_usage_log. Over either → the run stops and the source is switched off
// (scrape_sources.cron_enabled=false, the kill switch) — lib/costBreaker.js does that, in
// every country. Limits from env: CASALIBRE_SPIKE_CALLS_PER_HOUR (default 3000 ≈ US$4.50) and
// CASALIBRE_SPIKE_CALLS_PER_DAY (default 15000 ≈ US$22.50) — tripled 2026-12-01 so catch-ups stop being killed. Pure — test/costBudget.test.js.
export const BILLABLE = ['vision', 'places', 'geocoding'];
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

export const budgetLimits = (env = process.env) => ({
  perHour: num(env.CASALIBRE_SPIKE_CALLS_PER_HOUR, 3000),
  perDay: num(env.CASALIBRE_SPIKE_CALLS_PER_DAY, 15000),
});

// PostgREST query for one source's billable usage since `sinceIso`
export const usageQuery = (source, sinceIso) =>
  `select=calls,created_at&source=eq.${encodeURIComponent(source)}&api=in.(${BILLABLE.join(',')})&created_at=gte.${encodeURIComponent(sinceIso)}&limit=50000`;

// rows: [{ calls, created_at }] of the last 24 h → { hour, day, over: 'hour' | 'day' | null }
export function budgetState(rows = [], now = Date.now(), { perHour, perDay } = budgetLimits()) {
  const hourAgo = now - 3600_000;
  let hour = 0, day = 0;
  for (const r of rows || []) {
    const c = Number(r?.calls) || 0;
    const at = Date.parse(r?.created_at || 0);
    if (!Number.isFinite(at) || at < now - 86_400_000) continue;
    day += c;
    if (at >= hourAgo) hour += c;
  }
  return { hour, day, over: hour >= perHour ? 'hour' : day >= perDay ? 'day' : null };
}

export const budgetReason = (source, st, limits = budgetLimits()) =>
  `cost limit: "${source}" used ${st.over === 'hour' ? `${st.hour} paid Google calls in the last hour (limit ${limits.perHour})` : `${st.day} paid Google calls in the last 24 hours (limit ${limits.perDay})`} — run stopped, scraper paused until its next daily run`;
