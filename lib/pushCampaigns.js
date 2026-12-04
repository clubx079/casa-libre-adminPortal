// Notifications written by the team (admin → Notifications → Send): a title, a text, the app
// screen it opens and who gets it. Saved in push_campaigns (migration 035); "Send now" sends
// from the admin, "Schedule" leaves it for the hourly /api/cron/automations run at or after
// send_at (runScheduledCampaigns). Each send is logged in push_log (kind 'campaign',
// data.ref = the campaign id), so it counts towards the phone's daily limit and shows on the
// Notifications page. A saved notification can be sent again (send_count + 1, new dedupe keys).
// IDENTICAL copy of the buyer portal's lib/pushCampaigns.js — change both together.
import { isSeller } from './userType.js';

export const AUDIENCES = {
  all: 'Everyone with notifications on',
  buyers: 'Buyers (phones without an account + accounts that are not sellers)',
  sellers: 'Sellers (accounts that sell or have listed)',
  accounts: 'Everyone with an account',
  guests: 'Phones without an account',
};
// App screens a notification can open (the app's lib/pushRoutes.js knows these)
export const SCREENS = {
  '/(tabs)': 'Home (search)',
  '/(tabs)/saved': 'Saved homes',
  '/(tabs)/publish': 'Publish a listing',
  '/(tabs)/account': 'Account',
  '/my-listings': 'My listings',
  '/empresas': 'For agencies',
  '/inversores': 'For investors',
  '/feedback': 'Feedback',
};
export const CHANNELS = { news: 'News', saved: 'Saved & searches', listings: 'My listings' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validUrl = (u) => Object.hasOwn(SCREENS, u) || /^\/property\/[0-9a-f-]{36}$/i.test(String(u || ''));

// → { ok, row } | { ok: false, errors }
export function cleanCampaign(b = {}) {
  const errors = {};
  const title = String(b.title ?? '').trim();
  const body = String(b.body ?? '').trim();
  if (!title) errors.title = 'Write a title';
  else if (title.length > 120) errors.title = 'At most 120 characters';
  if (!body) errors.body = 'Write the text';
  else if (body.length > 400) errors.body = 'At most 400 characters';
  const url = String(b.url || '/(tabs)');
  if (!validUrl(url)) errors.url = 'Pick a screen of the app';
  const audience = Object.hasOwn(AUDIENCES, b.audience) ? b.audience : null;
  if (!audience) errors.audience = 'Pick who gets it';
  const channel = Object.hasOwn(CHANNELS, b.channel) ? b.channel : 'news';
  const name = String(b.name ?? '').trim().slice(0, 80) || title.slice(0, 80);
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, row: { name, title, body, url, audience, channel } };
}

// tokens: [{ token, user_id }] (enabled) · users: Map(id → { user_type, first_listed_at })
// listed: Set of user ids that have a listing · → the tokens the audience reaches
export function pickAudience(tokens = [], audience = 'all', { users = new Map(), listed = new Set(), onlyUserIds = null } = {}) {
  const seller = (id) => isSeller(users.get(String(id)) || {}, listed.has(String(id)) ? 1 : 0);
  return tokens.filter((k) => {
    if (onlyUserIds) return k.user_id && onlyUserIds.has(String(k.user_id));
    const acc = !!k.user_id;
    switch (audience) {
      case 'all': return true;
      case 'guests': return !acc;
      case 'accounts': return acc;
      case 'sellers': return acc && seller(k.user_id);
      case 'buyers': return !acc || !seller(k.user_id);
      default: return false;
    }
  });
}

const inList = (ids) => `in.(${ids.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',')})`;

// The phones a campaign reaches right now (+ how many per audience, for the admin's preview).
export async function audienceTokens(db, audience, { onlyUserIds = null } = {}) {
  const tokens = await db.select('push_tokens', 'select=token,user_id&enabled=eq.true&limit=50000');
  const ids = [...new Set(tokens.map((k) => k.user_id).filter(Boolean).map(String))];
  const users = new Map();
  const listed = new Set();
  for (let i = 0; i < ids.length; i += 150) {
    const part = ids.slice(i, i + 150);
    const [us, props] = await Promise.all([
      db.select('users', `select=id,user_type,first_listed_at&id=${inList(part)}`).catch(() => []),
      db.select('properties', `select=created_by&created_by=${inList(part)}&limit=10000`).catch(() => []),
    ]);
    for (const u of us) users.set(String(u.id), u);
    for (const p of props) if (p.created_by) listed.add(String(p.created_by));
  }
  const counts = Object.fromEntries(Object.keys(AUDIENCES).map((a) => [a, pickAudience(tokens, a, { users, listed }).length]));
  return { tokens: pickAudience(tokens, audience, { users, listed, onlyUserIds }), counts };
}

// Send one campaign. send = (messages) => summary (sendTokenPushes bound to the db).
// test: { userIds: Set } → only those accounts' phones, not counted as a send of the campaign.
export async function sendCampaign(db, send, c, { test = null, now = new Date() } = {}) {
  const { tokens } = await audienceTokens(db, c.audience, { onlyUserIds: test?.userIds || null });
  const n = test ? `test${now.getTime()}` : (Number(c.send_count) || 0) + 1;
  const messages = tokens.map((k) => ({
    token: k.token, user_id: k.user_id || null, kind: 'campaign', title: c.title, body: c.body, channel: c.channel || 'news',
    data: { url: c.url, ref: String(c.id) }, dedupeKey: `campaign:${c.id}:${n}:${k.token}`,
  }));
  const summary = messages.length ? await send(messages) : { phones: 0, sent: 0, failed: 0, skipped: 0 };
  const result = { phones: messages.length, sent: summary.sent || 0, failed: summary.failed || 0, skipped: (summary.skipped || 0) + (summary.duplicate || 0), at: now.toISOString() };
  if (test) return { test: true, ...result };
  const stats = c.stats && typeof c.stats === 'object' ? c.stats : {};
  await db.update('push_campaigns', `id=eq.${c.id}`, {
    status: 'sent', sent_at: now.toISOString(), send_count: n, updated_at: now.toISOString(),
    stats: { ...stats, last: result, totalSent: (Number(stats.totalSent) || 0) + result.sent, sends: [...(Array.isArray(stats.sends) ? stats.sends : []), result].slice(-20) },
  });
  return result;
}

// Hourly (/api/cron/automations): scheduled campaigns whose time has come. Each is claimed
// first (scheduled → sending) so two runs never send it twice.
export async function runScheduledCampaigns(db, send, { now = new Date() } = {}) {
  let due;
  try {
    due = await db.select('push_campaigns', `select=*&status=eq.scheduled&send_at=lte.${encodeURIComponent(now.toISOString())}&order=send_at.asc&limit=20`);
  } catch { return { skipped: 'no_table' }; }
  const out = { due: due.length, sent: 0, campaigns: [] };
  for (const c of due) {
    if (!UUID.test(String(c.id))) continue;
    const claimed = await db.update('push_campaigns', `id=eq.${c.id}&status=eq.scheduled`, { status: 'sending', updated_at: now.toISOString() });
    if (!claimed?.length) continue;
    try {
      const r = await sendCampaign(db, send, c, { now });
      out.sent += r.sent; out.campaigns.push({ id: c.id, ...r });
    } catch (e) {
      await db.update('push_campaigns', `id=eq.${c.id}`, { status: 'failed', updated_at: now.toISOString(), stats: { ...(c.stats || {}), error: String(e?.message || e).slice(0, 200) } }).catch(() => {});
      out.campaigns.push({ id: c.id, error: String(e?.message || e).slice(0, 200) });
    }
  }
  return out;
}
