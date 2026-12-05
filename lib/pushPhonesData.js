// Admin → Notifications → Allow notifications: every phone with the app in one country and its
// notification state now (lib/pushPhones.js). Read-only.
//   • the app's "opened" pings (PostHog app_opened, by install; last 365 days): platform, app
//     version, account, first / last open; Pakistan = our team's phones
//   • push_tokens (linked for notifications or not) + push_ask_events (every step)
import 'server-only';
import { dbFor } from './db.js';
import { selectAll, selectIn } from './selectAll.js';
import { hogql, posthogConfigured } from './posthogHogql.js';
import { isInternalEmail } from './internalTraffic.js';
import { internalEmails } from './internalAudience.js';
import { buildPhones, phoneTotals } from './pushPhones.js';
import { withOffWords } from './pushAskStats.js';
import { canAccessCountry, DEFAULT_COUNTRY } from './adminCountry.js';

// The countries with their own database (never one that would fall back to Paraguay's and count
// twice) that this admin may see.
export const PUSH_COUNTRIES = ['py', 'bo', 'uy', 've', 'sv'];
export function pushCountries(env = process.env) {
  const def = String(DEFAULT_COUNTRY || 'py').toLowerCase();
  return PUSH_COUNTRIES.filter((cc) => (cc === def || !!env[`AIROBASE_URL_${cc.toUpperCase()}`]) && canAccessCountry(cc));
}

const CC = /^[a-z]{2}$/;
const missing = (e) => /does not exist|PGRST205|42P01|schema cache|404/i.test(String(e?.message || e));

async function pingsFor(cc) {
  if (!posthogConfigured() || !CC.test(cc)) return { pings: [], note: posthogConfigured() ? null : 'PostHog not configured' };
  const where = `event = 'app_opened' AND timestamp >= now() - INTERVAL 365 DAY AND toString(properties.install_id) != ''
    AND (toString(properties.site_country) = '${cc}'${cc === 'py' ? " OR coalesce(toString(properties.site_country), '') = ''" : ''})`;
  try {
    const rows = await hogql(`SELECT toString(properties.install_id) AS iid,
        argMax(toString(properties.platform), timestamp), argMax(coalesce(toString(properties.app_version), ''), timestamp),
        argMaxIf(toString(properties.user_id), timestamp, toString(properties.signed_in) = 'true'),
        min(timestamp), max(timestamp), max(coalesce(toString(properties.$geoip_country_name), '') = 'Pakistan')
      FROM events WHERE ${where} GROUP BY iid ORDER BY max(timestamp) DESC LIMIT 5000`, { fresh: 60_000, stale: 0 });
    return {
      pings: (rows || []).map(([iid, platform, version, uid, first, last, pk]) => ({
        install_id: String(iid), platform: ['ios', 'android'].includes(platform) ? platform : null, app_version: version || null,
        user_id: /^[0-9a-f-]{36}$/i.test(String(uid || '')) ? String(uid) : null,
        first_at: String(first || '').replace(' ', 'T'), last_at: String(last || '').replace(' ', 'T'), team: !!Number(pk),
      })),
      note: null,
    };
  } catch (e) {
    return { pings: [], note: String(e?.message || e).slice(0, 160) };
  }
}

export async function phonesFor(cc) {
  const db = dbFor(cc);
  const [pg, tokens, events0, offFb] = await Promise.all([
    pingsFor(cc),
    selectAll(db, 'push_tokens', 'select=id,install_id,user_id,platform,device_name,app_version,enabled,last_error,created_at,last_seen_at&order=created_at.asc').catch(() => []),
    selectAll(db, 'push_ask_events', 'select=id,created_at,outcome,moment,plan,platform,app_version,install_id,user_id&order=created_at.asc').catch((e) => (missing(e) ? [] : Promise.reject(e))),
    db.select('feedback', 'select=created_at,message,source&source=eq.notifications_off&order=created_at.desc&limit=2000').catch(() => []),
  ]);
  const events = withOffWords(events0, offFb);   // their words for the 'why I turned them off' steps
  const extra = await internalEmails(cc).catch(() => new Set());
  const ids = [...new Set([...pg.pings.map((p) => p.user_id), ...tokens.map((k) => k.user_id), ...events.map((e) => e.user_id)].filter(Boolean).map(String))];
  const users = ids.length ? await selectIn(db.select, 'users', 'id,full_name,email', 'id', ids).catch(() => []) : [];
  const byId = new Map(users.map((u) => [String(u.id), u]));
  const nameOf = (id) => {
    const u = byId.get(String(id));
    return u ? { name: u.full_name || u.email || 'Account', email: u.email || null, team: isInternalEmail(u.email, extra) } : null;
  };
  return { ...buildPhones({ pings: pg.pings, tokens, events, nameOf, now: Date.now() }), note: pg.note };
}

// Several countries together, optionally one phone system (owner 2026-12-06: all countries by
// default, filters for country and iPhone / Android). Each phone carries its country (cc).
// days: only phones used in the last N days (opened the app, linked or a card step); 0 = all.
export async function phonesForMany(ccs, { platform = null, days = 0, now = Date.now() } = {}) {
  const since = days > 0 ? now - days * 86400000 : null;
  const parts = await Promise.all(ccs.map((cc) => phonesFor(cc).then((d) => ({ cc, d })).catch((e) => ({ cc, err: String(e?.message || e).slice(0, 120) }))));
  const phones = parts.flatMap(({ cc, d }) => (d ? d.phones.map((p) => ({ ...p, cc })) : []))
    .filter((p) => !platform || p.platform === platform)
    .filter((p) => since == null || (Date.parse(p.lastAt) || 0) >= since)
    .sort((a, b) => (Date.parse(b.lastAt) || 0) - (Date.parse(a.lastAt) || 0));
  const notes = [...new Set(parts.map((x) => x.d?.note).filter(Boolean))];
  const errors = parts.filter((x) => x.err).map((x) => `${x.cc.toUpperCase()}: ${x.err}`);
  return { totals: phoneTotals(phones), phones, note: notes.join(' · ') || null, errors };
}
