// A scraper hit its cost limit (lib/costBreaker.js): switch it off in ITS country's DB
// (scrape_sources.cron_enabled=false — the kill switch every run and the cron honour; a person
// turns it back on from the Scrapers page) and email the team once. Server only.
import 'server-only';
import { sendTeamAlertEmail } from './email';

export async function costLimitHit({ db, country, source, reason, usage, send = sendTeamAlertEmail }) {
  const at = new Date().toISOString();
  const cfg = { ...(source.config || {}), cost_guard: { stopped_at: at, reason, hour_calls: usage?.hour ?? null, day_calls: usage?.day ?? null } };
  let switchedOff = false;
  try {
    const rows = await db.update('scrape_sources', `key=eq.${encodeURIComponent(source.key)}`, { cron_enabled: false, config: cfg }, { returning: 'representation' });
    switchedOff = Array.isArray(rows) && rows.length > 0;
  } catch (e) { console.error('[cost guard] switch-off failed', source.key, e?.message || e); }
  console.warn(`[cost guard] ${country}/${source.key}: ${reason} (switched off: ${switchedOff})`);
  const to = String(process.env.EMAIL_ALERT_TO || 'omar@airosofts.com').split(/[,\s]+/).filter(Boolean);
  const subject = `COST SPIKE — scraper ${source.key} (${String(country).toUpperCase()}) stopped`;
  const text = `${reason}.\n\nScraper: ${source.key} (${source.name || source.adapter || ''})\nCountry: ${String(country).toUpperCase()}\nPaid Google calls: ${usage?.hour ?? '?'} in the last hour, ${usage?.day ?? '?'} in the last 24 hours.\nSwitched off: ${switchedOff ? 'yes (cron_enabled=false)' : 'NO — check it now'}\n\nTurn it back on from the admin Scrapers page once the cause is understood.`;
  const html = `<p><b>${reason}.</b></p><p>Scraper: <b>${source.key}</b><br>Country: ${String(country).toUpperCase()}<br>Paid Google calls: ${usage?.hour ?? '?'} in the last hour, ${usage?.day ?? '?'} in the last 24 hours.<br>Switched off: ${switchedOff ? 'yes' : '<b>NO — check it now</b>'}</p><p>Turn it back on from the admin Scrapers page once the cause is understood.</p>`;
  const res = await send({ country, to, subject, html, text }).catch((e) => ({ ok: false, error: e?.message }));
  if (!res?.ok) console.error('[cost guard] alert email failed', res?.error);
  return { switchedOff, emailed: !!res?.ok };
}
