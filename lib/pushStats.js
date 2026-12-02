// App notifications (push) sent to the mobile app — counting rules for the admin's
// "Notifications" page. Pure (no db, no clock): lib/pushData.js reads the rows, this turns them
// into the page's numbers. Tests: test/pushStats.test.js.
//
// The website sends every push (buyer portal lib/push.js) and logs one push_log row per phone:
//   status 'ok'    = Expo accepted it for Apple / Google
//   status 'error' = refused (error says why; DeviceNotRegistered = app removed from that phone)
// push_tokens = phones registered for notifications (only after the person tapped "Allow").
// notification_prefs = the in-app switches (listings / saved / news); no row = everything on.

export const PUSH_RANGES = [7, 30, 90, 0];   // 0 = all time

// What each kind is and how often it can go out (buyer portal lib/ownerPushes.js,
// lib/automations/shareFeaturePush.js, app/api/push/test).
export const PUSH_KINDS = {
  contact: {
    label: 'Someone is interested',
    who: 'Listing owner',
    when: 'A buyer taps WhatsApp, Call or Copy number on their listing',
    often: 'Right away · at most once per listing per day',
  },
  views: {
    label: 'Views milestone',
    who: 'Listing owner',
    when: 'The listing passes a views milestone (after the views email)',
    often: 'Once per milestone · hourly check, 9:00–21:00',
  },
  promo: {
    label: 'Highlight ends tomorrow',
    who: 'Listing owner',
    when: 'A highlight / home display (paid or gift) ends within 24 h',
    often: 'Once per highlight · hourly check, 9:00–21:00',
  },
  drafts: {
    label: 'Unfinished draft',
    who: 'Anyone with a draft',
    when: 'A draft untouched for 1–7 days',
    often: 'Once per draft · hourly check, 9:00–21:00',
  },
  share_feature: {
    label: 'New: Share button',
    who: 'Everyone with the app (not team)',
    when: 'The share-feature announcement',
    often: 'Once per person, ever · daytime only',
  },
  test: {
    label: 'Test',
    who: 'Chosen by hand',
    when: 'Sent by the team to check a phone',
    often: 'Manual',
  },
};
export const kindLabel = (k) => PUSH_KINDS[k]?.label || String(k || 'other');
export const CHANNEL_LABELS = { listings: 'My listings', saved: 'Saved', news: 'News' };

const DAY = 86400000;
const t = (iso) => Date.parse(iso) || 0;

// rows: { logs, tokens, users, prefs } · days: 7/30/90, 0 = all · now: ms · isTeam(email) → bool
export function summarizePush({ logs = [], tokens = [], users = [], prefs = [] } = {}, { days = 30, now = 0, isTeam = () => false } = {}) {
  const since = days ? now - days * DAY : -Infinity;
  const inRange = logs.filter((l) => t(l.created_at) >= since);
  const platformOf = new Map(tokens.map((k) => [k.token, k.platform]));
  const userById = new Map(users.map((u) => [String(u.id), u]));
  const plat = (l) => (platformOf.get(l.token) === 'ios' ? 'ios' : platformOf.get(l.token) === 'android' ? 'android' : 'unknown');
  const ok = (l) => l.status === 'ok';

  // ---- totals
  const sent = inRange.filter(ok);
  const totals = {
    sent: sent.length,
    failed: inRange.filter((l) => l.status === 'error').length,
    people: new Set(sent.map((l) => String(l.user_id))).size,
    ios: sent.filter((l) => plat(l) === 'ios').length,
    android: sent.filter((l) => plat(l) === 'android').length,
  };

  // ---- phones registered (now, not range-bound)
  const live = tokens.filter((k) => k.enabled !== false);
  const everGot = new Set(logs.filter(ok).map((l) => String(l.user_id)));
  const phoneUsers = new Set(live.map((k) => String(k.user_id)).filter((x) => x && x !== 'null'));
  const off = Object.fromEntries(Object.keys(CHANNEL_LABELS).map((c) => [c, prefs.filter((p) => p[c] === false).length]));
  const phones = {
    registered: live.length,
    ios: live.filter((k) => k.platform === 'ios').length,
    android: live.filter((k) => k.platform === 'android').length,
    people: phoneUsers.size,
    neverNotified: [...phoneUsers].filter((u) => !everGot.has(u)).length,
    removed: tokens.filter((k) => k.enabled === false).length,
    off,
  };

  // ---- by kind (every known kind, even at 0, then any unknown ones)
  const kindKeys = [...new Set([...Object.keys(PUSH_KINDS), ...inRange.map((l) => l.kind || 'other')])];
  const kinds = kindKeys.map((k) => {
    const rows = inRange.filter((l) => (l.kind || 'other') === k);
    const okRows = rows.filter(ok);
    return {
      kind: k,
      label: kindLabel(k),
      ...(PUSH_KINDS[k] || { who: '—', when: '—', often: '—' }),
      sent: okRows.length,
      failed: rows.length - okRows.length,
      people: new Set(okRows.map((l) => String(l.user_id))).size,
      ios: okRows.filter((l) => plat(l) === 'ios').length,
      android: okRows.filter((l) => plat(l) === 'android').length,
      last: okRows.reduce((m, l) => (t(l.created_at) > t(m) ? l.created_at : m), null),
    };
  }).filter((k) => k.sent || k.failed || (PUSH_KINDS[k.kind] && k.kind !== 'test'));

  // ---- people who got at least one in the range
  const byUser = new Map();
  for (const l of inRange) {
    const id = String(l.user_id);
    if (!byUser.has(id)) byUser.set(id, { sent: 0, failed: 0, kinds: {}, platforms: new Set(), last: null });
    const p = byUser.get(id);
    if (ok(l)) {
      p.sent++;
      p.kinds[l.kind || 'other'] = (p.kinds[l.kind || 'other'] || 0) + 1;
      if (!p.last || t(l.created_at) > t(p.last)) p.last = l.created_at;
    } else p.failed++;
    if (plat(l) !== 'unknown') p.platforms.add(plat(l));
  }
  const lastSeen = new Map();
  for (const k of tokens) {
    const id = String(k.user_id);
    if (!lastSeen.has(id) || t(k.last_seen_at) > t(lastSeen.get(id))) lastSeen.set(id, k.last_seen_at || null);
  }
  const people = [...byUser.entries()].map(([id, p]) => {
    const u = userById.get(id) || {};
    return {
      id,
      name: (u.full_name || '').trim() || u.email || 'Unknown account',
      email: u.email || null,
      team: isTeam(u.email),
      platforms: [...p.platforms].sort(),
      sent: p.sent,
      failed: p.failed,
      kinds: Object.entries(p.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ kind: k, label: kindLabel(k), n })),
      last: p.last,
      phoneLastSeen: lastSeen.get(id) || null,
    };
  }).sort((a, b) => b.sent - a.sent || t(b.last) - t(a.last));

  // ---- every notification, newest first
  const recent = [...inRange].sort((a, b) => t(b.created_at) - t(a.created_at)).map((l) => {
    const u = userById.get(String(l.user_id)) || {};
    return {
      at: l.created_at,
      name: (u.full_name || '').trim() || u.email || 'Unknown account',
      email: u.email || null,
      team: isTeam(u.email),
      kind: l.kind || 'other',
      label: kindLabel(l.kind),
      title: l.title || '',
      body: l.body || '',
      platform: plat(l),
      status: l.status,
      error: l.error || null,
    };
  });

  return { totals, phones, kinds, people, recent };
}

