// A scraper hit its cost limit (lib/costBreaker.js): PAUSE it in its country's DB for the rest of
// the day — config.cost_guard.until = now + config.cost_pause_hours (default 20) — and email the
// team once. It is NOT switched off (cron_enabled stays as it is): every run before `until` stops
// at once, the next daily run after it goes on as normal (owner, 2026-12-01: never go dead).
// Server only.
import 'server-only';
import { sendTeamAlertEmail } from './email';

export async function costLimitHit({ db, country, source, reason, usage, send = sendTeamAlertEmail }) {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const hours = Number(source.config?.cost_pause_hours) > 0 ? Number(source.config.cost_pause_hours) : 20;
  const until = new Date(now + hours * 3600_000).toISOString();
  let paused = false;
  try {
    const [fresh] = await db.select('scrape_sources', `select=config&key=eq.${encodeURIComponent(source.key)}&limit=1`).catch(() => []);
    const cfg = { ...((fresh && fresh.config) || source.config || {}), cost_guard: { stopped_at: at, until, reason, hour_calls: usage?.hour ?? null, day_calls: usage?.day ?? null } };
    const rows = await db.update('scrape_sources', `key=eq.${encodeURIComponent(source.key)}`, { config: cfg }, { returning: 'representation' });
    paused = Array.isArray(rows) && rows.length > 0;
  } catch (e) { console.error('[cost guard] pause failed', source.key, e?.message || e); }
  console.warn(`[cost guard] ${country}/${source.key}: ${reason} (paused until ${until}: ${paused})`);
  const switchedOff = paused;
  const to = String(process.env.EMAIL_ALERT_TO || 'omar@airosofts.com').split(/[,\s]+/).filter(Boolean);
  const subject = `COST SPIKE — scraper ${source.key} (${String(country).toUpperCase()}) paused until its next daily run`;
  const text = `${reason}.\n\nScraper: ${source.key} (${source.name || source.adapter || ''})\nCountry: ${String(country).toUpperCase()}\nPaid Google calls: ${usage?.hour ?? '?'} in the last hour, ${usage?.day ?? '?'} in the last 24 hours.\nPaused until: ${switchedOff ? until : 'NOT PAUSED — check it now'}\n\nIt runs again automatically at its next daily run after that. To stop it for good, switch it off on the admin Scrapers page.`;
  const html = `<p><b>${reason}.</b></p><p>Scraper: <b>${source.key}</b><br>Country: ${String(country).toUpperCase()}<br>Paid Google calls: ${usage?.hour ?? '?'} in the last hour, ${usage?.day ?? '?'} in the last 24 hours.<br>Paused until: ${switchedOff ? until : '<b>NOT PAUSED — check it now</b>'}</p><p>It runs again automatically at its next daily run after that. To stop it for good, switch it off on the admin Scrapers page.</p>`;
  const res = await send({ country, to, subject, html, text }).catch((e) => ({ ok: false, error: e?.message }));
  if (!res?.ok) console.error('[cost guard] alert email failed', res?.error);
  return { switchedOff, emailed: !!res?.ok };
}
