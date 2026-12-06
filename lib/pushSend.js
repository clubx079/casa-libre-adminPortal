// Sends app notifications through Expo's push service (→ FCM / APNs) from the admin — used by
// Notifications → Send ("Send now" / "Send a test"). Same code as the buyer portal's
// lib/push.js sendTokenPushes (the hourly cron sends the scheduled ones from there) — keep identical.
export const EXPO_PUSH_URL = process.env.EXPO_PUSH_URL_OVERRIDE || 'https://exp.host/--/api/v2/push/send';
export const CHANNELS = ['listings', 'saved', 'news'];
const TOKEN_RE = /^Expo(nent)?PushToken\[[^\]\s]{10,200}\]$/;
const BATCH = 100;
export const isExpoToken = (t) => typeof t === 'string' && TOKEN_RE.test(t);
const q = (v) => encodeURIComponent(String(v));

// Only in-app paths the app knows how to open are forwarded (app: lib/pushRoutes.js).
export function cleanData(data = {}) {
  const out = {};
  if (typeof data.url === 'string' && /^\/[A-Za-z0-9/_\-()[\]]{0,120}$/.test(data.url)) out.url = data.url;
  if (typeof data.kind === 'string') out.kind = data.kind.slice(0, 40);
  return out;
}

export async function sendTokenPushes(db, messages = [], { fetchImpl = globalThis.fetch, accessToken = process.env.EXPO_ACCESS_TOKEN } = {}) {
  const summary = { phones: 0, sent: 0, failed: 0, skipped: 0, duplicate: 0, disabledTokens: 0 };
  const list = messages.filter((m) => m && isExpoToken(m.token) && m.title && m.body && CHANNELS.includes(m.channel || 'news'));
  summary.skipped += messages.length - list.length;
  if (!list.length) return summary;

  const keys = list.map((m) => m.dedupeKey).filter(Boolean);
  const seen = new Set();
  for (let i = 0; i < keys.length; i += 80) {
    const rows = await db.select('push_log', `select=dedupe_key&dedupe_key=in.(${keys.slice(i, i + 80).map((k) => `"${String(k).replace(/"/g, '')}"`).join(',')})`);
    for (const r of rows) seen.add(r.dedupe_key);
  }
  const userIds = [...new Set(list.map((m) => m.user_id).filter(Boolean))];
  const prefs = new Map();
  for (let i = 0; i < userIds.length; i += 150) {
    const rows = await db.select('notification_prefs', `select=user_id,listings,saved,news&user_id=in.(${userIds.slice(i, i + 150).map(q).join(',')})`);
    for (const r of rows) prefs.set(String(r.user_id), r);
  }
  const todo = [];
  for (const m of list) {
    if (m.dedupeKey && seen.has(m.dedupeKey)) { summary.duplicate++; continue; }
    const ch = m.channel || 'news';
    if (m.user_id && prefs.get(String(m.user_id))?.[ch] === false) { summary.skipped++; continue; }
    todo.push(m);
  }
  summary.phones = todo.length;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const payloads = batch.map((m) => ({ to: m.token, title: String(m.title).slice(0, 120), body: String(m.body).slice(0, 400), data: cleanData({ ...(m.data || {}), kind: m.kind || 'generic' }), sound: 'default', channelId: m.channel || 'news', priority: 'high' }));
    let tickets = [];
    let batchError = null;
    try {
      const res = await fetchImpl(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(payloads) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) batchError = `http_${res.status}:${JSON.stringify(j.errors || j).slice(0, 200)}`;
      tickets = Array.isArray(j.data) ? j.data : [];
    } catch (e) { batchError = `network:${String(e.message || e).slice(0, 200)}`; }
    const logRows = [];
    for (let k = 0; k < batch.length; k++) {
      const m = batch[k];
      const p = payloads[k];
      const tk = tickets[k];
      const ok = !batchError && tk?.status === 'ok';
      const err = batchError || (tk ? (tk.details?.error || tk.message || null) : 'no_ticket');
      if (ok) summary.sent++; else summary.failed++;
      const ref = m.data?.ref ? String(m.data.ref).slice(0, 80) : null;
      logRows.push({ user_id: m.user_id || null, token: m.token, channel: p.channelId, kind: m.kind || 'generic', title: p.title, body: p.body, data: { ...p.data, ...(ref ? { ref } : {}) }, status: ok ? 'ok' : 'error', ticket_id: tk?.id || null, error: ok ? null : err, dedupe_key: m.dedupeKey || null });
      if (!ok && tk?.details?.error === 'DeviceNotRegistered') {
        await db.update('push_tokens', `token=eq.${q(m.token)}`, { enabled: false, last_error: 'DeviceNotRegistered' });
        summary.disabledTokens++;
      }
    }
    try { await db.insert('push_log', logRows, { returning: 'minimal' }); } catch { /* logging must never fail a send */ }
  }
  return summary;
}
