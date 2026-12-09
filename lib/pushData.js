// "Notifications" page data for one country (server-only, read-only): the website's push_log,
// push_tokens and notification_prefs (migration 011 of the buyer portal) + the names of the people
// who got them + the taps (PostHog notification_opened, sent by the app — app lib/pushOpen.js).
// Counting: lib/pushStats.js. The messages are shown in English (lib/translate.js — cached, so each
// distinct text is translated once); the original stays one click away. A missing table, PostHog
// or translation never blanks the page.
import 'server-only';
import { dbFor } from './db.js';
import { selectAll, selectIn } from './selectAll.js';
import { isInternalEmail } from './internalTraffic.js';
import { internalEmails } from './internalAudience.js';
import { hogql, posthogConfigured } from './posthogHogql.js';
import { translateManyToEnglish } from './translate.js';
import { summarizePush, matchOpens } from './pushStats.js';

const safe = (p, fallback = []) => Promise.resolve(p).catch(() => fallback);
const within = (p, ms, fallback) => Promise.race([safe(p, fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
export const LIST_MAX = 300;   // newest notifications listed (and translated)

const OPENS_SQL = `SELECT properties.token_hash, properties.kind, toUnixTimestamp(timestamp), properties.received_at
FROM events WHERE event = 'notification_opened' AND timestamp > now() - INTERVAL 400 DAY
ORDER BY timestamp ASC LIMIT 20000`;

async function opensFromPosthog() {
  if (!posthogConfigured()) return [];
  const rows = await hogql(OPENS_SQL);
  return rows.filter((r) => r[0]).map(([token_hash, kind, at, received_at]) => ({ token_hash: String(token_hash), kind: kind || 'other', at: new Date(Number(at) * 1000).toISOString(), received_at: received_at || null }));
}

export async function pushFor(cc, days = 30) {
  const db = dbFor(cc);
  const [logs, tokens, prefs, extra, opens] = await Promise.all([
    safe(selectAll(db, 'push_log', 'select=id,user_id,token,channel,kind,title,body,status,error,created_at&order=created_at.desc,id.desc')),
    // guest_at / linked_at come with buyer migration 034 — before it, the same list without them
    safe(selectAll(db, 'push_tokens', 'select=id,user_id,token,platform,enabled,app_version,last_seen_at,created_at,guest_at,linked_at&order=id.asc')
      .catch(() => selectAll(db, 'push_tokens', 'select=id,user_id,token,platform,enabled,app_version,last_seen_at,created_at&order=id.asc'))),
    safe(selectAll(db, 'notification_prefs', 'select=user_id,listings,saved,news&order=user_id.asc')),
    safe(internalEmails(cc), new Set()),
    safe(opensFromPosthog()),
  ]);
  const ids = [...new Set([...logs, ...tokens].map((r) => r.user_id).filter(Boolean).map(String))];
  const users = ids.length ? await safe(selectIn(db.select, 'users', 'id,full_name,email,created_at', 'id', ids)) : [];
  const d = summarizePush({ logs, tokens, users, prefs, opens }, { days, now: Date.now(), isTeam: (e) => isInternalEmail(e, extra) });

  // English for the listed messages (each distinct text once; null = keep the original)
  d.recentTotal = d.recent.length;
  d.recent = d.recent.slice(0, LIST_MAX);
  const texts = [...new Set(d.recent.flatMap((r) => [r.title, r.body]).filter(Boolean))];
  const en = texts.length ? await within(translateManyToEnglish(texts), 25000, []) : [];
  const toEn = new Map(texts.map((x, i) => [x, en[i] || null]));
  d.translated = en.some(Boolean);
  for (const r of d.recent) {
    r.titleEn = toEn.get(r.title) || null;
    r.bodyEn = toEn.get(r.body) || null;
  }
  d.posthog = posthogConfigured();
  return d;
}

// Notifications → Settings: per kind, how many were sent (all time + last 30 days) and how many
// were opened (tapped). Click rate = opened ÷ sent since tap counting began (earlier sends can't
// be matched to a tap). Same counting as the Overview's "By kind" table.
// + examples (owner 2026-12-09): the newest different messages each kind really sent (up to
// SAMPLES), in English (original one click away), with how often that exact text went out, on
// which phones and how many were opened — shown as the real phone notification.
const SAMPLES = 3;
export async function pushKindStats(cc) {
  const db = dbFor(cc);
  const [logs, tokens, opens] = await Promise.all([
    safe(selectAll(db, 'push_log', 'select=id,user_id,token,kind,title,body,status,created_at&order=created_at.desc,id.desc')),
    safe(selectAll(db, 'push_tokens', 'select=id,token,platform&order=id.asc')),
    safe(opensFromPosthog()),
  ]);
  const now = Date.now();
  const all = summarizePush({ logs, tokens, opens }, { days: 0, now });
  const d30 = summarizePush({ logs, tokens, opens }, { days: 30, now });
  const pick = (k) => ({ sent: k.sent, failed: k.failed, people: k.people, opened: k.opened, trackedSent: k.trackedSent, last: k.last });
  const kinds = {};
  for (const k of all.kinds) kinds[k.kind] = { all: pick(k) };
  for (const k of d30.kinds) kinds[k.kind] = { ...(kinds[k.kind] || {}), d30: pick(k) };

  // examples: logs are newest first; the same title + text counts as one message
  const openedAt = matchOpens(logs, opens);
  const platformOf = new Map(tokens.map((k) => [k.token, k.platform]));
  const samples = {};
  for (const l of logs) {
    if (l.status !== 'ok' || !(l.title || l.body)) continue;
    const kind = l.kind || 'other';
    const list = (samples[kind] ||= []);
    const key = `${l.title || ''}
${l.body || ''}`;
    let m = list.find((x) => x.key === key);
    if (!m) {
      if (list.length >= SAMPLES) continue;
      m = { key, title: l.title || '', body: l.body || '', last: l.created_at, times: 0, opened: 0, ios: 0, android: 0 };
      list.push(m);
    }
    m.times++;
    if (openedAt.has(l)) m.opened++;
    const pf = platformOf.get(l.token);
    if (pf === 'ios') m.ios++; else if (pf === 'android') m.android++;
  }
  const texts = [...new Set(Object.values(samples).flat().flatMap((m) => [m.title, m.body]).filter(Boolean))];
  const en = texts.length ? await within(translateManyToEnglish(texts), 25000, []) : [];
  const toEn = new Map(texts.map((x, i) => [x, en[i] || null]));
  for (const list of Object.values(samples)) {
    for (const m of list) { delete m.key; m.titleEn = toEn.get(m.title) || null; m.bodyEn = toEn.get(m.body) || null; }
  }
  return { kinds, samples, tracking: all.tracking, posthog: posthogConfigured() };
}
