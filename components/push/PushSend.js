'use client';
// Notifications → Send: write a notification (title, text, the app screen it opens, who gets
// it), save it, then send it now, schedule it (the website's hourly run sends it), or send a
// test to your own phone first. Saved ones stay in the list below to send again.
// API: /api/push/campaigns (+ /send). Active country.
import { useCallback, useEffect, useState } from 'react';
import { T, CARD, inputCls, btnPrimary, btnSecondary, Banner, Pill } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';

const EMPTY = { id: null, name: '', title: '', body: '', screen: '/(tabs)', property: '', audience: 'buyers', channel: 'news' };
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const TZ = { py: 'America/Asuncion', bo: 'America/La_Paz', uy: 'America/Montevideo', ve: 'America/Caracas', sv: 'America/El_Salvador' };
const NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
const when = (iso, cc) => {
  if (!iso) return '—';
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: TZ[cc] || TZ.py, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)); } catch { return iso; }
};
// datetime-local value (the computer's time) for "in 1 hour"
const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function Field({ label, hint, error, children }) {
  return (
    <label className="block">
      <span className="block text-[12.5px] font-semibold mb-1" style={{ color: T.textBody }}>{label}</span>
      {children}
      {error ? <span className="block text-[11.5px] mt-1" style={{ color: T.danger }}>{error}</span>
        : hint ? <span className="block text-[11.5px] mt-1" style={{ color: T.textMuted }}>{hint}</span> : null}
    </label>
  );
}

function PhonePreview({ title, body }) {
  return (
    <div className="rounded-[22px] p-3" style={{ background: '#1d1d1f' }}>
      <div className="rounded-[14px] px-3.5 py-3" style={{ background: 'rgba(255,255,255,.92)' }}>
        <div className="flex items-center gap-2 mb-1">
          <span className="w-5 h-5 rounded-[5px] bg-ink text-paper text-[9px] font-bold grid place-items-center">CL</span>
          <span className="text-[11px] font-semibold uppercase tracking-wide text-ink/55">Casa Libre · now</span>
        </div>
        <p className="text-[13.5px] font-semibold text-ink leading-snug">{title || 'Title'}</p>
        <p className="text-[13px] text-ink/75 leading-snug mt-0.5 whitespace-pre-wrap">{body || 'The text of the notification'}</p>
      </div>
    </div>
  );
}

const STATUS = {
  draft: ['neutral', 'Draft'], scheduled: ['info', 'Scheduled'], sending: ['warning', 'Sending…'], sent: ['success', 'Sent'], failed: ['danger', 'Failed'],
};

export default function PushSend() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [sendAt, setSendAt] = useState(() => localInput(new Date(Date.now() + 3600e3)));
  const [testEmails, setTestEmails] = useState('');
  const { dialog, confirm } = useDialog();

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/push/campaigns', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not load');
      setData(j);
    } catch (e) { setErr(String(e.message || e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (err) return <Banner>Couldn&apos;t load: {err}</Banner>;
  if (!data) return <p className="text-[13px]" style={{ color: T.textMuted }}>Loading…</p>;
  if (data.pending) return <Banner tone="warning"><b>Not set up for this country yet.</b> Run <span className="font-mono">migrations/035_push_admin.sql</span> (buyer portal repo) in this country&apos;s AiroBase SQL editor, then reload.</Banner>;

  const cc = data.country;
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const reach = data.counts?.[form.audience];

  // save the form → the campaign id (null on error)
  const save = async () => {
    setNote('');
    const r = await fetch('/api/push/campaigns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setErrors(j.errors || {}); if (!j.errors) setNote(j.error || 'Could not save'); return null; }
    setData(j);
    setForm((f) => ({ ...f, id: j.saved || f.id }));
    return j.saved || form.id;
  };
  const act = async (id, body) => {
    const r = await fetch('/api/push/campaigns/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Failed');
    return j;
  };
  const run = async (what, fn) => {
    if (busy) return;
    setBusy(what); setNote('');
    try { await fn(); } catch (e) { setNote(String(e.message || e)); } finally { setBusy(''); load(); }
  };

  const onSaveDraft = () => run('save', async () => { const id = await save(); if (id) setNote('Saved.'); });
  const onSendNow = (c) => run('now', async () => {
    const target = c || form;
    const n = data.counts?.[target.audience] ?? 0;
    if (!(await confirm({ title: 'Send this notification now?', message: `“${target.title}” goes to ${fmt(n)} ${n === 1 ? 'phone' : 'phones'} (${data.audiences[target.audience]}) in ${NAMES[cc] || cc}. It can't be taken back.`, confirmLabel: 'Send now' }))) return;
    const id = c ? c.id : await save();
    if (!id) return;
    const j = await act(id, { mode: 'now' });
    setNote(`Sent to ${fmt(j.result?.sent)} ${j.result?.sent === 1 ? 'phone' : 'phones'}${j.result?.failed ? ` · ${fmt(j.result.failed)} failed` : ''}${j.result?.skipped ? ` · ${fmt(j.result.skipped)} skipped (switched off / already sent)` : ''}.`);
    if (!c) setForm(EMPTY);
  });
  const onSchedule = () => run('schedule', async () => {
    const at = new Date(sendAt);
    if (Number.isNaN(at.getTime())) throw new Error('Pick a date and time');
    const id = await save();
    if (!id) return;
    await act(id, { mode: 'schedule', sendAt: at.toISOString() });
    setNote(`Scheduled for ${when(at.toISOString(), cc)} (${NAMES[cc] || cc} time). The website's hourly run sends it at or soon after that time.`);
    setForm(EMPTY);
  });
  const onTest = () => run('test', async () => {
    const id = await save();
    if (!id) return;
    const j = await act(id, { mode: 'test', emails: testEmails });
    setNote(j.result?.phones ? `Test sent to ${fmt(j.result.sent)} ${j.result.sent === 1 ? 'phone' : 'phones'} of ${j.found.join(', ')}.` : `${j.found.join(', ')} has no phone with notifications on.`);
  });
  const onEdit = (c) => {
    const isProp = String(c.url).startsWith('/property/');
    setForm({ id: c.id, name: c.name || '', title: c.title, body: c.body, screen: isProp ? 'property' : c.url, property: isProp ? c.url.split('/').pop() : '', audience: c.audience, channel: c.channel || 'news' });
    setErrors({}); setNote('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const onDelete = (c) => run('delete', async () => {
    if (!(await confirm({ title: 'Delete this notification?', message: `“${c.title}” is removed from the list. Phones that already got it keep it.`, confirmLabel: 'Delete', tone: 'danger' }))) return;
    const r = await fetch(`/api/push/campaigns?id=${c.id}`, { method: 'DELETE' });
    if (!r.ok) throw new Error('Could not delete');
    if (form.id === c.id) setForm(EMPTY);
  });
  const onUnschedule = (c) => run('unschedule', async () => { await act(c.id, { mode: 'unschedule' }); });

  return (
    <div className="space-y-6">
      {dialog}
      <section style={CARD} className="overflow-hidden">
        <div className="px-5 md:px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: T.borderLight }}>
          <div>
            <h2 className="text-[17px] font-bold" style={{ color: T.textPrimary }}>{form.id ? 'Edit notification' : 'New notification'}</h2>
            <p className="text-[12.5px]" style={{ color: T.textSecondary }}>Goes to the Casa-Libre app in {NAMES[cc] || cc}. Write it in the language of the country.</p>
          </div>
          {form.id ? <button className={btnSecondary} onClick={() => { setForm(EMPTY); setErrors({}); setNote(''); }}>+ New instead</button> : null}
        </div>
        <div className="p-5 md:p-6 grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          <div className="space-y-4">
            <Field label="Title" error={errors.title} hint={`${form.title.length}/120`}>
              <input className={inputCls} value={form.title} onChange={set('title')} maxLength={120} placeholder="Ej.: Nuevas casas en tu zona" />
            </Field>
            <Field label="Text" error={errors.body} hint={`${form.body.length}/400`}>
              <textarea className={inputCls} rows={3} value={form.body} onChange={set('body')} maxLength={400} placeholder="Ej.: Esta semana se publicaron más de 100 propiedades. Miralas antes que nadie." />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Who gets it" error={errors.audience} hint={reach != null ? `${fmt(reach)} ${reach === 1 ? 'phone' : 'phones'} right now` : null}>
                <select className={inputCls} value={form.audience} onChange={set('audience')}>
                  {Object.entries(data.audiences).map(([k, l]) => <option key={k} value={k}>{l} · {fmt(data.counts?.[k])}</option>)}
                </select>
              </Field>
              <Field label="Opens in the app" error={errors.url}>
                <select className={inputCls} value={form.screen} onChange={set('screen')}>
                  {Object.entries(data.screens).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  <option value="property">A listing…</option>
                </select>
              </Field>
            </div>
            {form.screen === 'property' && (
              <Field label="Listing" error={errors.property} hint="Paste the listing's link from the website (or its id)">
                <input className={inputCls} value={form.property} onChange={set('property')} placeholder="https://casa-libre.com.py/propiedad/…" />
              </Field>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Android notification channel" hint="People can mute each channel on their phone">
                <select className={inputCls} value={form.channel} onChange={set('channel')}>
                  {Object.entries(data.channels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
              <Field label="Name in this list (optional)">
                <input className={inputCls} value={form.name} onChange={set('name')} maxLength={80} placeholder="Ej.: Boletín diciembre" />
              </Field>
            </div>

            <div className="rounded-[14px] p-4 space-y-3" style={{ background: T.bgSurface }}>
              <div className="flex flex-wrap items-end gap-2">
                <button className={btnPrimary} disabled={!!busy} onClick={() => onSendNow(null)}>{busy === 'now' ? 'Sending…' : 'Send now'}</button>
                <button className={btnSecondary} disabled={!!busy} onClick={onSaveDraft}>{busy === 'save' ? 'Saving…' : 'Save as draft'}</button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-[12px]" style={{ color: T.textSecondary }}>
                  <span className="block mb-1">Send later (your computer&apos;s time)</span>
                  <input type="datetime-local" className={inputCls + ' !w-auto'} value={sendAt} onChange={(e) => setSendAt(e.target.value)} />
                </label>
                <button className={btnSecondary} disabled={!!busy} onClick={onSchedule}>{busy === 'schedule' ? 'Scheduling…' : 'Schedule'}</button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-[12px] flex-1 min-w-[220px]" style={{ color: T.textSecondary }}>
                  <span className="block mb-1">Send a test to these accounts only (email)</span>
                  <input className={inputCls} value={testEmails} onChange={(e) => setTestEmails(e.target.value)} placeholder="omar@airosofts.com" />
                </label>
                <button className={btnSecondary} disabled={!!busy || !testEmails.trim()} onClick={onTest}>{busy === 'test' ? 'Sending…' : 'Send test'}</button>
              </div>
              {note ? <p className="text-[12.5px] font-medium" style={{ color: T.textBody }}>{note}</p> : null}
            </div>
          </div>
          <div>
            <p className="text-[12px] font-semibold mb-2" style={{ color: T.textSecondary }}>Preview</p>
            <PhonePreview title={form.title} body={form.body} />
            <p className="text-[11.5px] mt-2" style={{ color: T.textMuted }}>A sent notification counts towards the phone&apos;s daily limit, so the automatic buyer notification skips that phone that day (Settings tab).</p>
          </div>
        </div>
      </section>

      <section style={CARD} className="overflow-hidden">
        <div className="px-5 md:px-6 py-4 border-b" style={{ borderColor: T.borderLight }}>
          <h2 className="text-[17px] font-bold" style={{ color: T.textPrimary }}>Saved notifications</h2>
          <p className="text-[12.5px]" style={{ color: T.textSecondary }}>Edit, send again, or schedule. Times in {NAMES[cc] || cc} time.</p>
        </div>
        {data.campaigns.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b text-[12px] text-ink/50" style={{ borderColor: T.borderLight }}>
                  <th className="text-left font-medium px-5 py-2.5">Notification</th>
                  <th className="text-left font-medium px-3 py-2.5">Who</th>
                  <th className="text-left font-medium px-3 py-2.5">Status</th>
                  <th className="text-right font-medium px-3 py-2.5">Phones reached</th>
                  <th className="text-right font-medium px-5 py-2.5"> </th>
                </tr>
              </thead>
              <tbody>
                {data.campaigns.map((c) => {
                  const [tone, label] = STATUS[c.status] || STATUS.draft;
                  const last = c.stats?.last;
                  return (
                    <tr key={c.id} className="border-b align-top" style={{ borderColor: T.borderLight }}>
                      <td className="px-5 py-3 max-w-[420px]">
                        <p className="font-semibold text-ink">{c.title}</p>
                        <p className="text-ink/60 text-[12.5px] line-clamp-2">{c.body}</p>
                        {c.name && c.name !== c.title ? <p className="text-[11.5px] text-ink/40 mt-0.5">{c.name}</p> : null}
                      </td>
                      <td className="px-3 py-3 text-[12.5px] text-ink/70">{data.audiences[c.audience] || c.audience}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <Pill tone={tone}>{label}</Pill>
                        <p className="text-[11.5px] text-ink/50 mt-1">
                          {c.status === 'scheduled' ? `for ${when(c.send_at, cc)}` : c.sent_at ? `${c.send_count > 1 ? `${c.send_count} times · last ` : ''}${when(c.sent_at, cc)}` : `saved ${when(c.created_at, cc)}`}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {c.stats?.totalSent != null ? fmt(c.stats.totalSent) : '—'}
                        {last?.failed ? <span className="block text-[11px]" style={{ color: T.danger }}>{fmt(last.failed)} failed last time</span> : null}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button className={btnSecondary} disabled={!!busy || c.status === 'sending'} onClick={() => onEdit(c)}>Edit</button>
                        <button className={btnSecondary} disabled={!!busy || c.status === 'sending'} onClick={() => onSendNow(c)}>{c.sent_at ? 'Send again' : 'Send now'}</button>
                        {c.status === 'scheduled' ? <button className={btnSecondary} disabled={!!busy} onClick={() => onUnschedule(c)}>Unschedule</button> : null}
                        <button className={btnSecondary} disabled={!!busy || c.status === 'sending'} onClick={() => onDelete(c)}>Delete</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="px-5 py-6 text-[13px]" style={{ color: T.textMuted }}>Nothing saved yet.</p>}
      </section>
    </div>
  );
}
