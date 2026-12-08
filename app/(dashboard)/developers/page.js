'use client';
// Developer packages → Approvals. The team approves each developer account and each project before
// it goes live on Casa-Libre (active country's DB). Every decision: status + review note → units
// re-listed / hidden → website refreshed → email + WhatsApp to the developer (lib/devpackData.js).
import { useMemo, useState } from 'react';
import { Search, Building2, ExternalLink } from 'lucide-react';
import { T, PageHeader, Pill, fmtDate, btnPrimary, btnSecondary, Banner } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';
import { COUNTRY_NAMES, DEV_STATUS, PROJECT_STATUS, SUB_STATUS, STAGE_LABEL, fmtMoney, fmtUsd, mediaUrl, pausedLabel, pausedTone, isDevDeletedProject, changeRows } from '@/lib/devpackAdmin';

const CHANGE_LABEL = { brand: 'Brand', legal_name: 'Legal name', tax_id: 'Tax ID', founded_year: 'Founded', website: 'Website', instagram: 'Instagram', facebook: 'Facebook', about: 'About' };
import {
  CountryTag, useToast, Toast, Drawer, TableBox, InfoList, Section, actBtn, useDevData, devCall, PendingSetup, ResultPanel,
  Pending039, deletePrompt, emailLine, errorText,
} from '@/components/developers/ui';

const DEV_FILTERS = [['waiting', 'Waiting'], ['all', 'All'], ['approved', 'Approved'], ['suspended', 'Suspended'], ['rejected', 'Rejected'], ['deleted', 'Deleted']];
const PRJ_FILTERS = [['pending_review', 'Pending review'], ['all', 'All'], ['draft', 'Draft'], ['approved', 'Live'], ['paused', 'Paused'], ['deleted', 'Deleted by developer'], ['rejected', 'Rejected'], ['suspended', 'Suspended']];
// Waiting = a sign-up to review, or an approved developer's edited company details (040).
const hasChanges = (d) => !!(d.pending_changes && Object.keys(d.pending_changes).length) && d.status !== 'deleted';
const devWaiting = (d) => d.status === 'pending' || d.status === 'needs_changes' || hasChanges(d);
// Deleted developers only show under "Deleted" (owner 2026-12-07: hidden from the normal lists).
const devMatch = (f, d) => (f === 'deleted' ? d.status === 'deleted' : d.status !== 'deleted' && (f === 'all' || (f === 'waiting' ? devWaiting(d) : d.status === f)));
// Projects of a deleted developer are paused: they only show under "Paused". Projects the developer
// deleted from My projects show under "Deleted by developer" (and All).
const prjMatch = (f, p) => (f === 'deleted' ? isDevDeletedProject(p) : f === 'paused' ? !!p.paused_at && !isDevDeletedProject(p) : p.developer?.status !== 'deleted' && (f === 'all' || p.status === f));

// Which buttons a row shows (same rules as lib/devpackAdmin.js DEV_ACTIONS / PROJECT_ACTIONS).
const DEV_BUTTONS = {
  pending: ['approve', 'changes', 'reject', 'suspend', 'delete'], needs_changes: ['approve', 'changes', 'reject', 'suspend', 'delete'],
  approved: ['suspend', 'delete'], rejected: ['approve', 'delete'], suspended: ['unsuspend', 'delete'],
};
const PRJ_BUTTONS = { pending_review: ['approve', 'changes', 'reject'], draft: ['approve', 'reject'], approved: ['suspend'], rejected: ['approve'], suspended: ['approve'] };
const LABEL = { approve: 'Approve', changes: 'Ask for changes', reject: 'Reject', suspend: 'Suspend', unsuspend: 'Reactivate', delete: 'Delete account', approve_changes: 'Approve changes', decline_changes: 'Decline changes' };
const DONE = { approve: 'approved', changes: 'asked for changes', reject: 'rejected', suspend: 'suspended', unsuspend: 'reactivated', delete: 'deleted', approve_changes: 'changes approved', decline_changes: 'changes declined' };
const DANGER = new Set(['reject', 'suspend', 'delete']);
// A suspended project's "approve" puts it back on the site: call it Reactivate.
const labelFor = (kind, row, a) => (kind === 'project' && a === 'approve' && row.status === 'suspended' ? 'Reactivate' : LABEL[a]);

const PROMPTS = {
  developer: {
    approve: (n) => ({ title: `Approve ${n}?`, message: 'Next they choose and pay a plan, then add their projects. Optional note for the email.', confirmLabel: 'Approve' }),
    changes: (n) => ({ title: `Ask ${n} for changes`, message: 'What should they fix or send? The developer sees this in the email and WhatsApp.', confirmLabel: 'Send request', required: true }),
    reject: (n) => ({ title: `Reject ${n}?`, message: 'The developer sees this reason in their email.', confirmLabel: 'Reject', tone: 'danger' }),
    suspend: (n) => ({ title: `Suspend ${n}?`, message: 'All their projects and units are hidden from the site until you reactivate the account.', confirmLabel: 'Suspend', tone: 'danger' }),
    unsuspend: (n) => ({ title: `Reactivate ${n}?`, message: 'Their approved projects and units go back on the site.', confirmLabel: 'Reactivate' }),
    approve_changes: (n) => ({ title: `Approve the changes of ${n}?`, message: 'The new company details replace the current ones on the site. The account and its projects stay as they are. Optional note for the email.', confirmLabel: 'Approve changes' }),
    decline_changes: (n) => ({ title: `Decline the changes of ${n}?`, message: 'The current details stay. The account and its projects stay live. Tell the developer why (shown in their panel and the email).', confirmLabel: 'Decline changes', required: true }),
  },
  project: {
    approve: (n, row) => (row?.status === 'suspended'
      ? { title: `Reactivate ${n}?`, message: 'The project and its units go back on the site and the app. Optional note for the email.', confirmLabel: 'Reactivate' }
      : { title: `Approve ${n}?`, message: 'The project and its units go live on the site and the app. Optional note for the email.', confirmLabel: 'Approve' }),
    changes: (n) => ({ title: `Ask for changes on ${n}`, message: 'The project goes back to draft. What should the developer fix before it goes live?', confirmLabel: 'Send request', required: true }),
    reject: (n) => ({ title: `Reject ${n}?`, message: 'The developer sees this reason.', confirmLabel: 'Reject', tone: 'danger' }),
    suspend: (n) => ({ title: `Suspend ${n}?`, message: 'The project and its units come off the site at once.', confirmLabel: 'Suspend', tone: 'danger' }),
  },
};

function Segmented({ value, onChange, options }) {
  return (
    <div className="flex items-center gap-1 p-1 bg-white rounded-full overflow-x-auto" style={{ border: `1px solid ${T.borderLight}` }}>
      {options.map(([k, label]) => (
        <button key={k} type="button" onClick={() => onChange(k)} className="px-3 py-1 rounded-full text-[12.5px] font-medium whitespace-nowrap"
          style={value === k ? { background: T.textPrimary, color: '#fff' } : { color: T.textBody }}>{label}</button>
      ))}
    </div>
  );
}

const StatusPill = ({ map, s }) => { const [tone, label] = map[s] || ['neutral', s || '—']; return <Pill tone={tone}>{label}</Pill>; };
const link = (href, text) => (href ? <a href={/^https?:\/\//.test(href) ? href : `https://${href}`} target="_blank" rel="noreferrer" className="underline decoration-ink/30 underline-offset-2 break-all">{text || href}</a> : '—');
const priceRange = (p) => (p.price_from == null && p.price_to == null ? '—' : `${fmtMoney(p.currency, p.price_from)} – ${fmtMoney(p.currency, p.price_to)}`);
const subLine = (sub) => (sub ? `${sub.planName} · ${(SUB_STATUS[sub.status] || [null, sub.status])[1]}${sub.payment_method === 'bank' ? ' · bank' : ' · card'}` : 'No plan yet');

function Gallery({ title, items }) {
  const urls = (items || []).map(mediaUrl).filter(Boolean);
  if (!urls.length) return null;
  return (
    <Section title={`${title} (${urls.length})`}>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {urls.map((u) => (
          <a key={u} href={u} target="_blank" rel="noreferrer" className="block aspect-[4/3] rounded-[10px] overflow-hidden" style={{ background: T.bgSurface, border: `1px solid ${T.borderLight}` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt="" className="w-full h-full object-cover" loading="lazy" />
          </a>
        ))}
      </div>
    </Section>
  );
}

export default function DeveloperApprovalsPage() {
  const { data, error, loading, reload } = useDevData('/api/developers?view=approvals');
  const [tab, setTab] = useState('developers');
  const [devFilter, setDevFilter] = useState('waiting');
  const [prjFilter, setPrjFilter] = useState('pending_review');
  const [q, setQ] = useState('');
  const [openDev, setOpenDev] = useState(null);
  const [openPrj, setOpenPrj] = useState(null);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [toast, show] = useToast();
  const { dialog, prompt } = useDialog();

  const country = data?.country;
  const devs = useMemo(() => data?.developers || [], [data]);
  const projects = useMemo(() => data?.projects || [], [data]);
  const needle = q.trim().toLowerCase();
  const matches = (...parts) => !needle || parts.flat().filter(Boolean).join(' ').toLowerCase().includes(needle);
  const devsInScope = devs.filter((d) => matches(d.brand, d.legal_name, d.tax_id, d.contact_email, d.userEmail, d.sales_whatsapp));
  const prjsInScope = projects.filter((p) => matches(p.name, p.developer?.brand, p.city, p.zone));
  const shownDevs = devsInScope.filter((d) => devMatch(devFilter, d));
  const shownPrjs = prjsInScope.filter((p) => prjMatch(prjFilter, p));
  const liveDevs = devs.filter((d) => d.status !== 'deleted');
  const waitingDevs = devs.filter(devWaiting).length;
  const waitingPrjs = projects.filter((p) => p.status === 'pending_review' && p.developer?.status !== 'deleted').length;
  const livePrjs = projects.filter((p) => p.developer?.status !== 'deleted');

  async function act(kind, row, action) {
    const name = kind === 'project' ? row.name : row.brand;
    const ask = action === 'delete' ? deletePrompt(row) : { ...PROMPTS[kind][action](name, row), maxLength: 600 };
    const note = await prompt({ placeholder: ask.required ? 'What to change' : 'Note (optional)', ...ask });
    if (note == null) return;
    setBusy(`${row.id}:${action}`);
    try {
      const r = await devCall('/api/developers/decision', 'POST', { kind, id: row.id, action, note });
      const done = kind === 'project' && action === 'approve' && row.status === 'suspended' ? 'reactivated' : DONE[action];
      setResult({ ...r, title: `${name}: ${done}` });
      show(`${name}: ${done}. ${emailLine(r.email)}`, r.email?.status === 'sent' ? 'ok' : 'error');
      if (action === 'delete') { setOpenDev(null); }
      reload();
    } catch (e) {
      show(`Could not save: ${errorText(e)}`, 'error');
      reload();
    } finally { setBusy(null); }
  }
  const buttonsFor = (kind, row) => [
    ...(kind === 'developer' && hasChanges(row) ? ['approve_changes', 'decline_changes'] : []),
    ...((kind === 'project' ? PRJ_BUTTONS : DEV_BUTTONS)[row.status] || []),
  ];
  const buttons = (kind, row, big = false) => buttonsFor(kind, row).map((a) => {
    const danger = DANGER.has(a);
    const positive = a === 'approve' || a === 'unsuspend' || a === 'approve_changes';
    const text = busy === `${row.id}:${a}` ? 'Saving…' : labelFor(kind, row, a);
    if (big) {
      return (
        <button key={a} type="button" disabled={!!busy} className={positive ? btnPrimary : btnSecondary} style={positive ? undefined : { borderColor: T.borderLight, color: danger ? T.danger : T.textBody }} onClick={() => act(kind, row, a)}>{text}</button>
      );
    }
    return (
      <button key={a} type="button" disabled={!!busy} className={actBtn} style={{ borderColor: positive ? T.success : T.borderLight, color: positive ? T.success : danger ? T.danger : T.textBody }} onClick={() => act(kind, row, a)}>{text}</button>
    );
  });

  const dev = openDev ? devs.find((d) => d.id === openDev) : null;
  const devProjects = dev ? projects.filter((p) => p.developer_id === dev.id) : [];
  const prj = openPrj ? projects.find((p) => p.id === openPrj) : null;
  const prjDev = prj ? devs.find((d) => d.id === prj.developer_id) : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Developer approvals"
        sub={<span className="inline-flex flex-wrap items-center gap-2">Approve developers and every new project before it goes live on Casa-Libre. {country ? <CountryTag cc={country} /> : null}{data?.mode ? <span className="text-[11.5px]" style={{ color: T.textMuted }}>mode: {data.mode}</span> : null}</span>} />
      {data?.pending === true ? <PendingSetup country={country} /> : null}
      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data && data.pending !== true && data.v2 === false ? <Pending039 country={country} /> : null}
      <ResultPanel result={result} onClose={() => setResult(null)} />

      <div className="flex items-center gap-6 border-b" style={{ borderColor: T.borderLight }}>
        {[['developers', 'Developers', waitingDevs, liveDevs.length], ['projects', 'Projects', waitingPrjs, livePrjs.length]].map(([k, label, n, total]) => {
          const on = tab === k;
          return (
            <button key={k} type="button" onClick={() => setTab(k)} className="pb-2.5 -mb-px text-[14px] font-semibold border-b-2 transition-colors inline-flex items-center gap-2"
              style={on ? { borderColor: T.textPrimary, color: T.textPrimary } : { borderColor: 'transparent', color: T.textSecondary }}>
              {label}
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full" style={n ? { background: T.warningSurface, color: T.warning } : { color: T.textMuted }} title="Waiting">{n}</span>
              <span className="text-[11px] font-mono" style={{ color: T.textMuted }}>/ {total}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col xl:flex-row gap-2">
        <label className="flex-1 flex items-center gap-2 px-3 py-2 bg-white rounded-full min-w-0" style={{ border: `1px solid ${T.borderLight}` }}>
          <Search className="w-4 h-4 shrink-0" style={{ color: T.textMuted }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'developers' ? 'Search brand, legal name, tax ID, email, WhatsApp…' : 'Search project, developer, city, zone…'} className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" />
        </label>
        {tab === 'developers'
          ? <Segmented value={devFilter} onChange={setDevFilter} options={DEV_FILTERS.map(([k, l]) => [k, `${l} ${devsInScope.filter((d) => devMatch(k, d)).length}`])} />
          : <Segmented value={prjFilter} onChange={setPrjFilter} options={PRJ_FILTERS.map(([k, l]) => [k, `${l} ${prjsInScope.filter((p) => prjMatch(k, p)).length}`])} />}
      </div>

      {tab === 'developers' ? (
        <TableBox head={['Developer', 'Tax ID', 'Contact', 'Sales WhatsApp', 'Plan', 'Signed up', 'Status', 'Actions']} minWidth={1120}
          empty={loading && !data ? 'Loading…' : shownDevs.length ? null : 'No developers match these filters.'}>
          {shownDevs.map((d) => (
            <tr key={d.id} className="border-b align-top hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 max-w-[230px]">
                <button type="button" onClick={() => setOpenDev(d.id)} className="text-left">
                  <span className="block text-[13px] font-semibold underline decoration-ink/20 underline-offset-2 truncate" style={{ color: T.textPrimary }}>{d.brand}</span>
                  <span className="block text-[11.5px] truncate" style={{ color: T.textMuted }}>{d.legal_name || '—'}</span>
                </button>
              </td>
              <td className="px-4 py-3 text-[12.5px] font-mono whitespace-nowrap" style={{ color: T.textBody }}>{d.tax_id || '—'}</td>
              <td className="px-4 py-3 text-[12.5px] max-w-[220px]" style={{ color: T.textBody }}>
                <span className="block truncate" title={d.contact_email || ''}>{d.contact_email || '—'}</span>
                {d.userEmail && d.userEmail !== d.contact_email ? <span className="block text-[11px] truncate" style={{ color: T.textMuted }} title="Account email">{d.userEmail}</span> : null}
              </td>
              <td className="px-4 py-3 text-[12px] whitespace-nowrap" style={{ color: T.textBody }}>{(d.sales_whatsapp || []).length ? d.sales_whatsapp.map((w) => <div key={w}>{w}</div>) : '—'}</td>
              <td className="px-4 py-3 text-[12px]" style={{ color: T.textBody }}>{subLine(d.subscription)}</td>
              <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{fmtDate(d.created_at)}</td>
              <td className="px-4 py-3">
                <StatusPill map={DEV_STATUS} s={d.status} />
                {hasChanges(d) ? <span className="block mt-1"><Pill tone="warning">Changes to approve</Pill></span> : null}
                {d.status === 'deleted' && d.deleted_at ? <span className="block text-[11px] mt-1 max-w-[180px]" style={{ color: T.textMuted }}>{fmtDate(d.deleted_at)}{d.deleted_by ? ` by ${d.deleted_by}` : ''}</span> : null}
                {d.review_note && d.status !== 'approved' ? <span className="block text-[11px] mt-1 max-w-[180px]" style={{ color: T.textSecondary }}>{d.review_note}</span> : null}
              </td>
              <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5 max-w-[300px]">{buttons('developer', d)}</div></td>
            </tr>
          ))}
        </TableBox>
      ) : (
        <TableBox head={['Project', 'Developer', 'City / zone', 'Stage', 'Units', 'Price range', 'Submitted', 'Status', 'Actions']} minWidth={1240}
          empty={loading && !data ? 'Loading…' : shownPrjs.length ? null : 'No projects match these filters.'}>
          {shownPrjs.map((p) => (
            <tr key={p.id} className="border-b align-top hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 max-w-[240px]">
                <button type="button" onClick={() => setOpenPrj(p.id)} className="text-left">
                  <span className="block text-[13px] font-semibold underline decoration-ink/20 underline-offset-2" style={{ color: T.textPrimary }}>{p.name}</span>
                </button>
              </td>
              <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>
                <button type="button" onClick={() => setOpenDev(p.developer_id)} className="text-left hover:underline">{p.developer?.brand || '—'}</button>
                <span className="block text-[11px]" style={{ color: p.developer?.status === 'approved' ? T.textMuted : T.warning }}>{(DEV_STATUS[p.developer?.status] || [null, p.developer?.status])[1]} · {subLine(p.developer?.subscription)}</span>
              </td>
              <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>{p.city}<span className="block text-[11.5px]" style={{ color: T.textMuted }}>{p.zone || '—'}</span></td>
              <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{STAGE_LABEL[p.stage] || p.stage}{p.delivery_date ? <span className="block text-[11px]" style={{ color: T.textMuted }}>delivery {p.delivery_date.slice(0, 7)}</span> : null}</td>
              <td className="px-4 py-3 text-[12.5px] tabular-nums" style={{ color: T.textBody }}>{p.units.total}<span className="block text-[11px]" style={{ color: T.textMuted }}>{p.units.active} listed</span></td>
              <td className="px-4 py-3 text-[12px] whitespace-nowrap tabular-nums" style={{ color: T.textBody }}>{priceRange(p)}</td>
              <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{fmtDate(p.submitted_at || p.created_at)}</td>
              <td className="px-4 py-3">
                <StatusPill map={PROJECT_STATUS} s={p.status} />
                {p.paused_at ? <span className="block mt-1" title={`Off the site since ${fmtDate(p.paused_at, true)}`}><Pill tone={pausedTone(p)}>{pausedLabel(p)}</Pill></span> : null}
                {p.review_note && p.status !== 'approved' ? <span className="block text-[11px] mt-1 max-w-[180px]" style={{ color: T.textSecondary }}>{p.review_note}</span> : null}
              </td>
              <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5 max-w-[260px]">{p.developer?.status === 'deleted' ? <span className="text-[11.5px]" style={{ color: T.textMuted }}>Account deleted</span> : buttons('project', p)}</div></td>
            </tr>
          ))}
        </TableBox>
      )}

      {/* developer detail */}
      <Drawer open={!!dev} onClose={() => setOpenDev(null)} title={dev?.brand} sub={dev ? `${dev.legal_name || '—'} · ${COUNTRY_NAMES[country] || country}` : null}
        footer={dev ? buttons('developer', dev, true) : null}>
        {dev ? (
          <>
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-[14px] flex items-center justify-center shrink-0 overflow-hidden" style={{ background: T.bgSurface, border: `1px dashed ${T.borderLight}` }} title="Logo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {dev.logo_url ? <img src={dev.logo_url} alt="" className="w-full h-full object-contain" /> : <Building2 className="w-7 h-7" style={{ color: T.textMuted }} />}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill map={DEV_STATUS} s={dev.status} />
                  {dev.founding ? <Pill tone="ink">Founding developer{dev.founding_until ? ` until ${fmtDate(dev.founding_until)}` : ''}</Pill> : null}
                </div>
                <div className="text-[12px] mt-1" style={{ color: T.textSecondary }}>Signed up {fmtDate(dev.created_at, true)}{dev.reviewed_at ? ` · last review ${fmtDate(dev.reviewed_at, true)} by ${dev.reviewed_by || '—'}` : ''}</div>
              </div>
            </div>
            {dev.status === 'deleted' ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.bgSurface, color: T.textBody }}>Account deleted {fmtDate(dev.deleted_at, true)}{dev.deleted_by ? ` by ${dev.deleted_by}` : ''}. Nothing of it is on the site; the person can sign up again as a new developer.</div> : null}
            {dev.review_note ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: dev.status === 'rejected' || dev.status === 'suspended' ? T.dangerSurface : T.infoSurface, color: dev.status === 'rejected' || dev.status === 'suspended' ? T.danger : T.info }}>Team note: {dev.review_note}</div> : null}
            {hasChanges(dev) ? (
              <Section title="Changes waiting for approval">
                <p className="text-[12.5px] mb-2" style={{ color: T.textSecondary }}>Sent {fmtDate(dev.changes_submitted_at, true)}. The account and its projects stay live with the current details until you approve.</p>
                <InfoList rows={changeRows(dev).map((r) => [CHANGE_LABEL[r.field] || r.field, <span key={r.field} className="break-words"><span style={{ color: T.textMuted }}>{r.from == null || r.from === '' ? '(empty)' : String(r.from)}</span>{' → '}<b>{r.to == null || r.to === '' ? '(empty)' : String(r.to)}</b></span>])} />
              </Section>
            ) : null}
            {!hasChanges(dev) && dev.changes_note ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.bgSurface, color: T.textBody }}>Last changes declined: {dev.changes_note}</div> : null}
            <Section title="Company">
              <InfoList rows={[
                ['Brand', dev.brand], ['Legal name', dev.legal_name], ['Tax ID', dev.tax_id ? <span key="t" className="font-mono">{dev.tax_id}</span> : '—'],
                ['Founded', dev.founded_year], ['Website', link(dev.website)], ['Logo', dev.logo_url ? link(dev.logo_url, 'Open the logo') : '—'],
                ['About', dev.about ? <span key="a" className="whitespace-pre-line">{dev.about}</span> : '—'],
              ]} />
            </Section>
            <Section title="Contact">
              <InfoList rows={[
                ['Contact email', dev.contact_email], ['Account email', dev.userEmail], ['Account name', dev.userName], ['Account phone', dev.userPhone],
                ['Sales WhatsApp', (dev.sales_whatsapp || []).join(', ') || '—'],
              ]} />
            </Section>
            <Section title="Plan">
              {dev.subscription ? (
                <InfoList rows={[
                  ['Plan', `${dev.subscription.planName} · ${fmtUsd(dev.subscription.planPriceUsd)}/month`],
                  ['Status', <StatusPill key="s" map={SUB_STATUS} s={dev.subscription.status} />],
                  ['Term', `${dev.subscription.term_months} month${dev.subscription.term_months > 1 ? 's' : ''}`], ['Payment', dev.subscription.payment_method],
                  ['Coupon', dev.subscription.coupon_code || '—'], ['First charge', fmtUsd(dev.subscription.quoteToday)],
                  dev.subscription.pending_plan_code ? ['Pending change', `${dev.subscription.pendingPlanName} from ${fmtDate(dev.subscription.pending_change_at || dev.subscription.current_period_end)} (downgrade at the end of the period)`] : null,
                ]} />
              ) : <p className="text-[13px]" style={{ color: T.textMuted }}>No plan chosen yet.</p>}
            </Section>
            <Section title={`Projects (${devProjects.length})`}>
              {devProjects.length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No projects yet.</p> : (
                <ul className="space-y-1.5">
                  {devProjects.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 text-[13px]">
                      <button type="button" onClick={() => { setOpenDev(null); setOpenPrj(p.id); }} className="truncate text-left hover:underline" style={{ color: T.textBody }}>{p.name} <span style={{ color: T.textMuted }}>· {p.city} · {p.units.total} units</span></button>
                      <span className="inline-flex items-center gap-1.5 shrink-0">{p.paused_at ? <Pill tone={pausedTone(p)}>{pausedLabel(p)}</Pill> : null}<StatusPill map={PROJECT_STATUS} s={p.status} /></span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </>
        ) : null}
      </Drawer>

      {/* project detail */}
      <Drawer open={!!prj} onClose={() => setOpenPrj(null)} width={720} title={prj?.name} sub={prj ? `${prj.city}${prj.zone ? ` · ${prj.zone}` : ''} · ${prj.developer?.brand || ''}` : null}
        footer={prj && prj.developer?.status !== 'deleted' ? buttons('project', prj, true) : null}>
        {prj ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill map={PROJECT_STATUS} s={prj.status} />
              {prj.paused_at ? <Pill tone={pausedTone(prj)}>{pausedLabel(prj)} {isDevDeletedProject(prj) ? 'on' : 'since'} {fmtDate(prj.paused_at)}</Pill> : null}
              {prj.status === 'approved' && prj.slug ? <span className="text-[12px] inline-flex items-center gap-1" style={{ color: T.textSecondary }}><ExternalLink className="w-3.5 h-3.5" />/proyectos/{prj.city_slug}/{prj.slug}</span> : null}
            </div>
            {prj.paused_at ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: isDevDeletedProject(prj) ? T.dangerSurface : T.warningSurface, color: isDevDeletedProject(prj) ? T.danger : T.warning }}>{isDevDeletedProject(prj) ? 'The developer deleted this project from My projects: it and its units are off the site and it does not count on their plan. Nothing was erased; the developer can recover it.' : prj.paused_reason === 'plan_limit' ? 'Paused because the plan allows fewer projects: it is off the site with its units and comes back when the developer upgrades or picks it to stay live.' : 'Paused: the project and its units are off the site.'}</div> : null}
            {prj.review_note ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.infoSurface, color: T.info }}>Team note: {prj.review_note}</div> : null}
            <Section title="Project">
              <InfoList rows={[
                ['Name', prj.name], ['City / zone', `${prj.city}${prj.zone ? ` · ${prj.zone}` : ''}`], ['Address', prj.address],
                ['Location', prj.latitude != null && prj.longitude != null ? link(`https://www.google.com/maps?q=${prj.latitude},${prj.longitude}`, `${Number(prj.latitude).toFixed(5)}, ${Number(prj.longitude).toFixed(5)}`) : '—'],
                ['Stage', STAGE_LABEL[prj.stage] || prj.stage], ['Delivery', prj.delivery_date ? prj.delivery_date.slice(0, 7) : '—'],
                ['Prices', priceRange(prj)], ['Units', `${prj.units.total} (${prj.units.available} available · ${prj.units.reserved} reserved · ${prj.units.sold} sold · ${prj.units.active} listed)`],
                ['Amenities', (prj.amenities || []).join(', ') || '—'], ['Brochure', prj.brochure_url ? link(prj.brochure_url, 'Open the brochure') : '—'], ['Video', prj.video_url ? link(prj.video_url) : '—'],
                ['Submitted', fmtDate(prj.submitted_at, true)], ['Published', fmtDate(prj.published_at, true)],
              ]} />
            </Section>
            {prj.description ? <Section title="Description"><p className="text-[13px] whitespace-pre-line" style={{ color: T.textBody }}>{prj.description}</p></Section> : null}
            <Gallery title="Photos" items={prj.photos} />
            <Gallery title="Renders" items={prj.renders} />
            <Section title="Developer">
              <InfoList rows={[
                ['Developer', prj.developer?.brand], ['Status', <StatusPill key="d" map={DEV_STATUS} s={prj.developer?.status} />],
                ['Plan', subLine(prj.developer?.subscription)], ['Sales WhatsApp', (prj.developer?.sales_whatsapp || []).join(', ') || '—'],
                ['Contact', prjDev?.contact_email || prjDev?.userEmail],
              ]} />
              {prj.developer && prj.developer.status !== 'approved' ? <p className="text-[11.5px] mt-1.5" style={{ color: T.warning }}>The developer is not approved yet: the units stay hidden even when the project is approved.</p> : null}
            </Section>
          </>
        ) : null}
      </Drawer>

      {dialog}
      <Toast toast={toast} />
    </div>
  );
}
