// Admin → Notifications → Allow notifications: EVERY phone with the app and its notification
// state right now (owner 2026-12-06: "live stats first — how many phones, how many allowed, not
// allowed yet, turned off on purpose and from where — then every user of the app with their
// status, phone and app version; click → all their notification activity: the card, what they
// did, where they turned them on / off, did they try to turn off and keep them on, and when the
// card comes again"). Pure — test/pushPhones.test.js. Data: lib/pushPhonesData.js.
//
// A phone = one app install (install_id). Three sources, joined by install:
//   pings   the app's "opened" pings (PostHog app_opened): platform, app version, last open, account
//   tokens  push_tokens: linked for notifications (enabled) or not; old app versions had no
//           install_id → such a token is its own phone
//   events  push_ask_events: the card / Account switch / phone-settings steps (lib/pushAskStats.js)
// Status now:
//   on            linked for notifications (or its last step turned them on)
//   off_app       turned off in the app (Account switch → "Turn off")
//   off_settings  turned off in the phone's settings
//   blocked       said no for good (only the phone's settings can turn them on)
//   said_no       said no to the phone's question (it can still ask again)
//   off_old       unlinked before steps were recorded (Dec 6 2026) — sign-out or phone settings, unknown
//   not_yet       never allowed
//   gone          the app was deleted / the phone's token expired
import { askStep, ASK_MOMENT_LABEL } from './pushAskStats.js';

const DAY = 864e5;
export const CARD_GAP_DAYS = 3;   // after "Not now" (the app's lib/pushAsk.js GAP_DAYS)

export const STATUS = {
  on: { label: 'ON', tone: 'good', text: 'Getting notifications' },
  // iPhone quiet notifications count as NOT allowed (owner 2026-12-06: "they are actually off"; the app's switch shows OFF)
  on_quiet: { label: 'Quiet only (iPhone)', tone: 'muted', text: 'Not allowed yet: gets quiet notifications only (Notification Center, no banner or sound) — the card asks them for full alerts' },
  off_app: { label: 'OFF — in the app', tone: 'bad', text: 'Turned off in the app (Account tab switch)' },
  off_settings: { label: 'OFF — in phone settings', tone: 'bad', text: 'Turned off in the phone settings' },
  off_old: { label: 'OFF — reason not recorded', tone: 'bad', text: 'Unlinked before Dec 6 (steps weren’t recorded yet: phone settings or a sign-out)' },
  blocked: { label: 'Blocked', tone: 'bad', text: 'Said no for good — only the phone settings can turn them on' },
  said_no: { label: 'Said no', tone: 'bad', text: 'Said no to the phone’s question (it can ask again)' },
  not_yet: { label: 'Not allowed yet', tone: 'muted', text: 'Never allowed notifications' },
  gone: { label: 'App deleted', tone: 'muted', text: 'The app was deleted or the phone’s token expired' },
};

const t = (iso) => Date.parse(iso) || 0;
const byTime = (a, b) => t(a.created_at) - t(b.created_at);
const ON_STEPS = ['allowed', 'os_on'];
const STATE_STEPS = ['allowed', 'os_on', 'quiet_on', 'app_off', 'os_off', 'denied'];
const isOn = (s) => s === 'on';
// ON, but quiet: the last "on" step is the automatic iPhone quiet one (no full allow since)
const quietNow = (steps) => [...steps].reverse().find((e) => ['allowed', 'os_on', 'quiet_on'].includes(e.outcome))?.outcome === 'quiet_on';

// What the phone's last steps say, when no linked token does
function statusFromSteps(steps, tokens) {
  const last = [...steps].reverse().find((e) => STATE_STEPS.includes(e.outcome));
  if (last?.outcome === 'app_off') return 'off_app';
  if (last?.outcome === 'os_off') return 'off_settings';
  if (last?.outcome === 'denied') return last.plan === 'settings' ? 'blocked' : 'said_no';
  if (last && (ON_STEPS.includes(last.outcome) || last.outcome === 'quiet_on') && !tokens.length) return quietNow(steps) ? 'on_quiet' : 'on';   // registered on another row / not yet seen
  if (tokens.some((k) => /DeviceNotRegistered/i.test(String(k.last_error || '')))) return 'gone';
  if (tokens.length) return 'off_old';   // linked once, unlinked since — before steps were logged
  return 'not_yet';
}

// When the card can show again (the app's rules: only while this phone gets no notifications, at
// most once a day, 3 days after "Not now"; it still needs a good moment in the app).
export function nextCard(status, steps = [], now = Date.now()) {
  if (status === 'on') return { when: null, text: 'Not shown — notifications are on' };
  const quietKind = status === 'on_quiet' ? 'Card → Apple’s question for full alerts (banner + sound)' : null;
  if (status === 'gone') return { when: null, text: '—' };
  const kind = quietKind || (status === 'off_settings' || status === 'blocked' || status === 'off_old'
    ? '“Your notifications are blocked” card → Open settings'
    : status === 'off_app' ? 'Card → turns them back on at once' : 'Card → the phone’s Allow question');
  const shown = steps.filter((e) => e.outcome === 'shown');
  const lastShown = shown.length ? Math.max(...shown.map((e) => t(e.created_at))) : 0;
  if (!lastShown) return { when: null, kind, text: 'At their next good moment (never seen it)' };
  const later = steps.some((e) => e.outcome === 'later');
  const at = lastShown + (later ? CARD_GAP_DAYS : 1) * DAY;
  if (at <= now) return { when: null, kind, text: 'At their next good moment (can show now)' };
  return { when: new Date(at).toISOString(), kind, text: 'From this date, at their next good moment' };
}

// One phone's story in a few lines
export function phoneSummary(p) {
  const s = p.steps;
  const lines = [];
  const quiet = s.find((e) => e.outcome === 'quiet_on');
  if (quiet) lines.push({ tone: 'good', text: 'Quiet notifications switched on automatically (iPhone, no pop-up)', at: quiet.created_at });
  const lastOn = [...s].reverse().find((e) => ON_STEPS.includes(e.outcome));
  if (lastOn) lines.push({ tone: 'good', text: `Last turned ON: ${askStep(lastOn).detail || askStep(lastOn).title}`, at: lastOn.created_at });
  else if (p.status === 'on') lines.push({ tone: 'good', text: 'ON since they installed (allowed before steps were recorded)', at: p.tokenSince });
  const lastOff = [...s].reverse().find((e) => e.outcome === 'app_off' || e.outcome === 'os_off');
  if (lastOff) lines.push({ tone: 'bad', text: lastOff.outcome === 'app_off' ? 'Last turned OFF: in the app (Account tab switch → “Turn off”)' : 'Last turned OFF: in the phone settings', at: lastOff.created_at });
  const tries = s.filter((e) => e.outcome === 'off_asked').length;
  if (tries) {
    const kept = s.filter((e) => e.outcome === 'kept_on').length;
    const off = s.filter((e) => e.outcome === 'app_off').length;
    const lastChoice = [...s].reverse().find((e) => e.outcome === 'kept_on' || e.outcome === 'app_off');
    lines.push({
      tone: lastChoice?.outcome === 'kept_on' ? 'good' : 'bad',
      text: `Tried to turn them off ${tries}× — chose “Keep them on” ${kept}×, “Turn off” ${off}×${lastChoice ? ` (last: ${lastChoice.outcome === 'kept_on' ? 'kept them on' : 'turned off'})` : ''}`,
      at: lastChoice?.created_at || null,
    });
  }
  const shown = s.filter((e) => e.outcome === 'shown');
  if (shown.length) {
    const later = s.filter((e) => e.outcome === 'later').length;
    const moments = [...new Set(shown.map((e) => ASK_MOMENT_LABEL[e.moment] || ASK_MOMENT_LABEL.unknown))];
    lines.push({ tone: 'muted', text: `Saw the card ${shown.length}× (${moments.join(', ').toLowerCase()}) — “Not now” ${later}×`, at: shown[shown.length - 1].created_at });
  }
  const no = s.filter((e) => e.outcome === 'denied').length;
  if (no) lines.push({ tone: 'bad', text: `Said no ${no}×`, at: [...s].reverse().find((e) => e.outcome === 'denied').created_at });
  return lines;
}

// One phone recorded as two installs (owner 2026-12-06: "why does Mónica García appear twice"):
// app versions before the getInstall fix made the install id up to three times at the very first
// launch (the "opened" ping, analytics and notifications each asked at the same moment and each
// saved a new one). The tell: an install that did something (linked for notifications / a card
// step) BEFORE its id ever sent an "opened" ping — a real install always pings first, at launch.
// It joins the install that pinged at that first launch: same phone system and app version, the
// same account (or none), first ping at most 30 min before, and that install stopped pinging
// before this one started (one id at a time). Only when exactly one install fits.
export const SPLIT_MS = 30 * 60e3;
export function joinSplitInstalls(phones, { later, earlier }) {
  const all = [...phones.values()];
  const firstAct = (p) => Math.min(...[...p.tokens.map((k) => t(k.created_at)), ...p.steps.map((e) => t(e.created_at))].filter(Boolean));
  for (const y of all) {
    if (!y.install || y.joined) continue;
    const act = firstAct(y);
    if (!Number.isFinite(act)) continue;
    if (y.pingFirst && t(y.pingFirst) <= act + 60e3) continue;   // pinged first → its own install
    const fits = all.filter((x) => x !== y && x.install && !x.joined && x.pingFirst && x.platform && x.platform === y.platform
      && (!x.version || !y.version || x.version === y.version)
      && t(x.pingFirst) <= act + 60e3 && act - t(x.pingFirst) <= SPLIT_MS
      && (!x.userId || !y.userId || x.userId === y.userId)
      && !(y.pingFirst && t(x.pingLast) > t(y.pingFirst)));
    const same = fits.filter((x) => x.userId && x.userId === y.userId);
    const x = same.length === 1 ? same[0] : fits.length === 1 ? fits[0] : null;
    if (!x) continue;
    x.tokens.push(...y.tokens); x.steps.push(...y.steps); x.installs.push(...y.installs);
    x.userId = x.userId || y.userId; x.team = x.team || y.team; x.version = x.version || y.version;
    x.firstAt = earlier(x.firstAt, y.firstAt); x.lastAt = later(x.lastAt, y.lastAt);
    x.pingFirst = earlier(x.pingFirst, y.pingFirst); x.pingLast = later(x.pingLast, y.pingLast);
    if (y.pingLast && t(y.pingLast) >= t(x.pingLast)) { x.version = y.version || x.version; }   // y is the id in use now
    y.joined = true;
    phones.delete(y.key);
  }
}

// pings: [{ install_id, platform, app_version, user_id, first_at, last_at, team }]
// tokens: push_tokens rows · events: push_ask_events rows · nameOf(user_id) → { name, team }
export function buildPhones({ pings = [], tokens = [], events = [], nameOf = () => null, now = Date.now() } = {}) {
  const phones = new Map();
  const get = (key) => {
    if (!phones.has(key)) phones.set(key, { key, install: key.startsWith('dev:') ? null : key, platform: null, version: null, userId: null, firstAt: null, lastAt: null, team: false, tokens: [], steps: [], pingFirst: null, pingLast: null, installs: key.startsWith('dev:') ? [] : [key] });
    return phones.get(key);
  };
  const later = (a, b) => (!a ? b : !b ? a : t(a) >= t(b) ? a : b);
  const earlier = (a, b) => (!a ? b : !b ? a : t(a) <= t(b) ? a : b);
  for (const g of pings) {
    if (!g?.install_id) continue;
    const p = get(String(g.install_id));
    p.platform = g.platform || p.platform; p.version = g.app_version || p.version; p.userId = g.user_id || p.userId;
    p.firstAt = earlier(p.firstAt, g.first_at); p.lastAt = later(p.lastAt, g.last_at); p.team = p.team || !!g.team;
    p.pingFirst = earlier(p.pingFirst, g.first_at); p.pingLast = later(p.pingLast, g.last_at);
  }
  // One phone = one install. Tokens from app versions before install ids (one per re-register)
  // are one phone per account + system + model, and join that phone's install when it has one —
  // so a phone is never counted twice (owner 2026-12-06: "the real current numbers").
  const devKey = (k) => `dev:${k.user_id || k.id}|${k.platform || ''}|${k.device_name || ''}`;
  const installOfDev = new Map();
  for (const k of tokens) if (k.install_id && k.user_id) installOfDev.set(devKey(k), String(k.install_id));
  for (const k of tokens) {
    const p = get(k.install_id ? String(k.install_id) : installOfDev.get(devKey(k)) || devKey(k));
    p.tokens.push(k);
    p.platform = p.platform || k.platform || null;
    p.version = p.version || k.app_version || null;
    if (!p.userId && k.user_id && k.enabled !== false) p.userId = k.user_id;
    p.firstAt = earlier(p.firstAt, k.created_at); p.lastAt = later(p.lastAt, k.last_seen_at);
  }
  for (const e of events) {
    if (!e?.install_id) continue;
    const p = get(String(e.install_id));
    p.steps.push(e);
    p.platform = p.platform || e.platform || null;
    p.version = p.version || e.app_version || null;
    if (!p.userId && e.user_id) p.userId = e.user_id;
    p.lastAt = later(p.lastAt, e.created_at);
  }
  joinSplitInstalls(phones, { later, earlier });

  const list = [...phones.values()].map((p) => {
    p.steps.sort(byTime);
    const linked = p.tokens.filter((k) => k.enabled !== false && !k.last_error);
    const status = linked.length ? (quietNow(p.steps) ? 'on_quiet' : 'on') : statusFromSteps(p.steps, p.tokens);
    const who = p.userId ? nameOf(p.userId) : null;
    const out = {
      key: p.key, install: p.install, installs: p.installs, platform: p.platform || 'unknown', version: p.version,
      userId: p.userId || null, name: who?.name || null, email: who?.email || null,
      team: p.team || !!who?.team,
      firstAt: p.firstAt, lastAt: p.lastAt, status, ...STATUS[status],
      tokenSince: linked.length ? linked.map((k) => k.created_at).sort()[0] : null,
      steps: [...p.steps].reverse().map((e) => ({ at: e.created_at, outcome: e.outcome, ...askStep(e), version: e.app_version || null })),
      next: nextCard(status, p.steps, now),
    };
    out.summary = phoneSummary({ ...out, steps: p.steps });
    return out;
  }).sort((a, b) => t(b.lastAt) - t(a.lastAt));

  return { totals: phoneTotals(list), phones: list };
}

// The live numbers of a list of phones (any country / phone filter): each phone once, by its
// state now. Team phones and deleted apps are not in "phones".
export function phoneTotals(list = []) {
  const real = list.filter((p) => !p.team && p.status !== 'gone');
  const count = (f) => real.filter(f).length;
  return {
    phones: real.length,
    ios: count((p) => p.platform === 'ios'),
    android: count((p) => p.platform === 'android'),
    on: count((p) => isOn(p.status)),
    onQuiet: count((p) => p.status === 'on_quiet'),
    onIos: count((p) => isOn(p.status) && p.platform === 'ios'),
    onAndroid: count((p) => isOn(p.status) && p.platform === 'android'),
    notYet: count((p) => ['not_yet', 'said_no', 'blocked', 'on_quiet'].includes(p.status)),
    saidNo: count((p) => ['said_no', 'blocked'].includes(p.status)),
    turnedOff: count((p) => ['off_app', 'off_settings', 'off_old'].includes(p.status)),
    offOld: count((p) => p.status === 'off_old'),
    offApp: count((p) => p.status === 'off_app'),
    offSettings: count((p) => p.status === 'off_settings'),
    keptOn: count((p) => p.steps.some((s) => s.outcome === 'kept_on')),
    gone: list.filter((p) => !p.team && p.status === 'gone').length,
    team: list.filter((p) => p.team).length,
  };
}
