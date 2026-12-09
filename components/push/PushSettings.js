'use client';
// Notifications → Settings: every AUTOMATIC app notification — switch it on/off, change its
// text, its send hours and limits. Saved in push_settings (migration 035); the website reads
// them on every hourly run (lib/pushCatalog.js), so a change applies from the next run.
// API: /api/push/settings. Active country. Each kind also shows how many were sent and opened
// (tapped) and the click rate — /api/push/settings/stats (owner 2026-12-09).
import { useCallback, useEffect, useState } from 'react';
import { T, CARD, inputCls, btnPrimary, Banner, fmtDate } from '@/components/automations/ui';
import { PUSH_KINDS } from '@/lib/pushStats';
import { IosNotification, AndroidNotification } from '@/components/push/PhoneNotification';

const NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
const CONFIG_LABEL = {
  hourFrom: ['Send from', 'h (local time)'], hourTo: ['Until', 'h (not including)'],
  maxPerDay: ['At most', 'notifications a day per phone (all kinds)'], minGapHours: ['At least', 'hours between two notifications'],
  repeatDays: ['The same kind again after', 'days'], listingRepeatDays: ['The same listing again after', 'days'],
  days: ['Look back', 'days'], minDays: ['Untouched for at least', 'days'], maxDays: ['and at most', 'days'],
  minListings: ['Only with at least', 'listings in the area'],
};
const GROUPS = [
  { key: 'owner', title: 'Listing owners', sub: 'Notifications about the person’s own listings (channel “My listings”).', kinds: ['contact', 'views', 'promo', 'drafts'] },
  { key: 'buyer', title: 'Buyers', sub: 'Everyone with notifications on, phones without an account included. The most useful kind with real data wins, in this order.', kinds: ['buyer_price_drop', 'buyer_saved_gone', 'buyer_new_in_area', 'buyer_similar', 'buyer_comeback', 'buyer_home_of_day', 'buyer_market_fact'] },
  { key: 'welcome', title: 'Welcome', sub: 'Sent to a phone every time its notifications are turned ON: the first time, and again after they were turned off and on again (card, Account switch, phone settings, iPhone quiet notifications).', kinds: ['welcome'] },
];

function Switch({ on, busy, onClick, label }) {
  return (
    <button onClick={onClick} disabled={busy} role="switch" aria-checked={on} aria-label={label}
      className="inline-flex items-center gap-2.5 pl-1.5 pr-3.5 py-1 rounded-full border text-[12.5px] font-semibold transition-colors disabled:opacity-50 shrink-0"
      style={on ? { background: T.successSurface, borderColor: T.success, color: T.success } : { background: T.bgWhite, borderColor: 'rgba(17,17,17,.2)', color: T.textBody }}>
      <span className="relative w-9 h-5 rounded-full transition-colors" style={{ background: on ? T.success : 'rgba(17,17,17,.2)' }}>
        <span className="absolute top-[3px] w-3.5 h-3.5 rounded-full bg-white shadow transition-all" style={{ left: on ? 19 : 3 }} />
      </span>
      {on ? 'On' : 'Off'}
    </button>
  );
}

function ConfigFields({ config, defaults, value, onChange, errors }) {
  const keys = Object.keys(defaults || {});
  if (!keys.length) return null;
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2.5">
      {keys.map((k) => {
        const [pre, post] = CONFIG_LABEL[k] || [k, ''];
        return (
          <label key={k} className="text-[12.5px] flex items-center gap-1.5" style={{ color: T.textBody }}>
            {pre}
            <input type="number" className="w-16 px-2 py-1 rounded-md border border-ink/20 bg-white text-[13px] tabular-nums"
              value={value[k] ?? config[k]} onChange={(e) => onChange(k, e.target.value)} />
            <span style={{ color: T.textMuted }}>{post}</span>
            {errors?.[`config.${k}`] ? <span style={{ color: T.danger }}>{errors[`config.${k}`]}</span> : null}
          </label>
        );
      })}
    </div>
  );
}

const num = (v) => Number(v || 0).toLocaleString('en-US');
const rate = (n, of) => (of ? `${((100 * n) / of).toFixed(n && (100 * n) / of < 10 ? 1 : 0)}%` : '—');
const sumStats = (list) => list.filter(Boolean).reduce((a, b) => ({
  sent: a.sent + b.sent, failed: a.failed + b.failed, opened: a.opened + b.opened, trackedSent: a.trackedSent + b.trackedSent,
  last: !a.last || (b.last && b.last > a.last) ? b.last : a.last,
}), { sent: 0, failed: 0, opened: 0, trackedSent: 0, last: null });

// Sent / opened / click rate for one kind (or the sum of a group's kinds).
function KindStats({ st, tracking, loading }) {
  if (loading) return <div className="text-[12px]" style={{ color: T.textMuted }}>Loading sent and click numbers…</div>;
  const all = st?.all || sumStats([]);
  const d30 = st?.d30 || sumStats([]);
  const counting = !!tracking?.since;
  const tiles = [
    ['Sent, all time', num(all.sent), all.failed ? `${num(all.failed)} failed` : 'none failed'],
    ['Sent, last 30 days', num(d30.sent), counting ? `click rate ${rate(d30.opened, d30.trackedSent)}` : ''],
    ['Opened (tapped)', counting ? num(all.opened) : '—', counting ? 'all time' : 'taps not counted yet'],
    ['Click rate', counting ? rate(all.opened, all.trackedSent) : '—', counting ? `${num(all.opened)} of ${num(all.trackedSent)} sent since taps are counted` : 'needs the app update'],
    ['Last sent', all.last ? fmtDate(all.last, true) : 'never', ''],
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px overflow-hidden rounded-[10px]" style={{ background: T.borderLight, border: `1px solid ${T.borderLight}` }}>
      {tiles.map(([label, value, sub]) => (
        <div key={label} className="px-3 py-2" style={{ background: T.bgSurface }}>
          <div className="text-[10.5px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{label}</div>
          <div className="text-[16px] font-bold tabular-nums leading-tight mt-0.5" style={{ color: T.textPrimary }}>{value}</div>
          {sub ? <div className="text-[11px] mt-0.5" style={{ color: T.textSecondary }}>{sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

// The real notifications this kind sent (newest different messages), drawn as the phone shows
// them — iPhone or Android, whichever got it most — in English with "See original".
function Example({ m }) {
  const [orig, setOrig] = useState(false);
  const hasEn = (m.titleEn && m.titleEn !== m.title) || (m.bodyEn && m.bodyEn !== m.body);
  const title = orig || !hasEn ? m.title : m.titleEn || m.title;
  const body = orig || !hasEn ? m.body : m.bodyEn || m.body;
  const android = m.android > m.ios;
  const phones = [m.ios ? `${num(m.ios)} iPhone` : null, m.android ? `${num(m.android)} Android` : null].filter(Boolean).join(' · ');
  return (
    <div className="space-y-1.5">
      {android ? <AndroidNotification title={title} body={body} at={m.last} /> : <IosNotification title={title} body={body} at={m.last} />}
      <div className="px-1 text-[11px] leading-snug" style={{ color: 'rgba(255,255,255,.78)' }}>
        Sent {num(m.times)} time{m.times === 1 ? '' : 's'}{phones ? ` (${phones})` : ''} · opened {num(m.opened)} · last {fmtDate(m.last, true)}
        {hasEn ? <> · <button type="button" className="underline" onClick={() => setOrig((v) => !v)}>{orig ? 'See English' : 'See original'}</button></> : null}
      </div>
    </div>
  );
}

function KindExamples({ list, loading, enabled }) {
  if (loading) return null;
  return (
    <div className="rounded-[14px] p-4" style={{ background: 'linear-gradient(135deg,#2b3a55 0%,#4a3b63 55%,#7a4b5c 100%)' }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <p className="text-[12px] font-semibold text-white">What people actually got{list?.length ? ` — the ${list.length === 1 ? 'latest message' : `${list.length} latest different messages`}` : ''}</p>
        <p className="text-[11px]" style={{ color: 'rgba(255,255,255,.7)' }}>{list?.length ? 'Shown in English as it looks on the phone · “See original” = the exact words sent' : ''}</p>
      </div>
      {list?.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.map((m, i) => <Example key={i} m={m} />)}</div>
      ) : (
        <p className="text-[12.5px]" style={{ color: 'rgba(255,255,255,.8)' }}>{enabled ? 'Nothing sent yet in this country — the first one will show here.' : 'Switched off — nothing sent yet.'}</p>
      )}
    </div>
  );
}

// One kind (or a group's global settings): switch, texts, numbers, save.
function KindCard({ kind, s, d, saved, onSave, global = false, title, sub, stats, examples }) {
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const info = PUSH_KINDS[kind] || {};
  const builtInText = d.title != null;     // owner kinds have a fixed text; buyer kinds change with the data
  const dirty = Object.keys(draft).length > 0;
  const save = async (patch, what) => {
    setBusy(what); setMsg('');
    const r = await onSave({ kind, ...patch });
    setBusy('');
    if (r.errors) { setErrors(r.errors); return; }
    setErrors({}); setDraft({}); setMsg('Saved — applies from the next run.');
  };
  const cfgDraft = draft.config || {};
  return (
    <div className="px-5 md:px-6 py-4 border-b last:border-b-0" style={{ borderColor: T.borderLight }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-[720px]">
          <p className="text-[14.5px] font-semibold" style={{ color: T.textPrimary }}>{title || info.label || kind}</p>
          <p className="text-[12.5px]" style={{ color: T.textSecondary }}>{sub || [info.when, info.who].filter(Boolean).join(' · ')}</p>
        </div>
        <Switch on={s.enabled} busy={!!busy} label={`${title || info.label}: on or off`} onClick={() => save({ enabled: !s.enabled }, 'toggle')} />
      </div>
      <div className="mt-3 space-y-3">
        {stats ? <KindStats {...stats} /> : null}
        {examples ? <KindExamples {...examples} enabled={s.enabled} /> : null}
        {!global && (d.vars || []).length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[12px] font-semibold mb-1" style={{ color: T.textBody }}>Title</span>
              <input className={inputCls} value={draft.title ?? (s.custom || builtInText ? s.title || '' : '')} maxLength={120}
                placeholder={builtInText ? d.title : 'Built-in text (changes with the data)'}
                onChange={(e) => setDraft((x) => ({ ...x, title: e.target.value }))} />
              {errors.title ? <span className="text-[11.5px]" style={{ color: T.danger }}>{errors.title}</span> : null}
            </label>
            <label className="block">
              <span className="block text-[12px] font-semibold mb-1" style={{ color: T.textBody }}>Text</span>
              <textarea className={inputCls} rows={2} value={draft.body ?? (s.custom || builtInText ? s.body || '' : '')} maxLength={400}
                placeholder={builtInText ? d.body : 'Built-in text (changes with the data)'}
                onChange={(e) => setDraft((x) => ({ ...x, body: e.target.value }))} />
              {errors.body ? <span className="text-[11.5px]" style={{ color: T.danger }}>{errors.body}</span> : null}
            </label>
            <p className="md:col-span-2 text-[11.5px]" style={{ color: T.textMuted }}>
              Fill-ins: {(d.vars || []).map((v) => <code key={v} className="mx-0.5 px-1 rounded bg-ink/5">{`{${v}}`}</code>)}
              {kind.startsWith('buyer_') || kind === 'welcome' ? ' · Your text goes to Spanish phones; English / Portuguese phones keep the built-in text. Empty = built-in text.' : ' · Empty = the original text.'}
            </p>
          </div>
        )}
        <ConfigFields config={s.config} defaults={d.config} value={cfgDraft} errors={errors}
          onChange={(k, v) => setDraft((x) => ({ ...x, config: { ...(x.config || {}), [k]: v } }))} />
        <div className="flex flex-wrap items-center gap-3">
          {dirty && (
            <button className={btnPrimary} disabled={!dirty || !!busy} onClick={() => save(draft, 'save')}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          )}
          {!global && s.custom ? <button className="text-[12px] underline" style={{ color: T.textSecondary }} disabled={!!busy} onClick={() => save({ title: '', body: '' }, 'reset')}>Back to the original text</button> : null}
          {msg ? <span className="text-[12px]" style={{ color: T.success }}>{msg}</span> : null}
          {saved?.updated_at ? <span className="text-[11.5px]" style={{ color: T.textMuted }}>Last changed {fmtDate(saved.updated_at, true)}{saved.updated_by ? ` by ${saved.updated_by}` : ''}</span> : null}
        </div>
      </div>
    </div>
  );
}

export default function PushSettings() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/push/settings', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not load');
      setData(j);
    } catch (e) { setErr(String(e.message || e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const [stats, setStats] = useState(null);     // null = loading; { kinds, tracking } or { error }
  useEffect(() => {
    fetch('/api/push/settings/stats', { cache: 'no-store' }).then((r) => r.json()).then(setStats).catch((e) => setStats({ error: String(e.message || e) }));
  }, []);
  const statsFor = (kinds) => ({
    loading: !stats, tracking: stats?.tracking,
    st: { all: sumStats(kinds.map((k) => stats?.kinds?.[k]?.all)), d30: sumStats(kinds.map((k) => stats?.kinds?.[k]?.d30)) },
  });
  const onSave = async (patch) => {
    const r = await fetch('/api/push/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { errors: j.errors || { title: j.error || 'Could not save' } };
    setData(j);
    return {};
  };

  if (err) return <Banner>Couldn&apos;t load: {err}</Banner>;
  if (!data) return <p className="text-[13px]" style={{ color: T.textMuted }}>Loading…</p>;
  if (data.pending) return <Banner tone="warning"><b>Not set up for this country yet.</b> Run <span className="font-mono">migrations/035_push_admin.sql</span> (buyer portal repo) in this country&apos;s AiroBase SQL editor, then reload.</Banner>;

  const { settings: S, defaults: Dft, saved } = data;
  return (
    <div className="space-y-6">
      <Banner tone="info">Settings for {NAMES[data.country] || data.country}. The website checks them every hour (automatic notifications run once an hour). Notifications you write yourself are on the Send tab.
        {' '}Each notification shows how many were sent and opened: <b>click rate</b> = opened ÷ sent since the app started counting taps{stats?.tracking?.since ? ` (${fmtDate(stats.tracking.since)})` : ''}.</Banner>
      {stats?.error ? <Banner tone="warning">Couldn&apos;t load the sent and click numbers: {stats.error}</Banner> : null}
      {GROUPS.map((g) => (
        <section key={g.key} style={CARD} className="overflow-hidden">
          <div className="px-5 md:px-6 py-4 border-b" style={{ borderColor: T.borderLight, background: T.bgSurface }}>
            <h2 className="text-[17px] font-bold" style={{ color: T.textPrimary }}>{g.title}</h2>
            <p className="text-[12.5px]" style={{ color: T.textSecondary }}>{g.sub}</p>
          </div>
          <KindCard kind={g.key} s={S[g.key]} d={Dft[g.key]} saved={saved[g.key]} onSave={onSave} global
            stats={statsFor(g.kinds)} title={`All ${g.title.toLowerCase()} notifications`} sub={g.key === 'owner' ? 'Master switch and send hours for the four below (“Someone is interested” is sent right away, any time).' : 'Master switch, send hours and how many a day. Notifications sent by the team count towards the daily limit too.'} />
          {g.kinds.map((k) => <KindCard key={k} kind={k} s={S[k]} d={Dft[k]} saved={saved[k]} onSave={onSave} stats={statsFor([k])} examples={{ loading: !stats, list: stats?.samples?.[k] || [] }} />)}
        </section>
      ))}
    </div>
  );
}
