// Advertisers → Report automation: windows, due logic, per-client Test / Live delivery, placeholders, CSV and PDF
// (lib/advertiserReportsCore.js, lib/advertiserReportPdf.js).
import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  reportWindows, normalizeMilestones, normalizeSettings, mergeSettings, readState, pushHistory, scheduleView, dueWindows,
  latestWindow, findWindow, deliveryFor, fillTemplate, templateVars, buildReport, reportCsv, reportTables, advertiserDates,
  periodLabel, fmtInt, fmtPct, fmtDay, parseEmails, emailHtml, fileBase, sentKind, splitPct, topDaypart, daysBetween,
  DEFAULT_SUBJECT, DEFAULT_BODY, DEFAULT_BODY_EN, SECTION_KEYS, TEST_ADDRESS, HISTORY_CAP, REPORTS_ROW,
} from '../lib/advertiserReportsCore';
import { reportPdf, pdfSafe } from '../lib/advertiserReportPdf';
import { summarizeAdvertiser, sourceSplit } from '../lib/adsAdmin';
import { isStorageRow } from '../lib/openIssuesDays';

const LAUNCH = '2026-11-01';
// a switched-on client in Live mode since launch (the due-logic tests below)
const on = (o = {}) => normalizeSettings({ enabled: true, mode: 'live', liveOn: '2026-11-01', recipients: 'info@casalimpia.com.py', enabledOn: '2026-11-01', ...o });

describe('reportWindows', () => {
  it('builds Day 0–7, 7–14, 14–30 from the default milestones', () => {
    const w = reportWindows({ launch: LAUNCH, loop: false });
    expect(w.map((x) => [x.fromDay, x.toDay])).toEqual([[0, 7], [7, 14], [14, 30]]);
    expect(w[0]).toMatchObject({ from: '2026-11-01', to: '2026-11-07', endsOn: '2026-11-08', key: '2026-11-01..2026-11-07' });
    expect(w[2]).toMatchObject({ from: '2026-11-15', to: '2026-11-30', endsOn: '2026-12-01' });
  });
  it('keeps going every N days after the last milestone, up to today', () => {
    const w = reportWindows({ launch: LAUNCH, loop: true, every: 30, until: '2027-01-15' });
    expect(w.map((x) => `${x.fromDay}-${x.toDay}`)).toEqual(['0-7', '7-14', '14-30', '30-60', '60-90']);
    expect(w[3]).toMatchObject({ from: '2026-12-01', to: '2026-12-30' });
    expect(reportWindows({ launch: LAUNCH, loop: true, every: 30, until: null }).length).toBe(3);
  });
  it('ignores a bad launch date and cleans milestones', () => {
    expect(reportWindows({ launch: 'soon' })).toEqual([]);
    expect(normalizeMilestones('30, 7,7, x, 14, -2, 0')).toEqual([7, 14, 30]);
    expect(normalizeMilestones([])).toEqual([7, 14, 30]);
    expect(normalizeMilestones('5 10')).toEqual([5, 10]);
  });
  it('labels periods in Spanish and English', () => {
    expect(periodLabel({ fromDay: 0, toDay: 7 })).toBe('Día 0–7');
    expect(periodLabel({ fromDay: 30, toDay: 60 }, 'en')).toBe('Day 30–60');
    expect(periodLabel({ fromDay: 0, toDay: 7, partial: true })).toBe('Día 0–7 (hasta hoy)');
  });
});

describe('settings', () => {
  it('defaults to OFF, PDF, every section, 7/14/30 + loop every 30, Spanish copy', () => {
    const s = normalizeSettings({});
    expect(s).toMatchObject({ enabled: false, mode: 'test', testRecipients: [TEST_ADDRESS], liveOn: null, recipients: [], format: 'pdf', sections: SECTION_KEYS, milestones: [7, 14, 30], loop: true, loopEvery: 30, lang: 'es', subject: DEFAULT_SUBJECT, body: DEFAULT_BODY });
  });
  it('cleans recipients, format, sections and the loop number', () => {
    const s = normalizeSettings({ recipients: 'A@x.com, bad, a@x.com; b@y.org', format: 'zip', sections: ['dayparts', 'days', 'nope'], loopEvery: 0 });
    expect(s.recipients).toEqual(['a@x.com', 'b@y.org']);
    expect(s.format).toBe('pdf');
    expect(s.sections).toEqual(['dayparts']);   // only the three dashboard blocks exist
    expect(SECTION_KEYS).toEqual(['summary', 'sources', 'dayparts']);
    expect(s.loopEvery).toBe(30);
    expect(parseEmails(['x@y.com', 'nope'])).toEqual(['x@y.com']);
  });
  it('stamps the go-live day once, clears it back in test mode, and ignores a posted liveOn', () => {
    const a = mergeSettings({ enabled: true }, { mode: 'live', liveOn: '2020-01-01' }, { today: '2026-12-08' });
    expect(a).toMatchObject({ mode: 'live', liveOn: '2026-12-08' });
    expect(mergeSettings(a, { recipients: 'x@y.com' }, { today: '2026-12-20' }).liveOn).toBe('2026-12-08');
    const b = mergeSettings(a, { mode: 'test' }, { today: '2026-12-21' });
    expect(b).toMatchObject({ mode: 'test', liveOn: null });
    expect(mergeSettings(b, { mode: 'live' }, { today: '2026-12-22' }).liveOn).toBe('2026-12-22');
    expect(normalizeSettings({ mode: 'nope', testRecipients: 'bad' })).toMatchObject({ mode: 'test', testRecipients: [TEST_ADDRESS] });
  });
  it('stamps the switch-on day and keeps what was sent', () => {
    const stored = { enabled: false, sent: { '2026-11-01..2026-11-07': '2026-11-08T10:00:00Z' } };
    const a = mergeSettings(stored, { enabled: true, sent: {} }, { today: '2026-12-08', by: 'omar' });
    expect(a.enabledOn).toBe('2026-12-08');
    expect(a.sent).toEqual(stored.sent);
    expect(a.updatedBy).toBe('omar');
    const b = mergeSettings(a, { recipients: 'x@y.com' }, { today: '2026-12-20' });
    expect(b.enabledOn).toBe('2026-12-08');
    expect(mergeSettings(b, { enabled: false }, { today: '2026-12-21' }).enabledOn).toBe(null);
  });
  it('reads the automations row and caps the history', () => {
    const st = readState({ free_tiers: [{ advertisers: { casalimpia: { enabled: true } }, history: [{ a: 1 }] }] });
    expect(st.advertisers.casalimpia.enabled).toBe(true);
    expect(readState(null)).toEqual({ advertisers: {}, history: [] });
    let h = [];
    for (let i = 0; i < 60; i += 1) h = pushHistory(h, { i });
    expect(h.length).toBe(HISTORY_CAP);
    expect(h[0].i).toBe(59);
  });
  it('is a storage row, kept out of the Admin Manager data', () => {
    expect(isStorageRow(REPORTS_ROW)).toBe(true);
  });
});

describe('due windows', () => {
  it('sends each finished period once, oldest first', () => {
    expect(dueWindows(on(), { launch: LAUNCH, today: '2026-11-07' })).toEqual([]);
    expect(dueWindows(on(), { launch: LAUNCH, today: '2026-11-08' }).map((w) => w.key)).toEqual(['2026-11-01..2026-11-07']);
    const s = on({ sent: { '2026-11-01..2026-11-07': '2026-11-08T10:00:00Z' } });
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-11-16' }).map((w) => w.fromDay)).toEqual([7]);
  });
  it('needs the switch on and recipients', () => {
    expect(dueWindows(on({ enabled: false }), { launch: LAUNCH, today: '2026-12-08' })).toEqual([]);
    expect(dueWindows(on({ recipients: '' }), { launch: LAUNCH, today: '2026-12-08' })).toEqual([]);
  });
  it('never sends periods that ended before the switch-on day', () => {
    const s = on({ enabledOn: '2026-12-08' });
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-12-08' })).toEqual([]);
    const v = scheduleView(s, { launch: LAUNCH, today: '2026-12-08' });
    expect(v.map((w) => w.state)).toEqual(['before_on', 'before_on', 'before_on', 'upcoming']);
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-12-31' }).map((w) => w.fromDay)).toEqual([30]);
  });
  it('catches up missed days but at most 3 per run', () => {
    const s = on({ milestones: [1, 2, 3, 4, 5], loop: false });
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-11-20' }).length).toBe(3);
  });
  it('stops after the advertiser ended', () => {
    const v = scheduleView(on(), { launch: LAUNCH, endOn: '2026-11-10', today: '2027-01-15' });
    expect(v.find((w) => w.fromDay === 14).state).toBe('after_end');
    expect(v.find((w) => w.fromDay === 7).state).toBe('due');   // started before the end
  });
  it('uses the custom launch date when set', () => {
    const s = on({ launchOn: '2026-12-01', enabledOn: '2026-12-01' });
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-12-08' }).map((w) => w.key)).toEqual(['2026-12-01..2026-12-07']);
  });
  it('test mode: due periods go to the test addresses; a test send counts as done while in test mode', () => {
    const t = on({ mode: 'test', recipients: '' });
    expect(dueWindows(t, { launch: LAUNCH, today: '2026-11-08' }).map((w) => w.fromDay)).toEqual([0]);
    const s = on({ mode: 'test', sent: { '2026-11-01..2026-11-07': 'redirect 2026-11-08T10:00:00Z' } });
    expect(sentKind('redirect x')).toBe('redirect');
    expect(sentKind('sending x')).toBe('sending');
    expect(sentKind('2026-11-08T10:00:00Z')).toBe('sent');
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-11-09' })).toEqual([]);
    expect(scheduleView(s, { launch: LAUNCH, today: '2026-11-09' })[0].state).toBe('sent_test');
    expect(dueWindows(on({ sent: { '2026-11-01..2026-11-07': 'sending 2026-11-08T10:00:00Z' } }), { launch: LAUNCH, today: '2026-11-09' })).toEqual([]);
  });
  it('going live sends only periods that end on or after the go-live day', () => {
    // in test mode until Nov 20: Day 0-7 + 7-14 went to the test address; Day 14-30 ends Dec 1
    const sent = { '2026-11-01..2026-11-07': 'redirect 2026-11-08T10:00:00Z', '2026-11-08..2026-11-14': 'redirect 2026-11-15T10:00:00Z' };
    const s = on({ liveOn: '2026-11-20', sent });
    const v = scheduleView(s, { launch: LAUNCH, today: '2026-12-01' });
    expect(v.map((w) => w.state)).toEqual(['sent_test', 'sent_test', 'due', 'upcoming']);
    expect(dueWindows(s, { launch: LAUNCH, today: '2026-12-01' }).map((w) => w.fromDay)).toEqual([14]);
    // a test-mode period that was never sent and ended before going live: not sent to the client
    const s2 = on({ liveOn: '2026-11-20', sent: { '2026-11-01..2026-11-07': 'redirect 2026-11-08T10:00:00Z' } });
    expect(scheduleView(s2, { launch: LAUNCH, today: '2026-11-20' }).map((w) => w.state)).toEqual(['sent_test', 'before_live', 'upcoming']);
    expect(dueWindows(s2, { launch: LAUNCH, today: '2026-11-20' })).toEqual([]);
    // the period that ends ON the go-live day is sent, even if it went to the test address that morning
    const s3 = on({ liveOn: '2026-11-15', sent: { '2026-11-08..2026-11-14': 'redirect 2026-11-15T08:00:00Z' } });
    expect(dueWindows(s3, { launch: LAUNCH, today: '2026-11-15' }).map((w) => w.fromDay)).toEqual([7]);
  });
  it('latest window: the last finished one, else the first one so far', () => {
    expect(latestWindow(on(), { launch: LAUNCH, today: '2026-11-20' })).toMatchObject({ fromDay: 7, toDay: 14 });
    const p = latestWindow(on(), { launch: LAUNCH, today: '2026-11-03' });
    expect(p).toMatchObject({ fromDay: 0, toDay: 7, from: '2026-11-01', to: '2026-11-03', partial: true });
    expect(latestWindow(on(), { launch: null, today: '2026-11-03' })).toBe(null);
    expect(findWindow(on(), { launch: LAUNCH, today: '2026-11-20' }, '2026-11-01..2026-11-07')).toMatchObject({ fromDay: 0 });
    expect(findWindow(on(), { launch: LAUNCH, today: '2026-11-20' }, '2026-11-15..2026-11-30')).toBe(null);   // not finished
  });
  it('launch / end dates of an advertiser from its ads', () => {
    const ads = [
      { status: 'active', starts_on: null, created_at: '2026-12-03T08:46:04Z', ends_on: null },
      { status: 'paused', starts_on: '2026-11-20', created_at: '2026-12-05T08:00:00Z', ends_on: '2026-12-31' },
    ];
    expect(advertiserDates(ads)).toEqual({ launch: '2026-11-20', endOn: null });
    expect(advertiserDates([{ ...ads[0], status: 'cancelled', cancelled_at: '2026-12-10T12:00:00Z' }, ads[1]]).endOn).toBe('2026-12-31');
    expect(advertiserDates([])).toEqual({ launch: null, endOn: null });
  });
});

describe('delivery', () => {
  const client = 'info@casalimpia.com.py';
  it('a new client is in test mode: only the test address, with [TEST]', () => {
    expect(deliveryFor({ recipients: client })).toEqual({ to: [TEST_ADDRESS], redirected: true, prefix: '[TEST] ' });
    expect(deliveryFor({ recipients: client, testRecipients: 'qa@airosofts.com, x' }).to).toEqual(['qa@airosofts.com']);
  });
  it('live mode goes to the client', () => {
    expect(deliveryFor({ mode: 'live', recipients: client })).toEqual({ to: [client], redirected: false, prefix: '' });
    expect(deliveryFor({ mode: 'live', recipients: '' }).to).toEqual([]);
  });
  it('the test button never reaches the client, even in live mode', () => {
    expect(deliveryFor({ mode: 'live', recipients: client }, { test: true }).to).toEqual([TEST_ADDRESS]);
    expect(deliveryFor({ mode: 'live', recipients: client, testRecipients: 'qa@airosofts.com' }, { test: true }).to).toEqual(['qa@airosofts.com']);
  });
});

// ── a report from raw events ──
const AD = { id: 'a1', name: 'CasaLimpia', advertiser: 'CasaLimpia', status: 'active' };
const ev = (o) => ({ id: Math.random().toString(36), ad_id: 'a1', kind: 'view', placement: 'sidebar', property_id: 'p1', city: 'Asunción', barrio: 'Villa Morra', visitor_hash: 'h1', created_at: '2026-11-02T15:00:00Z', ip: '181.1.2.3', user_id: 'u1', device: 'iPhone', visitor_country: 'PY', ...o });
const EVENTS = [
  ev({}), ev({ visitor_hash: 'h2', ip: '181.9.9.9', user_id: null, device: 'Android', placement: 'app' }),
  ev({ kind: 'click', target: 'whatsapp' }), ev({ kind: 'click', target: 'site', created_at: '2026-11-03T23:00:00Z', device: 'Windows' }),
];
function sample(lang = 'es') {
  const w = { fromDay: 0, toDay: 7, from: '2026-11-01', to: '2026-11-07', endsOn: '2026-11-08' };
  const summary = summarizeAdvertiser(EVENTS, { ads: [AD], props: [{ id: 'p1', title: 'Depto en Villa Morra', city: 'Asunción', neighborhood: 'Villa Morra' }], users: [{ id: 'u1', full_name: 'Ana Pérez', email: 'ana@example.com', phone: '+595981000000' }], since: w.from, now: Date.parse('2026-11-07T15:00:00Z'), tz: 'America/Asuncion' });
  return buildReport({ advertiser: 'CasaLimpia', countryName: 'Paraguay', site: 'https://casa-libre.com.py', launch: '2026-11-01', window: w, summary, sources: sourceSplit(EVENTS), lang, generatedAt: '2026-11-08T10:00:00Z' });
}

describe('buildReport', () => {
  it('has the dashboard numbers: totals with people, website vs app, part of the day, the period', () => {
    const r = sample();
    expect(r.totals).toMatchObject({ views: 2, people: 2, wa: 1, waPeople: 1, site: 1, sitePeople: 1, clicks: 2, ctr: 1, signedIn: 1 });
    expect(r.sources.web).toMatchObject({ views: 1, people: 1, wa: 1, site: 1, clicks: 2, signedIn: 1, label: 'Sitio web' });
    expect(r.sources.app).toMatchObject({ views: 1, people: 1, wa: 0, label: 'App móvil' });
    expect(splitPct(r, 'views', 'web')).toBe(50);
    expect(splitPct(r, 'wa', 'app')).toBe(0);
    expect(r.dayparts.map((d) => d.label)).toContain('Mañana');
    expect(topDaypart(r).key).toBe('afternoon');   // 15:00Z = 12:00 in Asunción
    expect(r).toMatchObject({ from: '2026-11-01', to: '2026-11-07', days: 7, launch: '2026-11-01', site: 'https://casa-libre.com.py', contact: 'info@casa-libre.com' });
    expect(r.days).toBe(7);
    expect(daysBetween('2026-12-03', '2026-12-08')).toBe(6);
  });
  it('never carries IPs, emails, phones, account names or the click log', () => {
    const json = JSON.stringify(sample());
    for (const bad of ['181.1.2.3', '181.9.9.9', 'ana@example.com', 'Ana Pérez', '+595981000000', '"ip"', '"log"', '"accounts"', '"user"', 'u1']) expect(json).not.toContain(bad);
    const csv = reportCsv(sample());
    for (const bad of ['181.1.2.3', 'ana@example.com', 'Ana Pérez', '595981000000']) expect(csv).not.toContain(bad);
  });
});

describe('placeholders + email', () => {
  it('fills the subject and body, leaves unknown ones', () => {
    const v = templateVars(sample());
    expect(fillTemplate(DEFAULT_SUBJECT, v)).toBe('Reporte de CasaLimpia en Casa-Libre: Día 0–7 (1 nov 2026 al 7 nov 2026)');
    expect(fillTemplate('{views} vistas, {ctr}, {nope}', v)).toBe('2 vistas, 100%, {nope}');
    const body = fillTemplate(DEFAULT_BODY, v);
    expect(body).toContain('Chats de WhatsApp: 1');
    expect(body).not.toMatch(/\{\w+\}/);
    expect(body).not.toMatch(/baja|unsubscribe|darse de baja/i);
    expect(DEFAULT_BODY_EN).toContain('{advertiser}');
  });
  it('formats numbers the Spanish way', () => {
    expect(fmtInt(1234567)).toBe('1.234.567');
    expect(fmtInt(1234567, 'en')).toBe('1,234,567');
    expect(fmtPct(0.0956)).toBe('9,56%');   // like the dashboard: 2 decimals under 10%
    expect(fmtPct(0.0174, 'en')).toBe('1.74%');
    expect(fmtPct(0.255)).toBe('25,5%');
    expect(fmtPct(1)).toBe('100%');
    expect(fmtPct(0)).toBe('0%');
    expect(fmtDay('2026-12-03')).toBe('3 dic 2026');
    expect(fmtDay('2026-12-03', 'en')).toBe('3 Dec 2026');
  });
  it('turns the body into simple HTML (escaped, no opt-out line)', () => {
    const h = emailHtml('Hola <b>x</b>\n\nChau');
    expect(h).toContain('Hola &lt;b&gt;x&lt;/b&gt;');
    expect(h).toContain('Casa-Libre');
    expect(h).not.toMatch(/unsubscribe|baja/i);
  });
});

describe('CSV', () => {
  it('is UTF-8 with BOM, one file with the chosen sections, the period written out', () => {
    const csv = reportCsv(sample(), ['summary', 'sources']);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Anunciante,CasaLimpia');
    expect(csv).toContain('Período del reporte,Del 1 nov 2026 al 7 nov 2026');
    expect(csv).toContain('Web,casa-libre.com.py');
    expect(csv).toContain('Contacto,info@casa-libre.com');
    expect(csv).toContain('Resumen');
    expect(csv).toContain('Sitio web vs app móvil');
    expect(csv).not.toContain('Momento del día');
    expect(csv).toContain('Tasa de clics,100%');
    expect(csv.split('\r\n').length).toBeGreaterThan(10);
  });
  it('quotes cells with commas', () => {
    const r = sample('en');
    r.advertiser = 'Clean, Co';
    expect(reportCsv(r, ['summary'])).toContain('"Clean, Co"');
  });
  it('tables follow the sections and file names are clean', () => {
    expect(reportTables(sample(), ['dayparts', 'sources']).map((t) => t.key)).toEqual(['sources', 'dayparts']);
    expect(fileBase(sample())).toBe('casa-libre-casalimpia-2026-11-01_2026-11-07');
  });
});

describe('PDF', () => {
  it('builds a PDF that parses, Spanish accents included', async () => {
    const bytes = await reportPdf(sample(), SECTION_KEYS);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getPageCount()).toBeLessThanOrEqual(3);
    expect(doc.getTitle()).toContain('CasaLimpia');
  });
  it('fits on one page with every block, in Spanish and English, and links the website + email', async () => {
    for (const lang of ['es', 'en']) {
      const doc = await PDFDocument.load(await reportPdf(sample(lang), SECTION_KEYS));
      expect(doc.getPageCount()).toBe(1);
      expect(doc.getTitle()).toContain(lang === 'en' ? 'From 1 Nov 2026 to 7 Nov 2026' : 'Del 1 nov 2026 al 7 nov 2026');
      const annots = doc.getPage(0).node.Annots();
      expect(annots && annots.size()).toBe(3);   // logo + website, email
    }
  });
  it('a block can be left out', async () => {
    const doc = await PDFDocument.load(await reportPdf(sample(), ['summary']));
    expect(doc.getPageCount()).toBe(1);
  });
  it('only drops control characters (brand fonts draw accents and symbols)', () => {
    expect(pdfSafe('Día\n0–7 · ñandú')).toBe('Día 0–7 · ñandú');
  });
});
