// Admin → Notifications → Allow: the app's notifications-card log of one country (buyer
// migration 036 push_ask_events) → lib/pushAskStats.js. { ready: false } before 036 is run.
import 'server-only';
import { dbFor } from './db.js';
import { selectAll, selectIn } from './selectAll.js';
import { isInternalEmail } from './internalTraffic.js';
import { internalEmails } from './internalAudience.js';
import { summarizeAsks, withOffWords } from './pushAskStats.js';

export const ASK_MIGRATION = 'migrations/036_push_ask_events.sql (buyer portal)';
const missing = (e) => /does not exist|PGRST205|42P01|schema cache|404/i.test(String(e?.message || e));

// One country's steps + its people (team flag) — { ready: false } before 036
async function countrySteps(cc) {
  const db = dbFor(cc);
  let events;
  try {
    events = await selectAll(db, 'push_ask_events', 'select=id,created_at,outcome,moment,plan,platform,app_version,install_id,user_id,times&order=created_at.desc,id.desc');
  } catch (e) {
    if (missing(e)) return { ready: false, events: [], users: [], extra: new Set() };
    throw e;
  }
  // their words for the 'why I turned them off' steps (lib/pushAskStats.js withOffWords)
  if (events.some((e) => e.outcome === 'off_reason')) events = withOffWords(events, await db.select('feedback', 'select=created_at,message,source&source=eq.notifications_off&order=created_at.desc&limit=2000').catch(() => []));
  const extra = await internalEmails(cc).catch(() => new Set());
  const ids = [...new Set(events.map((e) => e.user_id).filter(Boolean).map(String))];
  const users = ids.length ? await selectIn(db.select, 'users', 'id,full_name,email', 'id', ids).catch(() => []) : [];
  return { ready: true, events: events.map((e) => ({ ...e, cc })), users, extra };
}

// ccs: the countries to show together (owner 2026-12-06: all countries, country + phone filters);
// platform: 'ios' | 'android' | null (both)
// teamInstalls: the team's phones (lib/pushPhonesData.js) — left out like team accounts
// sameAs: install → the install it is the same phone as (lib/pushPhones.js joinSplitInstalls)
export async function asksFor(ccs, days = 30, { platform = null, teamInstalls = new Set(), sameAs = new Map() } = {}) {
  const list = (Array.isArray(ccs) ? ccs : [ccs]).filter(Boolean);
  const parts = await Promise.all(list.map((cc) => countrySteps(cc)));
  if (!parts.some((p) => p.ready)) return { ready: false, migration: ASK_MIGRATION };
  const events = parts.flatMap((p) => p.events).filter((e) => !platform || e.platform === platform)
    .map((e) => (e.install_id && sameAs.has(String(e.install_id)) ? { ...e, install_id: sameAs.get(String(e.install_id)) } : e));
  const byId = new Map(parts.flatMap((p) => p.users.map((u) => [String(u.id), { ...u, team: isInternalEmail(u.email, p.extra) }])));
  const d = summarizeAsks(events, { days, now: Date.now(), isTeamUser: (id) => !!byId.get(String(id))?.team, isTeamInstall: (iid) => teamInstalls.has(iid) });
  const LIST = 300;
  const nameOf = (id) => (id ? (byId.get(String(id))?.full_name || byId.get(String(id))?.email || 'Account') : null);
  return {
    ready: true, notReady: list.filter((cc, i) => !parts[i].ready), ...d, recentTotal: d.recent.length, logTotal: d.log.length,
    log: d.log.slice(0, LIST).map((r) => ({ ...r, name: nameOf(r.user_id) })),
    recent: d.recent.slice(0, LIST).map((r) => ({ ...r, name: r.user_id ? (byId.get(String(r.user_id))?.full_name || byId.get(String(r.user_id))?.email || 'Account') : null })),
  };
}
