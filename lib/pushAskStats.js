// Admin → Notifications → Allow (owner 2026-12-06): how many phones allowed notifications, after
// which moment, and when. Rows: push_ask_events (buyer migration 036), written by the app's card
// (shown / later / allowed / denied) and the Account-tab switch. Pure — test/pushAskStats.test.js.
// A phone = its app install (install_id; an event without one counts on its own). Team accounts
// are left out of the numbers and marked in the list. os_off / os_on = notifications turned off /
// on again in the phone's own settings (the app then unlinks / links the phone; owner 2026-12-06).

export const ASK_MOMENT_LABEL = {
  login: 'After signing in', save: 'After saving a listing', search: 'After a search',
  browse: 'After viewing 3 listings / pins', scroll: 'After scrolling the list', contact: 'After contacting a seller',
  share: 'After sharing a listing', type: 'After choosing buyer / seller', zoom: 'After zooming the map 3 times',
  pan: 'After moving the map 3 times', switch: 'Account tab switch', settings: 'Phone settings', unknown: 'Unknown',
};
const ORDER = Object.keys(ASK_MOMENT_LABEL);

// One logged step in plain English (owner 2026-12-06: "record every user's activity on the
// notification pathway — when they turned off, whether in the app or in the phone settings").
// tone: good (notifications on) / bad (off or refused) / muted. Used by the Allow tab's "Every
// step" list and each user's "Messages & activity" timeline (lib/userTimeline.js).
//   off_asked / kept_on / app_off: the app's turn-off pop-up (Account tab switch OFF → "Turn off
//   notifications?" → "Keep them on" / "Turn off"), app 2026-12-06.
export function askStep(e = {}) {
  const where = ASK_MOMENT_LABEL[e.moment] || '';
  const card = (x) => (where && e.moment !== 'switch' && e.moment !== 'settings' ? `${x} · ${where}` : x);
  const viaSwitch = e.moment === 'switch';
  switch (e.outcome) {
    case 'quiet_on': return { title: 'Quiet notifications switched on automatically', detail: 'iPhone, no pop-up — they arrive silently in Notification Center (no banner, no sound)', tone: 'good' };
    case 'shown': return { title: e.plan === 'quiet' ? 'Saw the card "Turn on notifications" (to get full alerts, were quiet)' : e.plan === 'settings' ? 'Saw the card "Your notifications are blocked"' : e.plan === 'done' ? 'Saw the card "Turn on notifications" (switched off in the app)' : 'Saw the card "Turn on notifications"', detail: where, tone: 'muted' };
    case 'later': return { title: 'Tapped "Not now" on the card', detail: card('Card comes back in 3 days'), tone: 'muted' };
    case 'allowed': return {
      title: 'Turned notifications ON',
      detail: e.moment === 'settings' ? (e.plan === 'quiet' ? 'In the phone settings — from quiet to full alerts' : 'In the phone settings')
        : e.plan === 'quiet' ? (viaSwitch ? 'Account tab → full alerts (were quiet)' : card('Card → full alerts (were quiet)'))
        : viaSwitch ? (e.plan === 'settings' ? 'Account tab switch → phone settings' : 'Account tab switch')
        : e.plan === 'settings' ? card('Card → phone settings') : e.plan === 'done' ? card('Card (were off in the app)') : card('Card → said yes to the phone'),
      tone: 'good',
    };
    case 'denied': return {
      title: e.plan === 'settings' ? 'Went to phone settings but left them off' : 'Said no to the phone’s question',
      detail: viaSwitch ? 'Account tab switch' : card('Card'), tone: 'bad',
    };
    case 'os_off': return { title: 'Turned notifications OFF in the phone settings', detail: 'Phone unlinked — nothing is sent', tone: 'bad' };
    case 'os_on': return { title: 'Turned notifications ON in the phone settings', detail: 'Phone linked again', tone: 'good' };
    case 'off_asked': return { title: 'Tapped the switch OFF — saw "Turn off notifications?"', detail: 'Account tab', tone: 'muted' };
    case 'kept_on': return { title: 'Chose "Keep them on"', detail: 'Turn-off pop-up · stayed on', tone: 'good' };
    case 'app_off': return { title: 'Turned notifications OFF in the app', detail: 'Chose "Turn off" · phone unlinked — nothing is sent', tone: 'bad' };
    case 'off_reason': return { title: `Said why they turned off: ${OFF_REASON_LABEL[e.plan] || 'typed a reason'}`, detail: e.text ? `They typed “${e.text}”` : 'Nothing typed', tone: 'muted' };
    default: return { title: String(e.outcome || 'Notification step'), detail: where, tone: 'muted' };
  }
}
const DAY = 864e5;

// The reason card after turning them off in the app (owner 2026-12-06): the reason key is in
// plan; their words are in the Feedback row the website wrote at the SAME moment (source
// 'notifications_off', message "Turned off notifications — <reason>. <words>").
export const OFF_REASON_LABEL = {
  too_many: 'Too many notifications', not_useful: 'Not useful / not for them', found: 'Already found what they were looking for',
  other_way: 'Prefers WhatsApp or email', other: 'Other reason',
};
export const offWords = (msg) => String(msg || '').replace(/^Turned off notifications(?: — [^.]*)?\.\s*/, '').trim();
export function withOffWords(events = [], feedback = []) {
  const by = new Map(feedback.filter((f) => f?.source === 'notifications_off' && f.created_at).map((f) => [Date.parse(f.created_at), offWords(f.message)]));
  return events.map((e) => (e?.outcome === 'off_reason' ? { ...e, text: by.get(Date.parse(e.created_at)) || '' } : e));
}
const phoneOf = (e) => e.install_id || `ev:${e.id}`;

// Team = a team account OR a team phone (isTeamInstall: e.g. opened from Pakistan, as a guest) —
// owner 2026-12-06: never counted and never listed here (the phone list has its own Team filter).
export function summarizeAsks(events = [], { days = 30, now = Date.now(), isTeamUser = () => false, isTeamInstall = () => false } = {}) {
  const from = days ? now - days * DAY : 0;
  const inRange = events.filter((e) => Date.parse(e.created_at) >= from);
  const team = (e) => !!((e.user_id && isTeamUser(e.user_id)) || (e.install_id && isTeamInstall(String(e.install_id))));
  const real = inRange.filter((e) => !team(e));

  const firstShown = new Map();   // phone → first time it saw the card (all time, to say "after when")
  for (const e of events) if (e.outcome === 'shown') { const p = phoneOf(e); const t = Date.parse(e.created_at); if (!firstShown.has(p) || t < firstShown.get(p)) firstShown.set(p, t); }

  // every number counts PHONES (each once), never taps (owner 2026-12-06: "don't add them up")
  const rows = new Map(ORDER.map((m) => [m, { moment: m, label: ASK_MOMENT_LABEL[m], shown: new Set(), allowed: new Set(), later: new Set(), denied: new Set() }]));
  const allowedPhones = new Map();   // phone → its first 'allowed' event in the range
  for (const e of real) {
    const r = rows.get(ASK_MOMENT_LABEL[e.moment] ? e.moment : 'unknown');
    const p = phoneOf(e);
    if (e.outcome === 'shown') r.shown.add(p);
    else if (e.outcome === 'later') r.later.add(p);
    else if (e.outcome === 'denied') r.denied.add(p);
    else if (e.outcome === 'allowed') {
      r.allowed.add(p);
      const prev = allowedPhones.get(p);
      if (!prev || Date.parse(e.created_at) < Date.parse(prev.created_at)) allowedPhones.set(p, e);
    }
  }
  const byMoment = [...rows.values()]
    .map((r) => ({ moment: r.moment, label: r.label, shown: r.shown.size, allowed: r.allowed.size, later: r.later.size, denied: r.denied.size, rate: r.shown.size ? r.allowed.size / r.shown.size : null }))
    .filter((r) => r.shown || r.allowed || r.later || r.denied)
    .sort((a, b) => b.allowed - a.allowed || b.shown - a.shown);

  const shownPhones = new Set(real.filter((e) => e.outcome === 'shown').map(phoneOf));
  const allowed = [...allowedPhones.values()];
  const totals = {
    allowedPhones: allowed.length,
    ios: allowed.filter((e) => e.platform === 'ios').length,
    android: allowed.filter((e) => e.platform === 'android').length,
    signedIn: allowed.filter((e) => e.user_id).length,
    shownPhones: shownPhones.size,
    cardsShown: real.filter((e) => e.outcome === 'shown').length,
    later: new Set(real.filter((e) => e.outcome === 'later').map(phoneOf)).size,
    denied: new Set(real.filter((e) => e.outcome === 'denied').map(phoneOf)).size,
    rate: shownPhones.size ? allowed.filter((e) => e.moment !== 'switch' && shownPhones.has(phoneOf(e))).length / shownPhones.size : null,
    osOff: new Set(real.filter((e) => e.outcome === 'os_off').map(phoneOf)).size,
    osOn: new Set(real.filter((e) => e.outcome === 'os_on').map(phoneOf)).size,
    offAsked: new Set(real.filter((e) => e.outcome === 'off_asked').map(phoneOf)).size,
    keptOn: new Set(real.filter((e) => e.outcome === 'kept_on').map(phoneOf)).size,
    appOff: new Set(real.filter((e) => e.outcome === 'app_off').map(phoneOf)).size,
  };

  // per day, newest first (days with something only)
  const dayKey = (iso) => String(iso).slice(0, 10);
  const perDay = new Map();
  for (const e of allowed) perDay.set(dayKey(e.created_at), (perDay.get(dayKey(e.created_at)) || 0) + 1);
  const byDay = [...perDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, n]) => ({ day, allowed: n }));

  // every phone that allowed (not team), newest first
  const allAllowed = new Map();
  for (const e of real) if (e.outcome === 'allowed') { const p = phoneOf(e); const prev = allAllowed.get(p); if (!prev || Date.parse(e.created_at) < Date.parse(prev.created_at)) allAllowed.set(p, e); }
  const recent = [...allAllowed.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map((e) => {
    const first = firstShown.get(phoneOf(e));
    return {
      at: e.created_at, moment: e.moment || 'unknown', label: ASK_MOMENT_LABEL[e.moment] || ASK_MOMENT_LABEL.unknown,
      platform: e.platform || null, user_id: e.user_id || null, team: team(e), times: e.times || null, cc: e.cc || null,
      afterMs: first != null ? Math.max(0, Date.parse(e.created_at) - first) : null,
    };
  });
  // every step of every phone (not team), newest first
  const log = [...real].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map((e) => ({
    at: e.created_at, outcome: e.outcome, ...askStep(e), platform: e.platform || null,
    user_id: e.user_id || null, team: team(e), phone: e.install_id ? String(e.install_id).slice(-6) : null, cc: e.cc || null,
  }));
  return { totals, byMoment, byDay, recent, log };
}

// "right away" / "after 3 hours" / "after 2 days"
export function afterText(ms) {
  if (ms == null) return '—';
  if (ms < 2 * 60e3) return 'right away';
  if (ms < 3600e3) return `after ${Math.round(ms / 60e3)} min`;
  if (ms < DAY) return `after ${Math.round(ms / 3600e3)} h`;
  const d = Math.round(ms / DAY);
  return `after ${d} day${d === 1 ? '' : 's'}`;
}
