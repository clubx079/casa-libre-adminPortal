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
  // Buyer notifications (buyer portal lib/buyerPushes.js) — everyone with notifications on,
  // guest phones (no account) included. One per phone per day at most, 10:00–19:59 local; the
  // most relevant kind wins, in this order.
  buyer_price_drop: { label: 'Buyer: saved home price drop', who: 'Phones that saved the home', when: 'A saved home got cheaper (last 3 days)', often: 'Max 1 buyer push a day per phone' },
  buyer_saved_gone: { label: 'Buyer: saved home gone', who: 'Phones that saved it', when: 'A saved home is no longer listed → similar ones', often: 'Max 1 buyer push a day · not 2 days running' },
  buyer_new_in_area: { label: 'Buyer: new in their area', who: 'Phones that searched a place (or its IP city)', when: 'New listings this week where they search', often: 'Max 1 buyer push a day · not 2 days running' },
  buyer_similar: { label: 'Buyer: similar to saved', who: 'Phones with saved homes', when: 'A new listing like one they saved', often: 'Max 1 buyer push a day · not 2 days running' },
  buyer_comeback: { label: 'Buyer: come back', who: 'Phones not opened for 7+ days', when: 'New listings since their last visit', often: 'Max 1 buyer push a day · not 2 days running' },
  buyer_home_of_day: { label: 'Buyer: home of the day', who: 'Everyone else with notifications on', when: 'One good listing in their city, never the same twice', often: 'Max 1 buyer push a day · not 2 days running' },
  buyer_market_fact: { label: 'Buyer: area prices', who: 'Phones with a known area (5+ listings)', when: 'Average rent / price in their area', often: 'Max 1 buyer push a day · not 2 days running' },
  welcome: { label: 'Welcome to Casa-Libre', who: 'A phone whose notifications were just turned ON', when: 'Right after they turn on (card, Account switch, phone settings, iPhone quiet)', often: 'Every time they are turned on again' },
  campaign: { label: 'Sent by the team', who: 'The audience picked in Notifications → Send', when: 'Written in the admin: sent now or at a scheduled time', often: 'When the team sends one' },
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

// Clicks: the app sends the PostHog event notification_opened when a notification is tapped
// (app lib/pushOpen.js) with { kind, token_hash, received_at }. token_hash = this FNV-1a hash of the
// phone's push token — keep it identical to the app's tokenHash.
export function tokenHash(token) {
  const s = String(token || '');
  if (!s) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// opens: [{ token_hash, kind, at, received_at }] → Map(push_log row → opened at). Each open goes to
// the notification of the same phone and kind that was sent before it (the one closest to the
// time the phone received it, else the latest); one open per notification.
export function matchOpens(logs = [], opens = []) {
  const byKey = new Map();
  for (const l of logs) {
    if (l.status !== 'ok') continue;
    const k = `${tokenHash(l.token)}|${l.kind || 'other'}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(l);
  }
  const opened = new Map();
  for (const o of [...opens].sort((a, b) => t(a.at) - t(b.at))) {
    const list = byKey.get(`${o.token_hash}|${o.kind || 'other'}`);
    if (!list) continue;
    const before = list.filter((l) => t(l.created_at) <= t(o.at) + 2 * 60000 && !opened.has(l));
    if (!before.length) continue;
    const ref = t(o.received_at) || t(o.at);
    const best = before.reduce((a, b) => (Math.abs(t(b.created_at) - ref) < Math.abs(t(a.created_at) - ref) ? b : a));
    opened.set(best, o.at);
  }
  return opened;
}

// rows: { logs, tokens, users, prefs } · days: 7/30/90, 0 = all · now: ms · isTeam(email) → bool
export function summarizePush({ logs = [], tokens = [], users = [], prefs = [], opens = [] } = {}, { days = 30, now = 0, isTeam = () => false } = {}) {
  const since = days ? now - days * DAY : -Infinity;
  const openedAt = matchOpens(logs, opens);
  const firstOpen = opens.reduce((m, o) => (t(o.at) && (!m || t(o.at) < t(m)) ? o.at : m), null);
  const tracked = (l) => !!firstOpen && t(l.created_at) >= t(firstOpen) - DAY;   // sent after tap tracking began
  const tracking = { since: firstOpen, opens: opens.length };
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
    // a guest phone (no account) counts as one person by its token
    people: new Set(sent.map((l) => (l.user_id ? `u:${l.user_id}` : `t:${l.token}`))).size,
    ios: sent.filter((l) => plat(l) === 'ios').length,
    android: sent.filter((l) => plat(l) === 'android').length,
    opened: sent.filter((l) => openedAt.has(l)).length,
    trackedSent: sent.filter(tracked).length,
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
    guests: live.filter((k) => !k.user_id).length,   // phones without an account (migration 034)
    // guest phones that later got an account (buyer migration 034: guest_at → linked_at).
    // newAccounts = the account was CREATED after the phone allowed notifications as a guest;
    // the rest signed in to an account they already had.
    fromGuest: live.filter((k) => k.user_id && k.guest_at && k.linked_at).length,
    fromGuestNewAccounts: live.filter((k) => k.user_id && k.guest_at && k.linked_at && t(userById.get(String(k.user_id))?.created_at) >= t(k.guest_at)).length,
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
      opened: okRows.filter((l) => openedAt.has(l)).length,
      trackedSent: okRows.filter(tracked).length,
      last: okRows.reduce((m, l) => (t(l.created_at) > t(m) ? l.created_at : m), null),
    };
  }).filter((k) => k.sent || k.failed || (PUSH_KINDS[k.kind] && k.kind !== 'test'));

  // ---- people who got at least one in the range
  const byUser = new Map();
  for (const l of inRange) {
    const id = String(l.user_id);
    if (!byUser.has(id)) byUser.set(id, { sent: 0, failed: 0, opened: 0, kinds: {}, platforms: new Set(), last: null });
    const p = byUser.get(id);
    if (ok(l)) {
      p.sent++;
      if (openedAt.has(l)) p.opened++;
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
      opened: p.opened,
      kinds: Object.entries(p.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ kind: k, label: kindLabel(k), n })),
      last: p.last,
      phoneLastSeen: lastSeen.get(id) || null,
    };
  }).sort((a, b) => b.sent - a.sent || t(b.last) - t(a.last));

  // ---- every notification, newest first
  const recent = [...inRange].sort((a, b) => t(b.created_at) - t(a.created_at)).map((l) => {
    const u = userById.get(String(l.user_id)) || {};
    return {
      id: l.id || null,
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
      openedAt: openedAt.get(l) || null,
      tracked: tracked(l),
    };
  });

  return { totals, phones, kinds, people, recent, tracking };
}

