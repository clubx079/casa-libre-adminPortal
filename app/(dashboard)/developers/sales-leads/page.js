'use client';
// Developers → Sales leads (active country). Roland 2026-12-07: the website's /para-desarrolladores page
// shows the three tiers without prices; "Contact sales for pricing" opens a form (name, company, phone,
// email) and each submit lands here. Real leads are emailed to DEVELOPER_CONTACT_EMAILS (the developer
// gets no email since 2026-12-08); bot-looking ones (honeypot, too fast, crawler, links, no token, rate limit) are kept
// for the record but were never forwarded. Data: /api/developers/sales-leads (buyer migration 042).
import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { T, PageHeader, Pill, Banner, fmtDate } from '@/components/automations/ui';
import { TableBox, Stat, useDevData, devCall, actBtn } from '@/components/developers/ui';
import { useDialog } from '@/components/Dialog';
import { useMarkSeen, isNewSince } from '@/components/unread';

const STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['won', 'Won'], ['lost', 'Lost'], ['spam', 'Spam']];
const TONE = { new: 'info', contacted: 'warning', won: 'success', lost: 'neutral', spam: 'danger' };
const TIER = { proyecto: 'Proyecto', destacado: 'Destacado', lanzamiento: 'Lanzamiento' };
const BOT_WHY = { honeypot: 'filled the hidden field', no_token: 'not sent from our page', bad_token: 'forged page token', too_fast: 'sent in under 3 seconds', stale: 'page open over a day', bot_agent: 'crawler / script browser', links: 'links in name or company', no_js: 'no JavaScript', rate_limited: 'over 5 an hour from one IP' };
const muted = { color: T.textMuted };
const waLink = (phone) => `https://wa.me/${String(phone || '').replace(/\D/g, '')}`;

export default function SalesLeadsPage() {
  const { data, error, loading, reload } = useDevData('/api/developers/sales-leads');
  const [show, setShow] = useState('real');   // real | bots | all
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const { dialog, confirm } = useDialog();
  const seenSince = useMarkSeen('devSalesLeads');   // per-admin unread badge (lib/unread.js); newer rows get "New"
  const leads = useMemo(() => data?.leads || [], [data]);
  const real = leads.filter((l) => !l.is_bot);
  const bots = leads.length - real.length;
  const rows = useMemo(() => {
    const k = q.trim().toLowerCase();
    return leads
      .filter((l) => (show === 'real' ? !l.is_bot : show === 'bots' ? l.is_bot : true))
      .filter((l) => !k || [l.name, l.company, l.email, l.phone].some((v) => String(v || '').toLowerCase().includes(k)));
  }, [leads, show, q]);

  const setStatus = async (l, status) => {
    setBusy(l.id);
    try { await devCall('/api/developers/sales-leads', 'PATCH', { id: l.id, status }); await reload(); } catch { /* shown on reload */ }
    setBusy('');
  };
  const remove = async (l) => {
    if (!(await confirm({ title: `Delete the lead from ${l.company}?`, message: `${l.name} (${l.email}) is removed from this list for good.`, confirmLabel: 'Delete', tone: 'danger' }))) return;
    setBusy(l.id);
    try { await devCall('/api/developers/sales-leads', 'DELETE', { id: l.id }); await reload(); } catch { /* shown on reload */ }
    setBusy('');
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Developer sales leads" sub={'From the website page /para-desarrolladores: developers who asked for pricing. Real leads are emailed to the team (DEVELOPER_CONTACT_EMAILS); the developer gets no email. Bot submissions are kept here only.'} />
      {data?.pending && <Banner tone="warning">Run the website migration 042_dev_sales_leads.sql on this country&apos;s database to keep these leads (until then they are only emailed).</Banner>}
      {dialog}
      {error && <Banner tone="danger">{error}</Banner>}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
        <Stat label="Real leads" value={real.length} />
        <Stat label="New" value={real.filter((l) => l.status === 'new').length} />
        <Stat label="Won" value={real.filter((l) => l.status === 'won').length} />
        <Stat label="Blocked as bots" value={bots} hint="not forwarded" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {[['real', `Real (${real.length})`], ['bots', `Bots (${bots})`], ['all', `All (${leads.length})`]].map(([k, label]) => (
          <button key={k} type="button" onClick={() => setShow(k)} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-full border" style={show === k ? { background: T.primary, color: '#fff', borderColor: T.primary } : { borderColor: T.borderLight, color: T.textSecondary }}>{label}</button>
        ))}
        <div className="relative ml-auto">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={muted} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, email, phone" className="pl-8 pr-3 py-2 rounded-full border text-[13px] w-[260px] outline-none" style={{ borderColor: T.borderLight }} />
        </div>
      </div>
      <TableBox head={['When', 'Who', 'Contact', 'Plan', 'Team email', 'Status', '']} minWidth={980} empty={loading ? 'Loading...' : rows.length ? null : 'No leads yet.'}>
        {rows.map((l) => (
          <tr key={l.id} style={{ borderTop: `1px solid ${T.borderLight}` }}>
            <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={muted}>{fmtDate(l.created_at)}{!l.is_bot && isNewSince(l.created_at, seenSince) ? <div className="mt-1"><Pill tone="info">New</Pill></div> : null}</td>
            <td className="px-4 py-3 text-[13px]">
              <div className="font-semibold" style={{ color: T.textPrimary }}>{l.company}</div>
              <div style={muted}>{l.name}{l.lang ? ` · ${String(l.lang).toUpperCase()}` : ''}</div>
              {l.is_bot && <div className="mt-1 text-[11.5px]" style={{ color: T.danger }}>Bot: {(l.bot_reasons || []).map((r) => BOT_WHY[r] || r).join(', ')}</div>}
            </td>
            <td className="px-4 py-3 text-[13px]">
              <a href={`mailto:${l.email}`} className="underline underline-offset-2 break-all">{l.email}</a>
              <div><a href={waLink(l.phone)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{l.phone}</a></div>
            </td>
            <td className="px-4 py-3 text-[13px]">{TIER[l.tier] || <span style={muted}>Not sure</span>}</td>
            <td className="px-4 py-3 text-[12px]">
              {l.is_bot ? <Pill tone="danger">Not sent</Pill> : (
                <Pill tone={l.emailed_team ? 'success' : 'warning'}>{l.emailed_team ? 'Team emailed' : 'Team not emailed'}</Pill>
              )}
            </td>
            <td className="px-4 py-3">
              <div className="flex items-center gap-2">
                <Pill tone={TONE[l.status] || 'neutral'}>{(STATUSES.find(([k]) => k === l.status) || [, l.status])[1]}</Pill>
                <select value={l.status} disabled={busy === l.id} onChange={(e) => setStatus(l, e.target.value)} className="text-[12px] border rounded-[8px] px-2 py-1 bg-white" style={{ borderColor: T.borderLight }} aria-label="Change status">
                  {STATUSES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </div>
            </td>
            <td className="px-4 py-3 text-right">
              <button type="button" className={actBtn} style={{ color: T.danger, borderColor: T.borderLight }} disabled={busy === l.id} onClick={() => remove(l)}>Delete</button>
            </td>
          </tr>
        ))}
      </TableBox>
    </div>
  );
}
