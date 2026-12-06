'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMarkSeen, isNewSince } from '@/components/unread';
import PreviewEnglish from '@/components/PreviewEnglish';
import { botReason } from '@/lib/feedbackBot';
import { Star, MessageSquare, User, CheckCircle2, Circle } from 'lucide-react';

const T = {
  textPrimary: '#111111',
  textBody: '#3A3A37',
  textSecondary: '#6B6862',
  textMuted: '#9C978C',
  borderLight: '#E7E1D6',
  bgSurface: '#FAF7F1',
  gold: '#B8860B',
};
// where it came from (feedback.source) → a readable label; others show as stored
const SOURCE_LABEL = { notifications_off: 'Turned off notifications' };
const CARD = { border: `1px solid ${T.borderLight}`, borderRadius: '14px' };

const fmtDate = (v) => {
  if (!v) return '—';
  try { return new Date(v).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
  catch { return '—'; }
};

// Resolved / Not resolved + what was done (saved per country, lib/feedbackStatus.js). The AI
// reports read the same status, so a handled complaint stops showing up as open.
function StatusCell({ row, onSaved }) {
  const st = row.status || null;
  const [note, setNote] = useState(st?.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setNote(row.status?.note || ''); }, [row.status?.note]);
  async function save(resolved, n = note) {
    setBusy(true); setErr('');
    try {
      const res = await fetch('/api/feedbacks', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: row.id, resolved, note: n }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Save failed');
      onSaved(row.id, j.status || null);
    } catch (e) { setErr(String(e.message || e)); }
    finally { setBusy(false); }
  }
  const resolved = !!st?.resolved;
  const noteChanged = (note || '').trim() !== (st?.note || '');
  return (
    <div className="space-y-1.5 min-w-[210px]">
      <button type="button" disabled={busy} onClick={() => save(!resolved)} aria-pressed={resolved}
        className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1 rounded-full border disabled:opacity-50"
        title={resolved ? 'Click to mark as not resolved' : 'Click to mark as resolved'}
        style={resolved ? { background: '#E8F3EC', color: '#1F6B3A', borderColor: '#BFDCC9' } : { background: '#FBEDEA', color: '#A1392B', borderColor: '#EFC9C2' }}>
        {resolved ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />}
        {resolved ? 'Resolved' : 'Not resolved'}
      </button>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} placeholder="What was done…"
        className="w-full text-[11.5px] px-2 py-1 rounded-md border resize-y" style={{ borderColor: T.borderLight, color: T.textBody }} />
      {noteChanged ? (
        <button type="button" disabled={busy} onClick={() => save(resolved)} className="text-[11px] font-semibold px-2 py-0.5 rounded-md disabled:opacity-50" style={{ background: T.textPrimary, color: '#fff' }}>
          {busy ? 'Saving…' : 'Save note'}
        </button>
      ) : null}
      {err ? <p className="text-[10.5px]" style={{ color: '#A1392B' }}>{err}</p> : null}
    </div>
  );
}

const Stars = ({ n }) => (
  <span className="inline-flex items-center gap-0.5" title={`${n}/5`}>
    {[1, 2, 3, 4, 5].map((i) => (
      <Star key={i} className="w-3.5 h-3.5" style={{ color: T.gold }} fill={i <= n ? T.gold : 'none'} strokeWidth={1.5} />
    ))}
  </span>
);

export default function FeedbacksPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState('all');
  // Bots (Google Play's pre-launch robot and similar, lib/feedbackBot.js) stay on the page with a
  // Bot tag, but are hidden by default and never count in the numbers.
  const [who, setWho] = useState('people');
  // Status filter: open complaints first; resolved ones are one click away.
  const [state, setState] = useState('all');
  // Opening the page clears MY unread badge; rows newer than my last visit get a New tag.
  const seenSince = useMarkSeen('feedbacks');

  async function fetchRows() {
    setLoading(true); setError(false);
    try {
      const res = await fetch('/api/feedbacks', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok) setRows(json.rows || []);
      else setError(true);
    } catch { setError(true); }
    finally { setLoading(false); }
  }
  useEffect(() => { fetchRows(); }, []);
  const onSaved = (id, status) => setRows((rs) => rs.map((r) => (String(r.id) === String(id) ? { ...r, status } : r)));

  const tagged = useMemo(() => rows.map((r) => ({ ...r, bot: botReason(r) })), [rows]);
  const people = useMemo(() => tagged.filter((r) => !r.bot), [tagged]);
  const botCount = tagged.length - people.length;
  const stats = useMemo(() => {
    const total = people.length;
    // rows without stars (e.g. the reason for turning notifications off) never count in the average
    const rated = people.filter((r) => Number(r.rating) > 0);
    const sum = rated.reduce((a, r) => a + Number(r.rating), 0);
    const avg = rated.length ? (sum / rated.length).toFixed(1) : '—';
    return { total, avg };
  }, [people]);

  const byWho = who === 'bots' ? tagged.filter((r) => r.bot) : who === 'everyone' ? tagged : people;
  const isRes = (r) => !!r.status?.resolved;
  const openCount = byWho.filter((r) => !isRes(r)).length;
  const pool = state === 'open' ? byWho.filter((r) => !isRes(r)) : state === 'resolved' ? byWho.filter(isRes) : byWho;
  const shown = tab === 'all' ? pool : pool.filter((r) => Number(r.rating) === Number(tab));

  const Stat = ({ label, value }) => (
    <div className="bg-white px-4 py-3" style={CARD}>
      <div className="text-[22px] font-bold tracking-head" style={{ color: T.textPrimary }}>{value}</div>
      <div className="text-[11px] font-mono uppercase tracking-wider mt-0.5" style={{ color: T.textMuted }}>{label}</div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-head" style={{ color: T.textPrimary }}>Feedback</h1>
        <p className="text-[13px] mt-0.5" style={{ color: T.textSecondary }}>What users think of Casa Libre — star ratings and comments from the buyer portal.</p>
      </div>

      <div className="grid grid-cols-3 gap-3 max-w-[540px]">
        <Stat label="Responses" value={stats.total} />
        <Stat label="Average rating" value={stats.avg} />
        <Stat label="Bots left out" value={botCount} />
      </div>

      <div role="group" aria-label="Who" className="inline-flex gap-1 p-1 rounded-full" style={{ background: '#fff', border: `1px solid ${T.borderLight}` }}>
        {[['people', 'Real feedback', people.length], ['bots', 'Bots', botCount], ['everyone', 'Everything', tagged.length]].map(([k, label, n]) => (
          <button key={k} type="button" aria-pressed={who === k} onClick={() => setWho(k)} className="text-[12.5px] font-medium px-3.5 py-1.5 rounded-full"
            style={who === k ? { background: T.textPrimary, color: '#fff' } : { color: T.textSecondary }}>{label} <span className="tabular-nums opacity-70">{n}</span></button>
        ))}
      </div>

      <div role="group" aria-label="Status" className="inline-flex gap-1 p-1 rounded-full" style={{ background: '#fff', border: `1px solid ${T.borderLight}` }}>
        {[['all', 'All', byWho.length], ['open', 'Not resolved', openCount], ['resolved', 'Resolved', byWho.length - openCount]].map(([k, label, n]) => (
          <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)} className="text-[12.5px] font-medium px-3.5 py-1.5 rounded-full"
            style={state === k ? { background: T.textPrimary, color: '#fff' } : { color: T.textSecondary }}>{label} <span className="tabular-nums opacity-70">{n}</span></button>
        ))}
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        {[['all', 'All'], ['5', '5★'], ['4', '4★'], ['3', '3★'], ['2', '2★'], ['1', '1★']].map(([k, label]) => {
          const on = tab === k;
          const n = k === 'all' ? pool.length : pool.filter((r) => Number(r.rating) === Number(k)).length;
          return (
            <button key={k} onClick={() => setTab(k)}
              className="inline-flex items-center gap-2 text-[13px] font-medium px-3.5 py-1.5 rounded-full border transition-colors"
              style={on ? { background: T.textPrimary, color: '#fff', borderColor: T.textPrimary } : { background: '#fff', color: T.textBody, borderColor: T.borderLight }}>
              {label}
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full" style={on ? { background: 'rgba(255,255,255,0.2)' } : { background: T.bgSurface, color: T.textMuted }}>{n}</span>
            </button>
          );
        })}
      </div>

      <div className="bg-white overflow-hidden" style={CARD}>
        <div className="cl-scroll" style={{ maxHeight: 600, overflow: 'auto' }}>
          <table className="w-full min-w-[1120px]">
            <thead className="sticky top-0 z-10" style={{ background: T.bgSurface, borderBottom: `1px solid ${T.borderLight}` }}>
              <tr>
                {['User', 'Rating', 'Comment', 'Status', 'Source', 'When'].map((h, i) => (
                  <th key={i} className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-left" style={{ color: T.textSecondary, background: T.bgSurface }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                [...Array(5)].map((_, i) => (
                  <tr key={i} className="border-b animate-pulse" style={{ borderColor: T.borderLight }}>
                    {[...Array(6)].map((__, j) => (<td key={j} className="px-4 py-3"><div className="h-3 rounded" style={{ width: j === 2 ? '220px' : '80px', background: T.bgSurface }} /></td>))}
                  </tr>
                ))
              ) : error ? (
                <tr><td colSpan={6} className="px-6 py-12 text-center text-sm" style={{ color: T.textMuted }}>Couldn&apos;t load feedback. Check the DB connection.</td></tr>
              ) : shown.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center">
                    <MessageSquare className="w-10 h-10 mx-auto mb-3" style={{ color: T.borderLight }} />
                    <p className="text-sm font-medium" style={{ color: T.textSecondary }}>No feedback yet</p>
                    <p className="text-xs mt-1" style={{ color: T.textMuted }}>Ratings and comments from users will show up here.</p>
                  </td>
                </tr>
              ) : shown.map((r) => (
                <tr key={r.id} className="border-b transition-colors hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
                  <td className="px-4 py-3 text-xs max-w-[180px]">
                    {isNewSince(r.created_at, seenSince) ? <span className="inline-block mb-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: '#B23A3A', color: '#fff' }}>New</span> : null}
                    {r.bot ? <span className="inline-block mb-1 ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: T.bgSurface, color: T.textSecondary, border: `1px solid ${T.borderLight}` }} title={r.bot}>Bot</span> : null}
                    {r.name || r.email ? (
                      <>
                        <p className="text-[13px] font-medium truncate" style={{ color: T.textPrimary }} title={r.name || ''}>{r.name || '—'}</p>
                        <p className="text-[11px] font-mono truncate" style={{ color: T.textMuted }}>{r.email || '—'}</p>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: T.textMuted }}><User className="w-3 h-3" /> Anonymous</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{Number(r.rating) > 0 ? <Stars n={Number(r.rating)} /> : <span className="text-[13px]" style={{ color: T.textMuted }} title="No star rating (e.g. why they turned notifications off)">—</span>}</td>
                  <td className="px-4 py-3 text-xs max-w-[360px]" style={{ color: T.textBody }}>
                    <p className="line-clamp-3" title={r.message || ''}>{r.message || '—'}</p>
                    <PreviewEnglish text={r.message} />
                    {r.bot ? <p className="text-[11px] mt-1" style={{ color: T.textMuted }}>Detected as a bot: {r.bot}</p> : null}
                  </td>
                  <td className="px-4 py-3 align-top"><StatusCell row={r} onSaved={onSaved} /></td>
                  <td className="px-4 py-3 text-xs capitalize" style={{ color: T.textMuted }}>{SOURCE_LABEL[r.source] || r.source || 'site'}</td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: T.textMuted }}>{fmtDate(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
