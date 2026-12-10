// Advertisers → Report automation (pure — test/advertiserReports.test.js). Each advertiser client
// (all ad_campaigns rows with the same "advertiser" name, like the Clients page) can get a report
// emailed after launch: Day 0–7, Day 7–14, Day 14–30 (editable milestones), then, with "Keep in
// loop", one every N days (Day 30–60, 60–90, …). lib/advertiserReports.js reads the data, builds
// the PDF / CSV and sends; this file decides the windows, fills the email and builds the CSV.
//
// Each client has its own sending mode, set on the page (no env): 'test' (the default for every
// client) -> automatic reports go ONLY to that client's test addresses (omar@airosofts.com unless
// changed) with "[TEST]" in the subject; 'live' -> they go to the client's own recipients. "Send
// test now" always goes to the test addresses, never to the client. Going live only sends periods
// that end on or after the go-live day (older ones: Download).
//
// Settings live in the country DB's `automations` row 'advertiser_reports' (free_tiers[0] =
// { advertisers: { <slug>: settings }, history: [...] }; enabled stays false so no automation
// engine runs it — same no-new-table pattern as 'alerts_notify' / 'email_forwarding').
//
// Advertiser reports share TOTALS only: never visitor IPs, emails, phones, account names or the
// click log. Our own team's visits (Pakistan) are dropped before counting (lib/adsAdmin keepEvent).

export const REPORTS_ROW = 'advertiser_reports';
export const DEFAULT_MILESTONES = [7, 14, 30];
export const DEFAULT_LOOP_EVERY = 30;
export const HISTORY_CAP = 50;
export const MAX_DUE_PER_RUN = 3;
export const TEST_ADDRESS = 'omar@airosofts.com';
export const FORMATS = ['pdf', 'csv', 'both'];
export const LANGS = ['es', 'en', 'both'];
// 'both' (owner 2026-12-10): the email text and the CSV in Spanish, plus a Spanish AND an English PDF.
export const reportLangs = (lang) => (lang === 'both' ? ['es', 'en'] : [lang === 'en' ? 'en' : 'es']);
export const mainLang = (lang) => reportLangs(lang)[0];
export const MODES = ['test', 'live'];

// What a report can contain = the three blocks of the advertiser dashboard (owner 2026-12-08):
// the four totals, Website vs mobile app, Part of the day.
export const SECTIONS = [
  { key: 'summary', label: 'Totals', hint: 'views, people reached, WhatsApp chats, website visits' },
  { key: 'sources', label: 'Website vs mobile app', hint: 'views, people, WhatsApp chats, website visits, clicks for each' },
  { key: 'dayparts', label: 'Part of the day', hint: 'early morning, morning, afternoon, evening, night' },
];
export const SECTION_KEYS = SECTIONS.map((s) => s.key);
export const PLACEHOLDERS = [
  ['advertiser', 'advertiser name'], ['period', 'e.g. Día 0–7'], ['from', 'first day'], ['to', 'last day'],
  ['views', 'views'], ['people', 'people reached'], ['clicks', 'all clicks'], ['whatsapp', 'WhatsApp chats'],
  ['website', 'website visits'], ['ctr', 'click rate'], ['country', 'country'],
];

export const DEFAULT_SUBJECT = 'Reporte de {advertiser} en Casa-Libre: {period} ({from} al {to})';
export const DEFAULT_BODY = [
  'Hola, equipo de {advertiser}:',
  '',
  'Les compartimos el reporte de su publicidad en Casa-Libre para el período {period}, del {from} al {to}.',
  '',
  'Resumen del período:',
  '- Vistas del anuncio: {views}',
  '- Personas alcanzadas: {people}',
  '- Chats de WhatsApp: {whatsapp}',
  '- Visitas a su sitio web: {website}',
  '- Tasa de clics: {ctr}',
  '',
  'El detalle completo está en el archivo adjunto.',
  '',
  'Ante cualquier consulta, respondan a este correo y con gusto los ayudamos.',
  '',
  'Saludos cordiales,',
  'Equipo de Casa-Libre',
].join('\n');
// Shown under the editor so the owner can read the default (not sent anywhere).
export const DEFAULT_SUBJECT_EN = '{advertiser} report on Casa-Libre: {period} ({from} to {to})';
export const DEFAULT_BODY_EN = [
  'Hello, {advertiser} team:',
  '',
  'Here is the report of your advertising on Casa-Libre for the period {period}, from {from} to {to}.',
  '',
  'Summary of the period:',
  '- Ad views: {views}',
  '- People reached: {people}',
  '- WhatsApp chats: {whatsapp}',
  '- Visits to your website: {website}',
  '- Click rate: {ctr}',
  '',
  'The full detail is in the attached file.',
  '',
  'If you have any questions, reply to this email and we will gladly help.',
  '',
  'Kind regards,',
  'The Casa-Libre team',
].join('\n');

// ── small helpers ───────────────────────────────────────────────────────────────────────────
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const isDate = (v) => DATE.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
export const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const clampInt = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt; };
const txt = (v, n) => String(v ?? '').replace(/\r\n/g, '\n').slice(0, n);

export function parseEmails(v, max = 20) {
  const list = (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x) => String(x).trim().toLowerCase()).filter((x) => EMAIL.test(x));
  return [...new Set(list)].slice(0, max);
}

// "7, 14, 30" or [7, 14, 30] → sorted, unique whole days (1–3650). Empty → the defaults.
export function normalizeMilestones(v) {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map((x) => Math.round(Number(x))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 3650);
  const out = [...new Set(list)].sort((a, b) => a - b).slice(0, 20);
  return out.length ? out : [...DEFAULT_MILESTONES];
}

// Anything stored / posted → clean settings for one advertiser.
export function normalizeSettings(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const sections = Array.isArray(r.sections) ? SECTION_KEYS.filter((k) => r.sections.includes(k)) : [...SECTION_KEYS];
  const sent = {};
  if (r.sent && typeof r.sent === 'object') for (const [k, v] of Object.entries(r.sent)) if (/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(k) && v) sent[k] = v;
  return {
    enabled: r.enabled === true,
    mode: r.mode === 'live' ? 'live' : 'test',
    recipients: parseEmails(r.recipients),
    testRecipients: parseEmails(r.testRecipients).length ? parseEmails(r.testRecipients) : [TEST_ADDRESS],
    liveOn: r.mode === 'live' && isDate(r.liveOn) ? r.liveOn : null,
    format: FORMATS.includes(r.format) ? r.format : 'pdf',
    sections: sections.length ? sections : ['summary'],
    milestones: normalizeMilestones(r.milestones),
    loop: r.loop !== false,
    loopEvery: clampInt(r.loopEvery, 1, 365, DEFAULT_LOOP_EVERY),
    lang: LANGS.includes(r.lang) ? r.lang : 'es',
    launchOn: isDate(r.launchOn) ? r.launchOn : null,
    enabledOn: isDate(r.enabledOn) ? r.enabledOn : null,
    subject: txt(r.subject, 300).trim() || DEFAULT_SUBJECT,
    body: txt(r.body, 6000).trim() || DEFAULT_BODY,
    sent,
    updatedBy: r.updatedBy ? String(r.updatedBy).slice(0, 120) : null,
    updatedAt: r.updatedAt || null,
  };
}

// What the page saves over the stored settings: keeps `sent`; stamps enabledOn the day it is
// switched on and liveOn the day it goes live (periods that ended before those days are never
// emailed — use Download for those).
export function mergeSettings(stored, posted = {}, { today, by = null, at = new Date().toISOString() } = {}) {
  const cur = normalizeSettings(stored);
  const next = normalizeSettings({ ...cur, ...posted, sent: cur.sent, enabledOn: cur.enabledOn, liveOn: cur.liveOn });
  if (next.enabled && !cur.enabled) next.enabledOn = today || null;
  if (!next.enabled) next.enabledOn = null;
  if (next.mode === 'live' && !cur.liveOn) next.liveOn = today || null;
  if (next.mode !== 'live') next.liveOn = null;
  return { ...next, updatedBy: by, updatedAt: at };
}

export function readState(row) {
  const s = row && Array.isArray(row.free_tiers) && row.free_tiers[0] && typeof row.free_tiers[0] === 'object' ? row.free_tiers[0] : {};
  const advertisers = {};
  if (s.advertisers && typeof s.advertisers === 'object') for (const [slug, v] of Object.entries(s.advertisers)) advertisers[slug] = normalizeSettings(v);
  return { advertisers, history: Array.isArray(s.history) ? s.history.slice(0, HISTORY_CAP) : [] };
}

export const pushHistory = (history = [], entry, cap = HISTORY_CAP) => [entry, ...(history || [])].slice(0, cap);

// ── windows ──────────────────────────────────────────────────────────────────────────────────
export const windowKey = (w) => `${w.from}..${w.to}`;
export function periodLabel(w, lang = 'es') {
  const word = lang === 'en' ? 'Day' : 'Día';
  return `${word} ${w.fromDay}–${w.toDay}${w.partial ? (lang === 'en' ? ' (so far)' : ' (hasta hoy)') : ''}`;
}

// launch 'YYYY-MM-DD' → every report window up to `until` (a date; windows that START after it are
// left out). A window covers the days launch+fromDay … launch+toDay-1 and is finished on
// launch+toDay (`endsOn`), the day its report goes out.
export function reportWindows({ launch, milestones = DEFAULT_MILESTONES, loop = true, every = DEFAULT_LOOP_EVERY, until = null, max = 200 } = {}) {
  if (!isDate(launch)) return [];
  const ms = normalizeMilestones(milestones);
  const out = [];
  const make = (fromDay, toDay) => {
    const w = { fromDay, toDay, from: addDays(launch, fromDay), to: addDays(launch, toDay - 1), endsOn: addDays(launch, toDay) };
    return { ...w, key: windowKey(w) };
  };
  let prev = 0;
  for (const m of ms) { out.push(make(prev, m)); prev = m; }
  const step = clampInt(every, 1, 365, DEFAULT_LOOP_EVERY);
  if (loop && until) {
    while (out.length < max) {
      const w = make(prev, prev + step);
      if (w.from > until) break;
      out.push(w); prev += step;
    }
  }
  return out.slice(0, max);
}

// launch date of an advertiser = the earliest start (starts_on, else the day it was created, in the
// country's local time). endOn = when EVERY ad is ended or cancelled, the last of those days; else null.
export function advertiserDates(ads = [], localDate = (iso) => String(iso || '').slice(0, 10)) {
  const starts = ads.map((a) => (isDate(a.starts_on) ? a.starts_on : a.created_at ? localDate(a.created_at) : null)).filter(isDate).sort();
  const ends = ads.map((a) => {
    if (a.status === 'cancelled') return a.cancelled_at ? localDate(a.cancelled_at) : isDate(a.ends_on) ? a.ends_on : a.updated_at ? localDate(a.updated_at) : null;
    return isDate(a.ends_on) ? a.ends_on : null;
  });
  const endOn = ads.length && ends.every(isDate) ? [...ends].sort().pop() : null;
  return { launch: starts[0] || null, endOn };
}

// sent[key]: '<iso>' = emailed to the advertiser · 'redirect <iso>' = emailed only to the test
// addresses (test mode) · 'sending <iso>' = claimed by a run in progress. A test-only send counts as
// done while the client is in test mode; after going live, windows ending on/after the go-live day
// are sent to the client (it never got them), older ones are not.
export const sentKind = (v) => (!v ? null : /^redirect /.test(v) ? 'redirect' : /^sending /.test(v) ? 'sending' : 'sent');

// Every window with its state for the page: sent / sent_test / sending / due / upcoming / off /
// before_on (ended before the switch-on day) / before_live (ended before going live, never sent to
// the client) / after_end (the advertiser had ended).
export function scheduleView(settings, { launch, endOn = null, today }) {
  const s = normalizeSettings(settings);
  const start = s.launchOn || launch;
  const live = s.mode === 'live';
  return reportWindows({ launch: start, milestones: s.milestones, loop: s.loop, every: s.loopEvery, until: today }).map((w) => {
    const sent = s.sent[w.key] || null;
    const kind = sentKind(sent);
    const beforeLive = live && !!s.liveOn && w.endsOn < s.liveOn;
    let state;
    if (kind === 'sent' || kind === 'sending') state = kind;
    else if (kind === 'redirect' && (!live || beforeLive)) state = 'sent_test';
    else if (endOn && w.from > endOn) state = 'after_end';
    else if (w.endsOn > today) state = 'upcoming';
    else if (!s.enabled) state = 'off';
    else if (s.enabledOn && w.endsOn < s.enabledOn) state = 'before_on';
    else if (beforeLive) state = 'before_live';
    else state = 'due';
    return { ...w, state, sent };
  });
}

// Windows the daily cron should email now: switched on, has someone to send to (live: the client's
// recipients), finished, not sent yet, not before switch-on / go-live, not after the advertiser
// ended. Oldest first, at most MAX_DUE_PER_RUN.
export function dueWindows(settings, { launch, endOn = null, today }) {
  const s = normalizeSettings(settings);
  if (!s.enabled || !deliveryFor(s).to.length || !(s.launchOn || launch)) return [];
  return scheduleView(s, { launch, endOn, today }).filter((w) => w.state === 'due').slice(0, MAX_DUE_PER_RUN);
}

// "Send test now" / Download: the latest finished window; before the first one ends, the first
// window so far (partial, up to today).
export function latestWindow(settings, { launch, today }) {
  const s = normalizeSettings(settings);
  const start = s.launchOn || launch;
  const all = reportWindows({ launch: start, milestones: s.milestones, loop: s.loop, every: s.loopEvery, until: today });
  if (!all.length) return null;
  const done = all.filter((w) => w.endsOn <= today);
  if (done.length) return done[done.length - 1];
  const w = all[0];
  const to = today < w.from ? w.from : today;
  return { ...w, to, key: windowKey({ from: w.from, to }), partial: true };
}

// A window picked on the page ('YYYY-MM-DD..YYYY-MM-DD') → that window (or null).
export function findWindow(settings, { launch, today }, key) {
  const s = normalizeSettings(settings);
  const all = reportWindows({ launch: s.launchOn || launch, milestones: s.milestones, loop: s.loop, every: s.loopEvery, until: today });
  return all.find((w) => w.key === key && w.endsOn <= today) || null;
}

// Who gets it (per client, from the page). Test mode, or the "Send test now" button -> only the
// client's test addresses, "[TEST] " subject. Live -> the client's recipients.
export function deliveryFor(settings, { test = false } = {}) {
  const s = normalizeSettings(settings);
  if (test || s.mode !== 'live') return { to: s.testRecipients, redirected: true, prefix: '[TEST] ' };
  return { to: s.recipients, redirected: false, prefix: '' };
}

// ── numbers + text ───────────────────────────────────────────────────────────────────────────
export function fmtInt(v, lang = 'es') {
  const s = String(Math.round(Number(v) || 0));
  const neg = s.startsWith('-'); const d = neg ? s.slice(1) : s;
  const g = d.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'en' ? ',' : '.');
  return neg ? `-${g}` : g;
}
export function fmtPct(v, lang = 'es') {
  const p = (Number(v) || 0) * 100;
  const s = p.toFixed(p && p < 10 ? 2 : 1).replace(/\.0+$/, '');
  return `${lang === 'en' ? s : s.replace('.', ',')}%`;
}
const MONTHS = {
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
export function fmtDay(date, lang = 'es') {
  if (!isDate(date)) return String(date || '');
  const [y, m, d] = date.split('-').map(Number);
  return lang === 'en' ? `${d} ${MONTHS.en[m - 1]} ${y}` : `${d} ${MONTHS.es[m - 1]} ${y}`;
}

export function templateVars(report) {
  const lang = report.lang || 'es';
  const t = report.totals || {};
  return {
    advertiser: report.advertiser || '', period: report.period || '', from: fmtDay(report.from, lang), to: fmtDay(report.to, lang),
    views: fmtInt(t.views, lang), people: fmtInt(t.people, lang), clicks: fmtInt(t.clicks, lang),
    whatsapp: fmtInt(t.wa, lang), website: fmtInt(t.site, lang), ctr: fmtPct(t.ctr, lang), country: report.countryName || '',
  };
}

// {name} → value; unknown placeholders stay as typed.
export const fillTemplate = (tpl, vars = {}) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function emailHtml(text) {
  const paras = String(text || '').split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#111;max-width:600px">`
    + `<div style="font-size:18px;font-weight:bold;margin:0 0 18px">Casa-Libre</div>${paras}</div>`;
}

// ── the report (totals only) ──────────────────────────────────────────────────────────────────
export const LABELS = {
  es: {
    title: 'Reporte de publicidad', advertiser: 'Anunciante', period: 'Período', dates: 'Fechas', country: 'País', generated: 'Generado el',
    reportPeriod: 'Período del reporte', fromTo: (a, b) => `Del ${a} al ${b}`, dayN: (n) => (n === 1 ? '1 día' : `${n} días`),
    launch: 'Lanzamiento', sinceLaunch: 'desde el lanzamiento', soFar: 'hasta hoy', contact: 'Contacto',
    summary: 'Resumen', sources: 'Sitio web vs app móvil', dayparts: 'Momento del día',
    sourcesSub: 'De dónde vinieron las vistas y los contactos (chats de WhatsApp y visitas a su sitio web).',
    web: 'Sitio web', app: 'App móvil', email: 'Campaña de email',
    webLong: 'Sitio web (computadora + navegador del celular)', appLong: 'App móvil (iPhone + Android)',
    views: 'Vistas', people: 'Personas alcanzadas', wa: 'Chats de WhatsApp', site: 'Visitas a su sitio web', siteShort: 'Visitas al sitio',
    clicks: 'Clics totales', signedIn: 'Clics con cuenta', ctr: 'Tasa de clics',
    viewsHint: 'anuncio al menos a mitad en pantalla', peopleHint: 'personas distintas que lo vieron',
    waHint: (n) => `${n} ${n === '1' ? 'persona distinta' : 'personas distintas'}`, siteHint: (n) => `${n} ${n === '1' ? 'persona' : 'personas'} · enlaces con UTM`,
    rateLine: (rate, chat, site) => `Tasa de clics ${rate} · ${chat} ${chat === '1' ? 'persona chateó' : 'personas chatearon'} · ${site} ${site === '1' ? 'visitó' : 'visitaron'} el sitio`,
    mostTraffic: (label, range) => `Mayor tráfico: ${label.toLowerCase()} (${range})`, viewsClicks: (v, c) => `${v} vistas · ${c} clics`,
    waShort: 'WhatsApp', webShort: 'Sitio web', time: 'Momento', hours: 'Horario', source: 'Origen', noData: 'Sin datos en este período.',
    early: 'Madrugada', morning: 'Mañana', afternoon: 'Tarde', evening: 'Noche', night: 'Trasnoche',
    note: 'Una vista cuenta cuando al menos la mitad del anuncio está en pantalla (sitio web) o se muestra (app). Los clics se cuentan en nuestro servidor. Personas = cuenta de Casa-Libre o, si no inició sesión, conexión + dispositivo. No se incluyen bots ni datos personales de los visitantes.',
    to: 'al',
  },
  en: {
    title: 'Advertising report', advertiser: 'Advertiser', period: 'Period', dates: 'Dates', country: 'Country', generated: 'Generated on',
    reportPeriod: 'Report period', fromTo: (a, b) => `From ${a} to ${b}`, dayN: (n) => (n === 1 ? '1 day' : `${n} days`),
    launch: 'Launch', sinceLaunch: 'since launch', soFar: 'so far', contact: 'Contact',
    summary: 'Summary', sources: 'Website vs mobile app', dayparts: 'Part of the day',
    sourcesSub: 'Where the views and the leads (WhatsApp chats and visits to your website) came from.',
    web: 'Website', app: 'Mobile app', email: 'Email campaign',
    webLong: 'Website (desktop + phone browsers)', appLong: 'Mobile app (iPhone + Android)',
    views: 'Views', people: 'People reached', wa: 'WhatsApp chats', site: 'Website visits', siteShort: 'Website visits',
    clicks: 'All clicks', signedIn: 'Signed-in clickers', ctr: 'Click rate',
    viewsHint: 'card at least half on screen', peopleHint: 'different people who saw it',
    waHint: (n) => `${n} different ${n === '1' ? 'person' : 'people'}`, siteHint: (n) => `${n} ${n === '1' ? 'person' : 'people'} · UTM-tagged`,
    rateLine: (rate, chat, site) => `Click rate ${rate} · ${chat} ${chat === '1' ? 'person' : 'people'} chatted · ${site} visited the site`,
    mostTraffic: (label, range) => `Most traffic: ${label.toLowerCase()} (${range})`, viewsClicks: (v, c) => `${v} views · ${c} clicks`,
    waShort: 'WhatsApp', webShort: 'Website', time: 'Time of day', hours: 'Hours', source: 'Source', noData: 'No data in this period.',
    early: 'Early morning', morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Night',
    note: 'A view counts when at least half of the ad is on screen (website) or shown (app). Clicks are counted on our server. People = a Casa-Libre account or, when not signed in, connection + device. Bots and visitor personal data are not included.',
    to: 'to',
  },
};

const num = (v) => Number(v) || 0;
const rate = (clicks, views) => (views ? clicks / views : 0);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400e3) + 1;

// summarizeAdvertiser() output + sourceSplit() → the report: counts only, nothing about who.
// site: the country's website (https://casa-libre.com.py), shown with info@ as the contact.
export function buildReport({ advertiser, country = 'py', countryName = '', site = '', launch = null, window: w, summary = {}, sources = {}, lang = 'es', generatedAt = new Date().toISOString() }) {
  const L = LABELS[lang] || LABELS.es;
  const t = summary.totals || {};
  const tot = { views: num(t.views), people: num(t.people), wa: num(t.wa), site: num(t.site), waPeople: num(t.waPeople), sitePeople: num(t.sitePeople), signedIn: num(t.signedIn) };
  tot.clicks = tot.wa + tot.site; tot.ctr = rate(tot.clicks, tot.views);
  const src = (k) => {
    const o = sources[k] || {};
    const r = { key: k, label: L[k], views: num(o.views), people: num(o.people), wa: num(o.wa), site: num(o.site), waPeople: num(o.waPeople), sitePeople: num(o.sitePeople), signedIn: num(o.signedIn) };
    r.clicks = num(o.clicks) || r.wa + r.site; r.ctr = rate(r.clicks, r.views);
    return r;
  };
  return {
    lang, advertiser: String(advertiser || ''), country, countryName, site: String(site || ''), contact: 'info@casa-libre.com', generatedAt,
    launch: isDate(launch) ? launch : null,
    period: periodLabel(w, lang), from: w.from, to: w.to, fromDay: w.fromDay, toDay: w.toDay, partial: !!w.partial, days: daysBetween(w.from, w.to),
    totals: tot,
    sources: { web: src('web'), app: src('app'), email: src('email') },
    dayparts: (summary.dayparts || []).map((d) => { const wa = num(d.wa); const s2 = num(d.site); return { key: d.key, label: L[d.key] || d.label || d.key, range: d.range || '', views: num(d.views), wa, site: s2, clicks: wa + s2 }; }),
  };
}

// share of web + app (the dashboard's percentages; email clicks are outside the comparison)
export const splitPct = (report, key, side) => {
  const both = num(report.sources.web[key]) + num(report.sources.app[key]);
  return both ? Math.round((num(report.sources[side][key]) / both) * 100) : null;
};
export const topDaypart = (report) => [...report.dayparts].sort((a, b) => (b.views + b.clicks) - (a.views + a.clicks))[0] || null;

// The tables of a report (the CSV; the PDF draws the same numbers as cards): [{ key, title, head, rows }]
export function reportTables(report, sections = SECTION_KEYS) {
  const L = LABELS[report.lang] || LABELS.es;
  const lang = report.lang || 'es';
  const I = (v) => fmtInt(v, lang); const P = (v) => fmtPct(v, lang);
  const t = report.totals;
  const want = new Set(sections);
  const out = [];
  if (want.has('summary')) {
    out.push({ key: 'summary', title: L.summary, head: ['', ''], rows: [
      [L.views, I(t.views)], [L.people, I(t.people)], [L.wa, I(t.wa)], [`${L.wa} - ${lang === 'en' ? 'people' : 'personas'}`, I(t.waPeople)],
      [L.site, I(t.site)], [`${L.site} - ${lang === 'en' ? 'people' : 'personas'}`, I(t.sitePeople)], [L.clicks, I(t.clicks)], [L.ctr, P(t.ctr)],
    ] });
  }
  if (want.has('sources')) {
    const cols = [['views', L.views], ['people', L.people], ['wa', L.wa], ['site', L.siteShort], ['clicks', L.clicks], ['signedIn', L.signedIn]];
    const sides = ['web', 'app', ...(report.sources.email.clicks ? ['email'] : [])];
    out.push({ key: 'sources', title: L.sources, head: [L.source, ...cols.map((c) => c[1]), L.ctr], rows: sides.map((k) => {
      const o = report.sources[k];
      return [o.label, ...cols.map(([key]) => I(o[key])), k === 'email' ? '-' : P(o.ctr)];
    }) });
  }
  if (want.has('dayparts')) out.push({ key: 'dayparts', title: L.dayparts, head: [L.time, L.hours, L.views, L.waShort, L.webShort, L.clicks], rows: report.dayparts.map((d) => [d.label, d.range, I(d.views), I(d.wa), I(d.site), I(d.clicks)]) });
  return out;
}

// One Excel-friendly CSV (UTF-8 with BOM, CRLF), the sections one under the other.
export function reportCsv(report, sections = SECTION_KEYS) {
  const L = LABELS[report.lang] || LABELS.es;
  const q = (v) => { const s2 = v == null ? '' : String(v); return /[",;\n\r]/.test(s2) ? `"${s2.replace(/"/g, '""')}"` : s2; };
  const lines = [
    [`Casa-Libre - ${L.title}`],
    [L.advertiser, report.advertiser],
    [L.reportPeriod, L.fromTo(fmtDay(report.from, report.lang), fmtDay(report.to, report.lang))],
    [L.period, `${report.period} · ${L.dayN(report.days)}`],
    ...(report.countryName ? [[L.country, report.countryName]] : []),
    ...(report.site ? [['Web', report.site.replace(/^https?:\/\//, '')]] : []),
    [L.contact, report.contact],
    [],
  ];
  for (const tb of reportTables(report, sections)) {
    lines.push([tb.title]);
    if (tb.key !== 'summary') lines.push(tb.head);
    if (!tb.rows.length) lines.push([L.noData]);
    for (const r of tb.rows) lines.push(r);
    lines.push([]);
  }
  return `﻿${lines.map((r) => r.map(q).join(',')).join('\r\n')}\r\n`;
}

export const fileBase = (report) => `casa-libre-${String(report.advertiser || 'report').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'report'}-${report.from}_${report.to}`;
