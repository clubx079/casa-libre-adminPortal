'use client';
// Advertisers → Report automation (/ads/reports, active country). Per advertising client: an on/off
// switch, Test / Live mode (test: only to its test addresses, the default), recipients, PDF / CSV, which numbers to include, the schedule (days after launch: 7, 14,
// 30, then every N days with "Keep in loop"), the email (Spanish default, placeholders), "Send test
// now" (only ever to the test addresses) and Download. The daily cron (/api/cron/issues) sends each
// finished period once. Totals only — never visitor IPs, emails, phones or names.
// Data: /api/ads/reports (lib/advertiserReports.js; rules in lib/advertiserReportsCore.js).
// Owner 2026-12-09: every client has its OWN report automation — the list at the top shows each
// client's status (on/off, Test/Live, who gets it, next report); pick one to set it up (?client=slug).
// The "files not attached" warning only shows while the LATEST sent report went without its files.
import { useEffect, useMemo, useState } from 'react';
import { T, CARD, PageHeader, Pill, Banner, btnPrimary, btnSecondary, inputCls } from '@/components/automations/ui';
import { useAdsData, adsCall, useToast, Toast, Field, TableBox, Logo, absLogo } from '@/components/ads/ui';
import { COUNTRY_NAMES } from '@/lib/adsAdmin';
import {
  SECTIONS, PLACEHOLDERS, TEST_ADDRESS, parseEmails, DEFAULT_SUBJECT, DEFAULT_BODY, DEFAULT_SUBJECT_EN, DEFAULT_BODY_EN, DEFAULT_MILESTONES,
  normalizeSettings, normalizeMilestones, scheduleView, periodLabel, fmtDay,
} from '@/lib/advertiserReportsCore';

const td = 'px-4 py-2.5 text-[13px] align-top';
const STATE = {
  sent: ['success', 'Sent'], sent_test: ['info', 'Sent to test address'], sending: ['warning', 'Sending'], due: ['warning', 'Goes out on the next daily run'],
  upcoming: ['neutral', 'Upcoming'], off: ['neutral', 'Switched off'], before_on: ['neutral', 'Ended before switch-on (not sent)'], after_end: ['neutral', 'After the client ended (not sent)'],
  before_live: ['neutral', 'Ended before going live (not sent to the client)'],
};
const FORMAT_OPTIONS = [['pdf', 'PDF'], ['csv', 'CSV (Excel)'], ['both', 'PDF + CSV']];
const fmtWhen = (iso) => { try { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return iso || '—'; } };
const en = (d) => fmtDay(d, 'en');

// The form → what the API stores (the same shape normalizeSettings reads).
const toForm = (s) => ({ ...s, mode: s.mode === 'live' ? 'live' : 'test', recipients: (s.recipients || []).join(', '), testRecipients: (s.testRecipients || []).join(', '), milestones: [...(s.milestones || DEFAULT_MILESTONES)], launchMode: s.launchOn ? 'custom' : 'auto', launchOn: s.launchOn || '' });
const fromForm = (f) => ({
  enabled: !!f.enabled, mode: f.mode === 'live' ? 'live' : 'test', recipients: f.recipients, testRecipients: f.testRecipients, format: f.format, sections: f.sections, milestones: f.milestones, loop: !!f.loop,
  loopEvery: Number(f.loopEvery), lang: f.lang, launchOn: f.launchMode === 'custom' ? f.launchOn : null, subject: f.subject, body: f.body,
});

function Switch({ on, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="inline-flex items-center gap-2.5 text-[13px] font-semibold" style={{ color: T.textPrimary }}>
      <span className="relative inline-block w-[40px] h-[22px] rounded-full transition-colors" style={{ background: on ? T.success : '#CFC8BB' }}>
        <span className="absolute top-[3px] w-[16px] h-[16px] rounded-full bg-white transition-all" style={{ left: on ? 21 : 3 }} />
      </span>
      {label}
    </button>
  );
}

function Box({ title, sub, children }) {
  return (
    <div className="rounded-[12px] p-4 space-y-3" style={{ background: T.bgSurface }}>
      <div>
        <div className="text-[13px] font-bold" style={{ color: T.textPrimary }}>{title}</div>
        {sub ? <div className="text-[11.5px] mt-0.5" style={{ color: T.textSecondary }}>{sub}</div> : null}
      </div>
      {children}
    </div>
  );
}

// One line under the client's name: what the automation will do next, in plain words.
function NextUp({ form, preview, live, clientTo, testTo }) {
  const next = preview.find((w) => w.state === 'due' || w.state === 'upcoming');
  let tone = T.bgSurface; let text;
  if (!form.enabled) text = <>Automatic reports are <b>off</b> for this client. Switch them on (top right) and save — nothing is sent until then.</>;
  else if (!next) text = <>No more reports in the schedule. Turn on <b>Keep in loop</b> or add a day to send more.</>;
  else {
    const to = live ? (clientTo.length ? clientTo.join(', ') : 'no client address yet') : `${testTo.join(', ')} (test mode, “[TEST]” in the subject)`;
    tone = live ? T.successSurface : T.bgSurface;
    text = <>Next report: <b>{periodLabel(next, 'en')}</b> ({en(next.from)} – {en(next.to)}), sent <b>{en(next.endsOn)}</b> to <b>{to}</b>.</>;
  }
  return <div className="rounded-[10px] px-3.5 py-2.5 text-[13px]" style={{ background: tone, color: T.textBody, border: `1px solid ${T.borderLight}` }}>{text}</div>;
}

// Every client with its own automation status; click one to open its settings below.
function ClientList({ list, page, country, selected, onPick }) {
  return (
    <TableBox head={['Client', 'Automatic reports', 'Mode', 'Goes to', 'Next report', 'Last sent', '']} minWidth={980}>
      {list.map((a) => {
        const s = a.settings || {};
        const live = s.mode === 'live';
        const view = a.autoLaunch || s.launchOn ? scheduleView(normalizeSettings(s), { launch: a.autoLaunch, endOn: a.endOn, today: page.today }) : [];
        const next = view.find((w) => w.state === 'due' || w.state === 'upcoming');
        const last = (page.history || []).find((h) => h.slug === a.slug && h.ok);
        const to = live ? (s.recipients || []) : (s.testRecipients?.length ? s.testRecipients : [TEST_ADDRESS]);
        const on = a.slug === selected;
        return (
          <tr key={a.slug} className="border-t cursor-pointer transition-colors" style={{ borderColor: T.borderLight, background: on ? T.bgSurface : undefined }} onClick={() => onPick(a.slug)}>
            <td className={td}>
              <span className="inline-flex items-center gap-2.5">
                <Logo src={absLogo(country, a.logo)} />
                <span><b style={{ color: T.textPrimary }}>{a.name}</b><span className="block text-[11.5px]" style={{ color: T.textSecondary }}>{a.ads.length} placement{a.ads.length === 1 ? '' : 's'}{a.endOn ? ` · ended ${en(a.endOn)}` : ''}</span></span>
              </span>
            </td>
            <td className={td}>{s.enabled ? <Pill tone="success">On</Pill> : <Pill tone="neutral">Off</Pill>}</td>
            <td className={td}>{live ? <Pill tone="success">Live</Pill> : <Pill tone="info">Test</Pill>}</td>
            <td className={td} style={{ color: T.textBody }}>{to.length ? to.join(', ') : <span style={{ color: T.warning }}>no address</span>}</td>
            <td className={`${td} whitespace-nowrap`}>{s.enabled && next ? <>{periodLabel(next, 'en')}<span className="block text-[11.5px]" style={{ color: T.textSecondary }}>{en(next.endsOn)}</span></> : <span style={{ color: T.textMuted }}>—</span>}</td>
            <td className={`${td} whitespace-nowrap`}>{last ? <>{fmtWhen(last.at)}<span className="block text-[11.5px]" style={{ color: T.textSecondary }}>{last.test ? 'test' : 'to the client'}</span></> : <span style={{ color: T.textMuted }}>never</span>}</td>
            <td className={`${td} text-right`}>
              <button type="button" className={on ? btnPrimary : btnSecondary} style={on ? undefined : { borderColor: T.borderLight }} onClick={(e) => { e.stopPropagation(); onPick(a.slug); }}>{on ? 'Open below' : 'Set up'}</button>
            </td>
          </tr>
        );
      })}
    </TableBox>
  );
}

function AdvertiserCard({ a, page, country, onSaved, show }) {
  const [form, setForm] = useState(() => toForm(a.settings));
  const [busy, setBusy] = useState(null);   // 'save' | 'test' | null
  const [addDay, setAddDay] = useState('');
  const [win, setWin] = useState('');
  const [showEn, setShowEn] = useState(false);
  useEffect(() => { setForm(toForm(a.settings)); }, [a.settings.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v && v.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }));
  const dirty = JSON.stringify(normalizeSettings(fromForm(form))) !== JSON.stringify(normalizeSettings(fromForm(toForm(a.settings))));

  // schedule preview from the form as it is now (saved `sent` marks kept)
  const preview = useMemo(() => {
    const s = normalizeSettings({
      ...fromForm(form), sent: a.settings.sent, enabledOn: a.settings.enabledOn || (form.enabled ? page.today : null),
      liveOn: form.mode === 'live' ? (a.settings.liveOn || page.today) : null,
    });
    return a.autoLaunch || s.launchOn ? scheduleView(s, { launch: a.autoLaunch, endOn: a.endOn, today: page.today }) : [];
  }, [form, a, page.today]);
  const live = form.mode === 'live';
  const testTo = parseEmails(form.testRecipients).length ? parseEmails(form.testRecipients) : [TEST_ADDRESS];
  const clientTo = parseEmails(form.recipients);
  const finished = preview.filter((w) => w.endsOn <= page.today);
  const launch = form.launchMode === 'custom' && form.launchOn ? form.launchOn : a.autoLaunch;
  const history = (page.history || []).filter((h) => h.slug === a.slug).slice(0, 8);

  const save = async (patch = {}) => {
    if (live && a.settings.mode !== 'live') {
      if (!clientTo.length) { show('Add the client\'s email address before switching to Live.', 'error'); return; }
      const ok = window.confirm(`Go live for ${a.name}?\n\nFrom now on the automatic reports are emailed to: ${clientTo.join(', ')}\n\nPeriods that ended before today are not sent (use Download for those).`);
      if (!ok) return;
    }
    setBusy('save');
    try {
      await adsCall('/api/ads/reports', 'PUT', { slug: a.slug, settings: { ...fromForm(form), ...patch } });
      show('Report settings saved.'); onSaved();
    } catch (e) { show(`Could not save: ${e.message}`, 'error'); } finally { setBusy(null); }
  };
  const sendTest = async () => {
    setBusy('test');
    try {
      const r = await adsCall('/api/ads/reports/send', 'POST', { slug: a.slug, settings: fromForm(form) });
      const e = r.entry || {};
      if (e.ok) show(`Test sent to ${(e.recipients || []).join(', ')} (${e.period})${e.warning ? ` — ${e.warning}` : ''}.`, e.warning ? 'error' : 'ok');
      else show(`Test not sent: ${e.error || 'unknown error'}`, 'error');
      onSaved();
    } catch (e) { show(e.message === 'no_launch_date' ? 'This client has no launch date yet.' : `Could not send: ${e.message}`, 'error'); } finally { setBusy(null); }
  };
  const download = (format) => {
    const f = fromForm(form);
    const q = new URLSearchParams({ slug: a.slug, format, lang: f.lang, sections: (f.sections || []).join(','), milestones: (f.milestones || []).join(','), loop: f.loop ? '1' : '0', every: String(f.loopEvery), launch: f.launchOn || '' });
    if (win) q.set('window', win);
    window.location.href = `/api/ads/reports/download?${q}`;
  };
  const addMilestone = () => {
    const n = Math.round(Number(addDay));
    if (!Number.isFinite(n) || n < 1) return;
    set('milestones')(normalizeMilestones([...(form.milestones || []), n])); setAddDay('');
  };
  const toggleSection = (k) => set('sections')(form.sections.includes(k) ? form.sections.filter((x) => x !== k) : [...form.sections, k]);
  const insert = (k) => set('body')(`${form.body}{${k}}`);

  return (
    <section className="rounded-[16px] bg-white p-5 space-y-4" style={CARD}>
      <div className="flex flex-wrap items-center gap-3">
        <Logo src={absLogo(country, a.logo)} />
        <div className="min-w-0 flex-1">
          <div className="text-[17px] font-bold truncate" style={{ color: T.textPrimary }}>{a.name}</div>
          <div className="text-[12px]" style={{ color: T.textSecondary }}>
            {a.ads.length} placement{a.ads.length === 1 ? '' : 's'} · launch {launch ? en(launch) : 'unknown'}{form.launchMode === 'custom' ? ' (custom)' : ' (first placement start)'}{a.endOn ? ` · ended ${en(a.endOn)}` : ''}
          </div>
        </div>
        <Pill tone={live ? 'success' : 'info'}>{live ? 'Live: sends to the client' : 'Test mode'}</Pill>
        <Switch on={!!form.enabled} onChange={(v) => set('enabled')(v)} label={form.enabled ? 'Automatic reports ON' : 'Automatic reports OFF'} />
      </div>
      {form.enabled && live && !clientTo.length ? <Banner tone="warning">Live mode needs at least one client address — nothing is sent without one.</Banner> : null}
      <NextUp form={form} preview={preview} live={live} clientTo={clientTo} testTo={testTo} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Box title="Who gets the reports" sub="Sent from info@casa-libre.com as “Casa-Libre”. Each client has its own addresses and mode.">
          <Field label="Client addresses (comma-separated)">
            <input className={inputCls} value={form.recipients} onChange={set('recipients')} placeholder="info@client.com, owner@client.com" />
          </Field>
          <Field label="Test addresses (comma-separated)">
            <input className={inputCls} value={form.testRecipients} onChange={set('testRecipients')} placeholder={TEST_ADDRESS} />
          </Field>
          <div className="flex flex-wrap gap-4 text-[13px]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="radio" name={`mode-${a.slug}`} checked={!live} onChange={() => set('mode')('test')} /><b>Test</b> — only to the test addresses, “[TEST]” in the subject</label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="radio" name={`mode-${a.slug}`} checked={live} onChange={() => set('mode')('live')} /><b>Live</b> — to the client addresses</label>
          </div>
          <div className="text-[11.5px]" style={{ color: T.textSecondary }}>
            {live
              ? <>Automatic reports go to <b>{clientTo.join(', ') || 'no client address yet'}</b>{a.settings.liveOn ? ` (live since ${en(a.settings.liveOn)})` : ''}.</>
              : <>Automatic reports go only to <b>{testTo.join(', ')}</b>. The client gets nothing until you switch to Live.</>}
            {' '}“Send test now” always goes to the test addresses.
          </div>
        </Box>

        <Box title="Format and language">
          <div className="flex flex-wrap gap-4 text-[13px]">
            {FORMAT_OPTIONS.map(([k, l]) => (
              <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer"><input type="radio" name={`fmt-${a.slug}`} checked={form.format === k} onChange={() => set('format')(k)} />{l}</label>
            ))}
          </div>
          <div className="flex flex-wrap gap-4 text-[13px]">
            <span style={{ color: T.textSecondary }}>Report language:</span>
            {[['es', 'Spanish'], ['en', 'English'], ['both', 'Spanish + English']].map(([k, l]) => (
              <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer"><input type="radio" name={`lang-${a.slug}`} checked={form.lang === k} onChange={() => set('lang')(k)} />{l}</label>
            ))}
          </div>
          {form.lang === 'both' ? (
            <div className="text-[11.5px]" style={{ color: T.textSecondary }}>
              The email and the CSV are in Spanish; {form.format === 'csv' ? 'pick PDF or PDF + CSV to also attach' : 'it attaches'} a Spanish PDF and an English PDF (same numbers). Download gives the Spanish file.
            </div>
          ) : null}
        </Box>

        <Box title="What to include" sub="Totals only. Visitor IPs, emails, phones, names and the click log are never included; our own team's visits (Pakistan) are left out.">
          <div className="grid gap-1.5 sm:grid-cols-2">
            {SECTIONS.map((s) => (
              <label key={s.key} className="flex items-start gap-2 text-[13px] cursor-pointer" style={{ color: T.textBody }}>
                <input type="checkbox" className="mt-[3px]" checked={form.sections.includes(s.key)} onChange={() => toggleSection(s.key)} />
                <span><b style={{ color: T.textPrimary }}>{s.label}</b><span className="block text-[11.5px]" style={{ color: T.textSecondary }}>{s.hint}</span></span>
              </label>
            ))}
          </div>
        </Box>

        <Box title="Schedule" sub="Days after launch. Each report covers the days since the previous one (Day 0–7, Day 7–14, Day 14–30) and goes out the day its period ends.">
          <div className="flex flex-wrap items-center gap-1.5">
            {(form.milestones || []).map((d) => (
              <span key={d} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12.5px] font-semibold" style={{ border: `1px solid ${T.borderLight}` }}>
                Day {d}
                <button type="button" aria-label={`Remove day ${d}`} className="text-[14px] leading-none px-0.5" style={{ color: T.textMuted }}
                  onClick={() => set('milestones')((form.milestones || []).filter((x) => x !== d).length ? form.milestones.filter((x) => x !== d) : DEFAULT_MILESTONES)}>×</button>
              </span>
            ))}
            <input type="number" min="1" max="3650" className="w-[80px] px-2 py-1 rounded-[8px] border border-ink/20 text-[13px]" value={addDay} onChange={(e) => setAddDay(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addMilestone(); } }} placeholder="day" />
            <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={addMilestone}>Add</button>
          </div>
          <label className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: T.textBody }}>
            <input type="checkbox" checked={!!form.loop} onChange={set('loop')} />
            <b style={{ color: T.textPrimary }}>Keep in loop</b> — after the last one, a report every
            <input type="number" min="1" max="365" className="w-[70px] px-2 py-1 rounded-[8px] border border-ink/20 text-[13px]" value={form.loopEvery} onChange={set('loopEvery')} disabled={!form.loop} />
            days
          </label>
          <div className="flex flex-wrap items-center gap-3 text-[13px]" style={{ color: T.textBody }}>
            <span style={{ color: T.textSecondary }}>Launch date:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="radio" name={`launch-${a.slug}`} checked={form.launchMode !== 'custom'} onChange={() => set('launchMode')('auto')} />Automatic ({a.autoLaunch ? en(a.autoLaunch) : 'none yet'})</label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="radio" name={`launch-${a.slug}`} checked={form.launchMode === 'custom'} onChange={() => set('launchMode')('custom')} />Custom</label>
            {form.launchMode === 'custom' ? <input type="date" className="px-2 py-1 rounded-[8px] border border-ink/20 text-[13px]" value={form.launchOn} onChange={set('launchOn')} /> : null}
          </div>
        </Box>
      </div>

      <Box title="Email" sub="Placeholders are filled in for each report. No unsubscribe line is added.">
        <Field label="Subject"><input className={inputCls} value={form.subject} onChange={set('subject')} maxLength={300} /></Field>
        <Field label="Message"><textarea className={`${inputCls} min-h-[260px] font-mono text-[13px]`} value={form.body} onChange={set('body')} maxLength={6000} /></Field>
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span style={{ color: T.textSecondary }}>Insert:</span>
          {PLACEHOLDERS.map(([k, hint]) => (
            <button key={k} type="button" title={hint} onClick={() => insert(k)} className="font-mono rounded-[6px] bg-white px-1.5 py-0.5" style={{ border: `1px solid ${T.borderLight}`, color: T.textBody }}>{`{${k}}`}</button>
          ))}
          <button type="button" className="ml-auto underline" style={{ color: T.textSecondary }} onClick={() => setForm((f) => ({ ...f, subject: DEFAULT_SUBJECT, body: DEFAULT_BODY }))}>Reset to the default text</button>
        </div>
        <div className="rounded-[10px] bg-white p-3 text-[12.5px]" style={{ border: `1px solid ${T.borderLight}`, color: T.textBody }}>
          <button type="button" className="font-semibold underline" style={{ color: T.textPrimary }} onClick={() => setShowEn(!showEn)}>{showEn ? 'Hide' : 'Show'} the English translation of the default text</button>
          {showEn ? (
            <div className="mt-2 space-y-2">
              <div><b>Subject:</b> {DEFAULT_SUBJECT_EN}</div>
              <pre className="whitespace-pre-wrap font-sans">{DEFAULT_BODY_EN}</pre>
              <div style={{ color: T.textSecondary }}>For reading only — the email is sent with the text in the boxes above.</div>
            </div>
          ) : null}
        </div>
      </Box>

      <Box title="Report periods" sub={launch ? `From launch on ${en(launch)}. Shown with the form as it is now (save to apply).` : 'No launch date yet: this client has no placement start date.'}>
        {preview.length ? (
          <div className="overflow-x-auto cl-scroll">
            <table className="w-full min-w-[560px]">
              <tbody>
                {preview.map((w) => {
                  const [tone, label] = STATE[w.state] || STATE.upcoming;
                  return (
                    <tr key={w.key} className="border-t first:border-t-0" style={{ borderColor: T.borderLight }}>
                      <td className="py-1.5 pr-3 text-[13px] font-semibold whitespace-nowrap" style={{ color: T.textPrimary }}>{periodLabel(w, 'en')}</td>
                      <td className="py-1.5 pr-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{en(w.from)} – {en(w.to)}</td>
                      <td className="py-1.5 pr-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textSecondary }}>sends {en(w.endsOn)}</td>
                      <td className="py-1.5"><Pill tone={tone}>{label}{w.sent && !/^(redirect |sending )/.test(w.sent) ? ` ${fmtWhen(w.sent)}` : ''}</Pill></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Box>

      <div className="sticky bottom-0 z-10 -mx-5 px-5 py-3 flex flex-wrap items-center gap-2 bg-white rounded-b-[16px]" style={{ borderTop: `1px solid ${T.borderLight}` }}>
        <button type="button" className={btnPrimary} onClick={() => save()} disabled={!!busy || !dirty}>{busy === 'save' ? 'Saving…' : dirty ? 'Save' : 'Saved'}</button>
        <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={sendTest} disabled={!!busy || !page.bridgeReady || !launch}
          title={`Builds the latest finished period (or the first one so far) and emails it only to ${testTo.join(', ')}`}>
          {busy === 'test' ? 'Sending…' : `Send test now → ${testTo.join(', ')}`}
        </button>
        <span className="mx-1 h-5 w-px" style={{ background: T.borderLight }} />
        <select className="px-2 py-1.5 rounded-[8px] border border-ink/20 text-[12.5px] bg-white" value={win} onChange={(e) => setWin(e.target.value)} aria-label="Period to download">
          <option value="">Latest period</option>
          {finished.map((w) => <option key={w.key} value={w.key}>{periodLabel(w, 'en')} ({en(w.from)} – {en(w.to)})</option>)}
        </select>
        <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => download('pdf')} disabled={!launch}>Download PDF</button>
        <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => download('csv')} disabled={!launch}>Download CSV</button>
        {dirty ? <span className="text-[12px]" style={{ color: T.warning }}>Unsaved changes</span> : null}
      </div>

      {history.length ? (
        <div className="text-[12.5px] space-y-1" style={{ color: T.textBody }}>
          <div className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Recent reports</div>
          {history.map((h, i) => (
            <div key={`${h.at}-${i}`} className="flex flex-wrap items-center gap-2">
              <span style={{ color: T.textSecondary }}>{fmtWhen(h.at)}</span>
              <span>{h.period}</span>
              <span style={{ color: T.textSecondary }}>→ {(h.recipients || []).join(', ') || '—'}</span>
              {h.test ? <Pill tone="info">Test</Pill> : null}
              {h.ok ? <Pill tone={h.warning ? 'warning' : 'success'}>{h.warning ? 'Sent, no files' : 'Sent'}</Pill> : <Pill tone="danger">Failed</Pill>}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default function AdvertiserReportsPage() {
  const { data, error, loading, reload } = useAdsData('/api/ads/reports');
  const [toast, show] = useToast();
  const country = data?.country || 'py';
  const list = data?.advertisers || [];
  const history = data?.history || [];
  // Only while the newest sent report went without its files (older ones were sent before the
  // info@ script could attach files — they don't mean anything is wrong now).
  const newestSent = history.find((h) => h.ok);
  const oldScript = !!newestSent?.warning;

  // Which client is open: ?client=slug, else the first one.
  const [picked, setPicked] = useState(null);
  useEffect(() => { try { setPicked(new URLSearchParams(window.location.search).get('client')); } catch { /* ignore */ } }, []);
  const selected = list.find((a) => a.slug === picked)?.slug || list[0]?.slug || null;
  const pick = (slug) => {
    setPicked(slug);
    try { const u = new URL(window.location.href); u.searchParams.set('client', slug); window.history.replaceState(null, '', u); } catch { /* ignore */ }
    setTimeout(() => document.getElementById('client-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const current = list.find((a) => a.slug === selected);
  const onCount = list.filter((a) => a.settings?.enabled).length;
  const liveCount = list.filter((a) => a.settings?.mode === 'live').length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Report automation"
        sub={`Each advertising client in ${COUNTRY_NAMES[country] || country} gets its own report of how its placements did — Day 0–7, Day 7–14, Day 14–30 after launch, then every N days. Checked once a day; each period is sent once.`}
      />
      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data?.pending ? <Banner tone="warning"><b>Advertiser placements are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run migrations 031–033 (buyer portal repo).</Banner> : null}
      {data && !data.pending && !data.bridgeReady ? <Banner tone="warning"><b>The info@ Gmail bridge is not connected</b> (GMAIL_BRIDGE_URL / GMAIL_BRIDGE_SECRET), so nothing can be sent. Downloads still work.</Banner> : null}
      {oldScript ? <Banner tone="warning"><b>The last report went out without its files.</b> The info@ Gmail script must be the updated one: paste gmail-bridge.gs into script.google.com and redeploy it (Deploy → Manage deployments → Edit → New version), then use “Send test now”.</Banner> : null}
      {loading && !data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading…</div> : null}
      {data && !data.pending && !list.length ? <div className="rounded-[14px] p-8 text-center text-[13px]" style={{ ...CARD, color: T.textMuted }}>No clients yet — create a placement in Placements first.</div> : null}

      {list.length ? (
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Clients — {list.length} · reports on for {onCount} · live for {liveCount}</h2>
            <span className="text-[12px]" style={{ color: T.textSecondary }}>New clients start <b>off</b> and in <b>Test</b> mode (reports only to the test address). Switch to Live per client.</span>
          </div>
          <ClientList list={list} page={data} country={country} selected={selected} onPick={pick} />
        </section>
      ) : null}

      {current ? (
        <div id="client-settings" className="scroll-mt-4">
          <AdvertiserCard key={current.slug} a={current} page={data} country={country} onSaved={reload} show={show} />
        </div>
      ) : null}

      {history.length ? (
        <section className="space-y-2">
          <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>History — all clients, last {history.length} report{history.length === 1 ? '' : 's'}</h2>
          <TableBox head={['When', 'Client', 'Period', 'Dates', 'Sent to', 'Kind', 'Result']} minWidth={980}>
            {history.map((h, i) => (
              <tr key={`${h.at}-${i}`} className="border-t" style={{ borderColor: T.borderLight }}>
                <td className={`${td} whitespace-nowrap`}>{fmtWhen(h.at)}</td>
                <td className={td}>{h.advertiser || h.slug}</td>
                <td className={`${td} whitespace-nowrap`}>{h.period || '—'}</td>
                <td className={`${td} whitespace-nowrap`} style={{ color: T.textSecondary }}>{h.from ? `${en(h.from)} – ${en(h.to)}` : '—'}</td>
                <td className={td}>{(h.recipients || []).join(', ') || '—'}{h.redirected && !h.test ? <span className="block text-[11.5px]" style={{ color: T.textMuted }}>test mode</span> : null}</td>
                <td className={td}>{h.test ? 'Test' : 'Automatic'}{h.files?.length ? <span className="block text-[11.5px]" style={{ color: T.textMuted }}>{h.files.join(' + ').toUpperCase()}</span> : null}</td>
                <td className={td}>
                  {h.ok ? <Pill tone={h.warning ? 'warning' : 'success'}>OK</Pill> : <Pill tone="danger">Error</Pill>}
                  {h.error || h.warning ? <span className="block text-[11.5px] mt-1" style={{ color: h.ok ? T.warning : T.danger }}>{h.error || h.warning}</span> : null}
                </td>
              </tr>
            ))}
          </TableBox>
        </section>
      ) : null}
      <Toast toast={toast} />
    </div>
  );
}
