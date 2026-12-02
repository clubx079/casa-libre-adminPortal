// "Notifications" page data for one country (server-only, read-only): the website's push_log,
// push_tokens and notification_prefs (migration 011 of the buyer portal) + the names of the people
// who got them. Counting: lib/pushStats.js. A missing table (country without the app tables yet)
// gives an empty page, never an error.
import 'server-only';
import { dbFor } from './db.js';
import { selectAll, selectIn } from './selectAll.js';
import { isInternalEmail } from './internalTraffic.js';
import { internalEmails } from './internalAudience.js';
import { summarizePush } from './pushStats.js';

const safe = (p, fallback = []) => Promise.resolve(p).catch(() => fallback);

export async function pushFor(cc, days = 30) {
  const db = dbFor(cc);
  const [logs, tokens, prefs, extra] = await Promise.all([
    safe(selectAll(db, 'push_log', 'select=id,user_id,token,channel,kind,title,body,status,error,created_at&order=created_at.desc,id.desc')),
    safe(selectAll(db, 'push_tokens', 'select=id,user_id,token,platform,enabled,app_version,last_seen_at,created_at&order=id.asc')),
    safe(selectAll(db, 'notification_prefs', 'select=user_id,listings,saved,news&order=user_id.asc')),
    safe(internalEmails(cc), new Set()),
  ]);
  const ids = [...new Set([...logs, ...tokens].map((r) => r.user_id).filter(Boolean).map(String))];
  const users = ids.length ? await safe(selectIn(db.select, 'users', 'id,full_name,email', 'id', ids)) : [];
  return summarizePush({ logs, tokens, users, prefs }, { days, now: Date.now(), isTeam: (e) => isInternalEmail(e, extra) });
}
