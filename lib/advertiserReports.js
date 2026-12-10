// Advertisers → Report automation, the I/O side of lib/advertiserReportsCore.js: settings in the
// country DB's automations row 'advertiser_reports', the window's ad_events (our own team's visits
// dropped), the PDF / CSV, and the email from info@casa-libre.com through the Gmail bridge.
// Called by the page (/ads/reports → /api/ads/reports*) and by the daily cron
// (/api/cron/issues → runAdvertiserReports, one call per country).
//
// Who gets each report is set per client on the page (Test / Live mode + test addresses), not in
// env — see deliveryFor() in the core. Every client starts in Test mode.
import 'server-only';
import { dbFor } from './db';
import { bridge, bridgeReady } from './gmailBridge';
import { countryInfo } from './automationAdmin';
import { listAds, pagedEvents, EVENT_COLS, VISITOR_COLS, AdError } from './adsData';
import { advertiserSlug, summarizeAdvertiser, sourceSplit, keepEvent, COUNTRY_TZ, COUNTRY_NAMES } from './adsAdmin';
import { localParts } from './adsCore';
import {
  REPORTS_ROW, readState, normalizeSettings, mergeSettings, pushHistory, advertiserDates, scheduleView, dueWindows,
  latestWindow, findWindow, deliveryFor, buildReport, reportCsv, templateVars, fillTemplate, emailHtml, fileBase, addDays, isDate,
  reportLangs, mainLang,
} from './advertiserReportsCore';
import { reportPdf } from './advertiserReportPdf';

const tzOf = (country) => COUNTRY_TZ[country] || COUNTRY_TZ.py;
const todayIn = (country, now = Date.now()) => localParts(now, tzOf(country)).date;
export const OLD_BRIDGE_WARNING = 'bridge script needs update: files not attached';

async function loadRow(db) {
  const [row] = await db.select('automations', `select=id,free_tiers,updated_at&id=eq.${REPORTS_ROW}&limit=1`).catch(() => []);
  return row || null;
}
async function saveState(db, row, state) {
  const p = { enabled: false, free_tiers: [state], updated_at: new Date().toISOString() };
  if (row) await db.update('automations', `id=eq.${REPORTS_ROW}`, p, { returning: 'minimal' });
  else await db.insert('automations', [{ id: REPORTS_ROW, wait_days: 0, ...p }], { returning: 'minimal' });
}
// Read → change → write in one go (the page and the cron both use it).
async function mutate(country, fn) {
  const db = dbFor(country);
  const row = await loadRow(db);
  const state = readState(row);
  const out = await fn(state);
  await saveState(db, row, state);
  return out;
}

// The country's advertisers (ads grouped by name, like Advertisers → Clients).
async function advertiserGroups(country) {
  const ads = await listAds(country);
  const tz = tzOf(country);
  const localDate = (iso) => localParts(Date.parse(iso), tz).date;
  const groups = new Map();
  for (const ad of ads) {
    if (!ad.advertiser) continue;
    const slug = advertiserSlug(ad.advertiser);
    const g = groups.get(slug) || { slug, name: ad.advertiser, logo: null, ads: [] };
    g.ads.push(ad); g.logo = g.logo || ad.logo_url || null;
    groups.set(slug, g);
  }
  return [...groups.values()].map((g) => ({ ...g, ...advertiserDates(g.ads, localDate) })).sort((a, b) => a.name.localeCompare(b.name));
}

// GET /api/ads/reports → everything the page shows.
export async function reportsPage(country) {
  const [groups, row] = await Promise.all([advertiserGroups(country), loadRow(dbFor(country))]);
  const state = readState(row);
  const today = todayIn(country);
  return {
    country, today, bridgeReady: bridgeReady(),
    advertisers: groups.map((g) => {
      const settings = normalizeSettings(state.advertisers[g.slug]);
      const launch = settings.launchOn || g.launch;
      return {
        slug: g.slug, name: g.name, logo: g.logo, ads: g.ads.map((a) => ({ id: a.id, name: a.name, status: a.status })),
        autoLaunch: g.launch, launch, endOn: g.endOn, settings,
        schedule: launch ? scheduleView(settings, { launch: g.launch, endOn: g.endOn, today }) : [],
        latest: launch ? latestWindow(settings, { launch: g.launch, today }) : null,
      };
    }),
    history: state.history,
  };
}

// PUT /api/ads/reports { slug, settings }
export async function saveReportSettings(country, slug, posted, by) {
  const groups = await advertiserGroups(country);
  if (!groups.some((g) => g.slug === slug)) throw new AdError('not_found', 404);
  const today = todayIn(country);
  return mutate(country, (state) => {
    state.advertisers[slug] = mergeSettings(state.advertisers[slug], posted || {}, { today, by });
    return { ok: true, settings: state.advertisers[slug] };
  });
}

// One window's numbers for one advertiser → the report (totals only).
export async function buildAdvertiserReport(country, group, w, lang = 'es', launch = null) {
  return (await buildAdvertiserReports(country, group, w, [lang], launch))[0];
}

// Same, one report per language from ONE read of the data (so the Spanish and English files always
// carry the same numbers).
export async function buildAdvertiserReports(country, group, w, langs = ['es'], launch = null) {
  const db = dbFor(country);
  const tz = tzOf(country);
  // local days → a UTC range one day wider on each side, then cut to the local dates
  const filter = `ad_id=in.(${group.ads.map((a) => a.id).join(',')})&created_at=gte.${addDays(w.from, -1)}T00:00:00Z&created_at=lt.${addDays(w.to, 2)}T00:00:00Z`;
  let events;
  try { events = await pagedEvents(db, `${EVENT_COLS},${VISITOR_COLS}`, filter); } catch {
    try { events = await pagedEvents(db, EVENT_COLS, filter); } catch { events = await pagedEvents(db, EVENT_COLS.replace('target,', ''), filter); }
  }
  const hourCache = new Map();
  const dayOf = (iso) => { const k = Math.floor(Date.parse(iso) / 3600e3); if (!hourCache.has(k)) hourCache.set(k, localParts(k * 3600e3, tz).date); return hourCache.get(k); };
  events = events.filter(keepEvent).filter((e) => { const d = dayOf(e.created_at); return d >= w.from && d <= w.to; });
  const ids = [...new Set(events.map((e) => e.property_id).filter((v) => /^[0-9a-f-]{36}$/i.test(String(v || ''))))];
  const props = [];
  for (let i = 0; i < ids.length; i += 150) props.push(...await db.select('properties', `select=id,title,city,neighborhood&id=in.(${ids.slice(i, i + 150).join(',')})&limit=150`).catch(() => []));
  // users: [] — no names / emails / phones ever reach a report
  const summary = summarizeAdvertiser(events, { ads: group.ads, props, users: [], since: w.from, now: Date.parse(`${w.to}T15:00:00Z`), tz, logLimit: 0 });
  const info = countryInfo(country) || {};
  const sources = sourceSplit(events);
  return langs.map((lang) => buildReport({
    advertiser: group.name, country, countryName: COUNTRY_NAMES[country] || info.countryName || '', site: info.site || '', launch: launch || group.launch,
    window: w, summary, sources, lang,
  }));
}

// reports: one per language, the main one (email + CSV language) first. With two languages each
// PDF gets its language in the name (…-es.pdf / …-en.pdf) so the attachments do not clash.
export async function reportFiles(reports, settings) {
  const list = Array.isArray(reports) ? reports : [reports];
  const s = normalizeSettings(settings);
  const base = fileBase(list[0]);
  const files = [];
  if (s.format === 'pdf' || s.format === 'both') {
    for (const r of list) {
      const bytes = await reportPdf(r, s.sections);
      files.push({ name: list.length > 1 ? `${base}-${r.lang}.pdf` : `${base}.pdf`, mimeType: 'application/pdf', bytes: Buffer.from(bytes) });
    }
  }
  if (s.format === 'csv' || s.format === 'both') files.push({ name: `${base}.csv`, mimeType: 'text/csv', bytes: Buffer.from(reportCsv(list[0], s.sections), 'utf8') });
  return files;
}

// The window's report in every language the settings ask for (main language first).
const buildReports = (country, group, w, settings) => buildAdvertiserReports(country, group, w, reportLangs(settings.lang), settings.launchOn);

async function groupAndSettings(country, slug) {
  const groups = await advertiserGroups(country);
  const group = groups.find((g) => g.slug === slug);
  if (!group) throw new AdError('not_found', 404);
  const state = readState(await loadRow(dbFor(country)));
  return { group, settings: normalizeSettings(state.advertisers[slug]) };
}

// GET /api/ads/reports/download → { name, mimeType, bytes } for the picked (or latest) window.
export async function downloadReport(country, slug, { format = 'pdf', windowKey = null, posted = null } = {}) {
  const { group, settings: saved } = await groupAndSettings(country, slug);
  const settings = posted ? normalizeSettings({ ...saved, ...posted }) : saved;
  const today = todayIn(country);
  const w = (windowKey && findWindow(settings, { launch: group.launch, today }, windowKey)) || latestWindow(settings, { launch: group.launch, today });
  if (!w) throw new AdError('no_launch_date', 400);
  // one file: with both languages the download is the Spanish one
  const report = await buildAdvertiserReport(country, group, w, mainLang(settings.lang), settings.launchOn);
  const [file] = await reportFiles(report, { ...settings, format: format === 'csv' ? 'csv' : 'pdf' });
  return file;
}

// Build + email one window. test (or the client in test mode) -> only to its test addresses.
async function deliver(country, group, settings, w, { test = false, trigger = 'cron', by = 'cron' } = {}) {
  const reports = await buildReports(country, group, w, settings);
  const report = reports[0];
  const files = await reportFiles(reports, settings);
  const vars = templateVars(report);
  const d = deliveryFor(settings, { test });
  const subject = `${d.prefix}${fillTemplate(settings.subject, vars)}`.slice(0, 300);
  const text = fillTemplate(settings.body, vars);
  const entry = {
    at: new Date().toISOString(), slug: group.slug, advertiser: group.name, period: report.period, from: report.from, to: report.to,
    recipients: d.to, redirected: d.redirected, test, trigger, by, files: files.map((f) => f.name.split('.').pop()), ok: false,
  };
  if (!d.to.length) return { ...entry, error: 'no recipients' };
  if (!bridgeReady()) return { ...entry, error: 'Gmail bridge not configured (GMAIL_BRIDGE_URL / GMAIL_BRIDGE_SECRET)' };
  try {
    const res = await bridge('send', {
      to: d.to.join(','), subject, text, html: emailHtml(text), fromName: 'Casa-Libre',
      attachments: files.map((f) => ({ name: f.name, mimeType: f.mimeType, base64: f.bytes.toString('base64') })),
    }, { timeoutMs: 60000 });
    const attached = typeof res.attachments === 'number' ? res.attachments : null;
    return { ...entry, ok: true, ...(attached === null || attached < files.length ? { warning: OLD_BRIDGE_WARNING } : {}) };
  } catch (e) {
    return { ...entry, error: String(e?.message || e).slice(0, 200) };
  }
}

// POST /api/ads/reports/send { slug, settings? } — the "Send test now" button (unsaved edits allowed).
export async function sendTestReport(country, slug, { posted = null, by = 'admin' } = {}) {
  const { group, settings: saved } = await groupAndSettings(country, slug);
  const settings = posted ? normalizeSettings({ ...saved, ...posted, sent: saved.sent }) : saved;
  const w = latestWindow(settings, { launch: group.launch, today: todayIn(country) });
  if (!w) throw new AdError('no_launch_date', 400);
  const entry = await deliver(country, group, settings, w, { test: true, trigger: 'test', by });
  await mutate(country, (state) => { state.history = pushHistory(state.history, entry); });
  return { ok: entry.ok, entry };
}

// The daily cron step. One run at a time per country (in-process lock); each window is claimed in
// the row ('sending') before the email goes out, so a second run never sends it twice. A failed send
// drops the claim (tried again tomorrow). dryRun: report what is due, send / write nothing.
const running = (globalThis.__clAdvReports ||= new Map());
export function runAdvertiserReports(country, opts = {}) {
  if (running.has(country)) return running.get(country);
  const p = run(country, opts).finally(() => running.delete(country));
  running.set(country, p);
  return p;
}

async function run(country, { dryRun = false, now = Date.now() } = {}) {
  if (process.env.ADVERTISER_REPORTS === '0') return { skipped: 'off (ADVERTISER_REPORTS=0)' };
  let groups;
  try { groups = await advertiserGroups(country); } catch (e) { return { skipped: `no ads in this country (${String(e?.message || e).slice(0, 80)})` }; }
  const db = dbFor(country);
  const today = todayIn(country, now);
  const state = readState(await loadRow(db));
  const plan = groups.map((g) => ({ g, settings: normalizeSettings(state.advertisers[g.slug]) }))
    .map(({ g, settings }) => ({ g, settings, due: isDate(settings.launchOn || g.launch) ? dueWindows(settings, { launch: g.launch, endOn: g.endOn, today }) : [] }))
    .filter((x) => x.due.length);
  const out = { today, due: plan.flatMap((x) => x.due.map((w) => `${x.g.slug} ${w.key}`)), sent: [], failed: [], dryRun };
  if (dryRun || !plan.length) return out;
  for (const { g, due } of plan) {
    for (const w of due) {
      // claim (re-read: someone may have sent it meanwhile)
      const claimed = await mutate(country, (st) => {
        const s = normalizeSettings(st.advertisers[g.slug]);
        const still = scheduleView(s, { launch: g.launch, endOn: g.endOn, today }).find((x) => x.key === w.key);
        if (!still || still.state !== 'due' || !deliveryFor(s).to.length) return null;
        s.sent[w.key] = `sending ${new Date().toISOString()}`;
        st.advertisers[g.slug] = s;
        return s;
      });
      if (!claimed) continue;
      const entry = await deliver(country, g, claimed, w, { trigger: 'cron', by: 'cron' }).catch((e) => ({ ok: false, slug: g.slug, advertiser: g.name, from: w.from, to: w.to, at: new Date().toISOString(), error: String(e?.message || e).slice(0, 200) }));
      await mutate(country, (st) => {
        const s = normalizeSettings(st.advertisers[g.slug]);
        if (entry.ok) s.sent[w.key] = entry.redirected ? `redirect ${entry.at}` : entry.at;
        else delete s.sent[w.key];
        st.advertisers[g.slug] = s;
        st.history = pushHistory(st.history, entry);
      });
      (entry.ok ? out.sent : out.failed).push(`${g.slug} ${w.key}${entry.error ? `: ${entry.error}` : ''}${entry.warning ? ` (${entry.warning})` : ''}`);
    }
  }
  return out;
}
