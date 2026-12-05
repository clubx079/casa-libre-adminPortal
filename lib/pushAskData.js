// Admin → Notifications → Allow: the app's notifications-card log of one country (buyer
// migration 036 push_ask_events) → lib/pushAskStats.js. { ready: false } before 036 is run.
import 'server-only';
import { dbFor } from './db.js';
import { selectAll, selectIn } from './selectAll.js';
import { isInternalEmail } from './internalTraffic.js';
import { internalEmails } from './internalAudience.js';
import { summarizeAsks } from './pushAskStats.js';

export const ASK_MIGRATION = 'migrations/036_push_ask_events.sql (buyer portal)';
const missing = (e) => /does not exist|PGRST205|42P01|schema cache|404/i.test(String(e?.message || e));

export async function asksFor(cc, days = 30) {
  const db = dbFor(cc);
  let events;
  try {
    events = await selectAll(db, 'push_ask_events', 'select=id,created_at,outcome,moment,plan,platform,app_version,install_id,user_id,times&order=created_at.desc,id.desc');
  } catch (e) {
    if (missing(e)) return { ready: false, migration: ASK_MIGRATION };
    throw e;
  }
  const extra = await internalEmails(cc).catch(() => new Set());
  const ids = [...new Set(events.map((e) => e.user_id).filter(Boolean).map(String))];
  const users = ids.length ? await selectIn(db.select, 'users', 'id,full_name,email', 'id', ids).catch(() => []) : [];
  const byId = new Map(users.map((u) => [String(u.id), u]));
  const d = summarizeAsks(events, { days, now: Date.now(), isTeamUser: (id) => isInternalEmail(byId.get(String(id))?.email, extra) });
  const LIST = 300;
  const nameOf = (id) => (id ? (byId.get(String(id))?.full_name || byId.get(String(id))?.email || 'Account') : null);
  return {
    ready: true, ...d, recentTotal: d.recent.length, logTotal: d.log.length,
    log: d.log.slice(0, LIST).map((r) => ({ ...r, name: nameOf(r.user_id) })),
    recent: d.recent.slice(0, LIST).map((r) => ({ ...r, name: r.user_id ? (byId.get(String(r.user_id))?.full_name || byId.get(String(r.user_id))?.email || 'Account') : null })),
  };
}
