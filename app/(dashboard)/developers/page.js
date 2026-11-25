'use client';
// Developer packages → Approvals. The team approves each developer account and each new project
// before it goes live. Phase 1 UI preview: sample data from lib/devPackagesMock.js, actions only
// change this page's state (nothing is saved).
import { useMemo, useState } from 'react';
import { Search, Building2 } from 'lucide-react';
import { T, PageHeader, Pill, fmtDate, inputCls, btnPrimary, btnSecondary } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';
import {
  DEVELOPERS, PROJECTS, COUNTRY_CODES, COUNTRY_NAMES, DEV_STATUS, PROJECT_STATUS, STAGE_LABEL,
  planByCode, fmtRange,
} from '@/lib/devPackagesMock';
import {
  SampleNote, DevNav, CountryTag, useToast, Toast, Drawer, TableBox, Field, InfoList, Section, actBtn,
} from '@/components/developers/ui';

const DEV_FILTERS = [['all', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['suspended', 'Suspended'], ['rejected', 'Rejected']];
const PRJ_FILTERS = [['all', 'All'], ['pending', 'Pending review'], ['live', 'Live'], ['changes', 'Needs changes'], ['rejected', 'Rejected'], ['removed', 'Removed']];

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

export default function DeveloperApprovalsPage() {
  const [tab, setTab] = useState('developers');
  const [devs, setDevs] = useState(DEVELOPERS);
  const [projects, setProjects] = useState(PROJECTS);
  const [country, setCountry] = useState('all');
  const [devStatus, setDevStatus] = useState('pending');
  const [prjStatus, setPrjStatus] = useState('pending');
  const [q, setQ] = useState('');
  const [openDev, setOpenDev] = useState(null);     // developer id in the detail drawer
  const [editPrj, setEditPrj] = useState(null);     // { id, name, description } in the content editor
  const [toast, show] = useToast();
  const { dialog, prompt, confirm } = useDialog();

  const devById = useMemo(() => new Map(devs.map((d) => [d.id, d])), [devs]);
  const inCountry = (cc) => country === 'all' || cc === country;
  const needle = q.trim().toLowerCase();
  const matches = (...parts) => !needle || parts.filter(Boolean).join(' ').toLowerCase().includes(needle);

  const devsInScope = devs.filter((d) => inCountry(d.country) && matches(d.brand, d.legalName, d.taxId, d.ownerEmail, d.whatsapp.join(' ')));
  const prjsInScope = projects.filter((p) => {
    const d = devById.get(p.developerId);
    return inCountry(d?.country) && matches(p.name, d?.brand, p.city, p.zone);
  });
  const shownDevs = devsInScope.filter((d) => devStatus === 'all' || d.status === devStatus);
  const shownPrjs = prjsInScope.filter((p) => prjStatus === 'all' || p.approval === prjStatus);
  const pendingDevs = devs.filter((d) => d.status === 'pending').length;
  const pendingPrjs = projects.filter((p) => p.approval === 'pending').length;

  // ── developer actions ──
  const setDev = (id, patch) => setDevs((list) => list.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  async function devAction(d, action) {
    if (action === 'approve') {
      setDev(d.id, { status: 'approved', rejectReason: null, changesNote: null });
      show(`${d.brand} approved — they can now publish projects.`);
    } else if (action === 'reject') {
      const reason = await prompt({ title: `Reject ${d.brand}?`, message: 'The developer sees this reason in their email.', placeholder: 'Reason', required: true, confirmLabel: 'Reject', tone: 'danger' });
      if (reason == null) return;
      setDev(d.id, { status: 'rejected', rejectReason: reason });
      show(`${d.brand} rejected.`);
    } else if (action === 'suspend') {
      const reason = await prompt({ title: `Suspend ${d.brand}?`, message: 'Their projects are hidden from the site until you reactivate the account.', placeholder: 'Reason', required: true, confirmLabel: 'Suspend', tone: 'danger' });
      if (reason == null) return;
      setDev(d.id, { status: 'suspended', suspendReason: reason });
      show(`${d.brand} suspended.`);
    } else if (action === 'changes') {
      const note = await prompt({ title: `Ask ${d.brand} for changes`, message: 'What should they fix or send? (e.g. a clearer tax ID document)', placeholder: 'What to change', required: true, confirmLabel: 'Send request' });
      if (note == null) return;
      setDev(d.id, { status: 'pending', changesNote: note });
      show(`Change request sent to ${d.ownerEmail}.`);
    }
  }

  // ── project actions ──
  const setPrj = (id, patch) => setProjects((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  async function prjAction(p, action) {
    if (action === 'approve') {
      setPrj(p.id, { approval: 'live', rejectReason: null, changesNote: null });
      show(`${p.name} is live.`);
    } else if (action === 'reject') {
      const reason = await prompt({ title: `Reject ${p.name}?`, message: 'The developer sees this reason.', placeholder: 'Reason', required: true, confirmLabel: 'Reject', tone: 'danger' });
      if (reason == null) return;
      setPrj(p.id, { approval: 'rejected', rejectReason: reason });
      show(`${p.name} rejected.`);
    } else if (action === 'changes') {
      const note = await prompt({ title: `Ask for changes on ${p.name}`, message: 'What should the developer fix before it goes live?', placeholder: 'What to change', required: true, confirmLabel: 'Send request' });
      if (note == null) return;
      setPrj(p.id, { approval: 'changes', changesNote: note });
      show(`Change request sent for ${p.name}.`);
    } else if (action === 'edit') {
      setEditPrj({ id: p.id, name: p.name, description: p.description || '' });
    }
  }
  function saveContent() {
    setPrj(editPrj.id, { name: editPrj.name.trim() || 'Untitled project', description: editPrj.description, flag: null, editedByTeam: true });
    show('Content updated — the flag is cleared.');
    setEditPrj(null);
  }
  async function removeListing() {
    const p = projects.find((x) => x.id === editPrj.id);
    if (!(await confirm({ title: `Remove ${p.name}?`, message: 'The project comes off the site at once. The developer is told why.', confirmLabel: 'Remove listing', tone: 'danger' }))) return;
    setPrj(p.id, { approval: 'removed' });
    show(`${p.name} removed from the site.`);
    setEditPrj(null);
  }

  const dev = openDev ? devById.get(openDev) : null;
  const devProjects = dev ? projects.filter((p) => p.developerId === dev.id) : [];

  return (
    <div className="space-y-5">
      <PageHeader title="Developer approvals" sub="Approve developers and every new project before it goes live on Casa-Libre." />
      <SampleNote />
      <DevNav />

      {/* Developers / Projects tabs */}
      <div className="flex items-center gap-6 border-b" style={{ borderColor: T.borderLight }}>
        {[['developers', 'Developers', pendingDevs], ['projects', 'Projects', pendingPrjs]].map(([k, label, n]) => {
          const on = tab === k;
          return (
            <button key={k} type="button" onClick={() => setTab(k)} className="pb-2.5 -mb-px text-[14px] font-semibold border-b-2 transition-colors inline-flex items-center gap-2"
              style={on ? { borderColor: T.textPrimary, color: T.textPrimary } : { borderColor: 'transparent', color: T.textSecondary }}>
              {label}
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full" style={n ? { background: T.warningSurface, color: T.warning } : { color: T.textMuted }} title="Waiting for review">{n}</span>
              <span className="text-[11px] font-mono" style={{ color: T.textMuted }}>/ {k === 'developers' ? devs.length : projects.length}</span>
            </button>
          );
        })}
      </div>

      {/* filters */}
      <div className="flex flex-col xl:flex-row gap-2">
        <label className="flex-1 flex items-center gap-2 px-3 py-2 bg-white rounded-full min-w-0" style={{ border: `1px solid ${T.borderLight}` }}>
          <Search className="w-4 h-4 shrink-0" style={{ color: T.textMuted }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'developers' ? 'Search brand, legal name, tax ID, email, WhatsApp…' : 'Search project, developer, city, zone…'} className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" />
        </label>
        <select value={country} onChange={(e) => setCountry(e.target.value)} className="px-3 py-2 rounded-full bg-white text-[13px] outline-none" style={{ border: `1px solid ${T.borderLight}` }} aria-label="Country">
          <option value="all">All countries</option>
          {COUNTRY_CODES.map((c) => <option key={c} value={c}>{COUNTRY_NAMES[c]}</option>)}
        </select>
        {tab === 'developers'
          ? <Segmented value={devStatus} onChange={setDevStatus} options={DEV_FILTERS.map(([k, l]) => [k, `${l} ${k === 'all' ? devsInScope.length : devsInScope.filter((d) => d.status === k).length}`])} />
          : <Segmented value={prjStatus} onChange={setPrjStatus} options={PRJ_FILTERS.map(([k, l]) => [k, `${l} ${k === 'all' ? prjsInScope.length : prjsInScope.filter((p) => p.approval === k).length}`])} />}
      </div>

      {tab === 'developers' ? (
        <TableBox head={['Developer', 'Country', 'Tax ID', 'Owner', 'WhatsApp', 'Submitted', 'Status', 'Actions']} minWidth={1080}
          empty={shownDevs.length ? null : 'No developers match these filters.'}>
          {shownDevs.map((d) => {
            const [tone, label] = DEV_STATUS[d.status];
            return (
              <tr key={d.id} className="border-b align-top hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
                <td className="px-4 py-3 max-w-[230px]">
                  <button type="button" onClick={() => setOpenDev(d.id)} className="text-left">
                    <span className="block text-[13px] font-semibold underline decoration-ink/20 underline-offset-2 truncate" style={{ color: T.textPrimary }}>{d.brand}</span>
                    <span className="block text-[11.5px] truncate" style={{ color: T.textMuted }}>{d.legalName}</span>
                  </button>
                </td>
                <td className="px-4 py-3"><CountryTag cc={d.country} /></td>
                <td className="px-4 py-3 text-[12.5px] font-mono whitespace-nowrap" style={{ color: T.textBody }}>{d.taxId}</td>
                <td className="px-4 py-3 text-[12.5px] max-w-[210px] truncate" style={{ color: T.textBody }} title={d.ownerEmail}>{d.ownerEmail}</td>
                <td className="px-4 py-3 text-[12px] whitespace-nowrap" style={{ color: T.textBody }}>{d.whatsapp.map((w) => <div key={w}>{w}</div>)}</td>
                <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{fmtDate(d.submittedAt)}</td>
                <td className="px-4 py-3">
                  <Pill tone={tone}>{label}</Pill>
                  {d.changesNote && d.status === 'pending' ? <span className="block text-[11px] mt-1" style={{ color: T.info }}>Changes asked</span> : null}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {d.status !== 'approved' ? <button type="button" className={actBtn} style={{ borderColor: T.success, color: T.success }} onClick={() => devAction(d, 'approve')}>{d.status === 'suspended' ? 'Reactivate' : 'Approve'}</button> : null}
                    {d.status === 'pending' ? <button type="button" className={actBtn} style={{ borderColor: T.borderLight, color: T.textBody }} onClick={() => devAction(d, 'changes')}>Ask for changes</button> : null}
                    {d.status !== 'rejected' && d.status !== 'approved' && d.status !== 'suspended' ? <button type="button" className={actBtn} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => devAction(d, 'reject')}>Reject</button> : null}
                    {d.status === 'approved' ? <button type="button" className={actBtn} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => devAction(d, 'suspend')}>Suspend</button> : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </TableBox>
      ) : (
        <TableBox head={['Project', 'Developer', 'City / zone', 'Stage', 'Units', 'Price range', 'Submitted', 'Status', 'Actions']} minWidth={1240}
          empty={shownPrjs.length ? null : 'No projects match these filters.'}>
          {shownPrjs.map((p) => {
            const d = devById.get(p.developerId);
            const [tone, label] = PROJECT_STATUS[p.approval] || ['neutral', p.approval];
            return (
              <tr key={p.id} className="border-b align-top hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
                <td className="px-4 py-3 max-w-[240px]">
                  <span className="block text-[13px] font-semibold" style={{ color: T.textPrimary }}>{p.name}</span>
                  {p.flag ? <span className="block text-[11.5px] mt-0.5 font-medium" style={{ color: T.danger }}>Flag: {p.flag}</span> : null}
                  {p.editedByTeam ? <span className="block text-[11px] mt-0.5" style={{ color: T.textMuted }}>Edited by the team</span> : null}
                </td>
                <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>
                  <button type="button" onClick={() => setOpenDev(d.id)} className="text-left hover:underline">{d?.brand}</button>
                  <span className="ml-1.5"><CountryTag cc={d?.country} /></span>
                </td>
                <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>{p.city}<span className="block text-[11.5px]" style={{ color: T.textMuted }}>{p.zone}</span></td>
                <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{STAGE_LABEL[p.stage]}</td>
                <td className="px-4 py-3 text-[12.5px] tabular-nums" style={{ color: T.textBody }}>{p.units}</td>
                <td className="px-4 py-3 text-[12px] whitespace-nowrap tabular-nums" style={{ color: T.textBody }}>{fmtRange(d?.country, p.priceRange)}</td>
                <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{fmtDate(p.submittedAt)}</td>
                <td className="px-4 py-3">
                  <Pill tone={tone}>{label}</Pill>
                  {p.approval === 'changes' && p.changesNote ? <span className="block text-[11px] mt-1 max-w-[180px]" style={{ color: T.textSecondary }}>{p.changesNote}</span> : null}
                  {p.approval === 'rejected' && p.rejectReason ? <span className="block text-[11px] mt-1 max-w-[180px]" style={{ color: T.textSecondary }}>{p.rejectReason}</span> : null}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5 max-w-[260px]">
                    {p.approval !== 'live' ? <button type="button" className={actBtn} style={{ borderColor: T.success, color: T.success }} onClick={() => prjAction(p, 'approve')}>Approve</button> : null}
                    {p.approval === 'pending' ? <button type="button" className={actBtn} style={{ borderColor: T.borderLight, color: T.textBody }} onClick={() => prjAction(p, 'changes')}>Needs changes</button> : null}
                    {p.approval === 'pending' || p.approval === 'changes' ? <button type="button" className={actBtn} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => prjAction(p, 'reject')}>Reject</button> : null}
                    {p.approval !== 'removed' ? <button type="button" className={actBtn} style={{ borderColor: p.flag ? T.danger : T.borderLight, color: p.flag ? T.danger : T.textBody }} onClick={() => prjAction(p, 'edit')}>Edit or remove misleading content</button> : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </TableBox>
      )}

      {/* developer detail */}
      <Drawer open={!!dev} onClose={() => setOpenDev(null)} title={dev?.brand} sub={dev ? `${dev.legalName} · ${COUNTRY_NAMES[dev.country]}` : null}
        footer={dev ? (
          <>
            {dev.status !== 'approved' ? <button type="button" className={btnPrimary} onClick={() => devAction(dev, 'approve')}>{dev.status === 'suspended' ? 'Reactivate' : 'Approve'}</button> : null}
            {dev.status === 'pending' ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => devAction(dev, 'changes')}>Ask for changes</button> : null}
            {dev.status === 'pending' ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => devAction(dev, 'reject')}>Reject</button> : null}
            {dev.status === 'approved' ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => devAction(dev, 'suspend')}>Suspend</button> : null}
          </>
        ) : null}>
        {dev ? (
          <>
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-[14px] flex items-center justify-center shrink-0" style={{ background: T.bgSurface, border: `1px dashed ${T.borderLight}` }} title="Logo (placeholder)">
                <Building2 className="w-7 h-7" style={{ color: T.textMuted }} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={DEV_STATUS[dev.status][0]}>{DEV_STATUS[dev.status][1]}</Pill>
                  {dev.founding ? <Pill tone="ink">Founding developer</Pill> : null}
                </div>
                <div className="text-[12px] mt-1" style={{ color: T.textSecondary }}>Submitted {fmtDate(dev.submittedAt, true)} · logo uploaded by the developer shows here</div>
              </div>
            </div>
            {dev.rejectReason && dev.status === 'rejected' ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.dangerSurface, color: T.danger }}>Rejected: {dev.rejectReason}</div> : null}
            {dev.suspendReason && dev.status === 'suspended' ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.dangerSurface, color: T.danger }}>Suspended: {dev.suspendReason}</div> : null}
            {dev.changesNote && dev.status === 'pending' ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.infoSurface, color: T.info }}>Changes asked: {dev.changesNote}</div> : null}
            <Section title="Company">
              <InfoList rows={[
                ['Brand', dev.brand], ['Legal name', dev.legalName], ['Tax ID', <span key="t" className="font-mono">{dev.taxId}</span>],
                ['Country', COUNTRY_NAMES[dev.country]], ['Address', dev.address], ['Website', dev.website || '—'],
              ]} />
            </Section>
            <Section title="Owner account">
              <InfoList rows={[['Name', dev.ownerName], ['Email', dev.ownerEmail], ['WhatsApp', dev.whatsapp.join(', ')]]} />
            </Section>
            <Section title="Plan requested">
              <InfoList rows={[['Plan', planByCode(dev.plan)?.name], ['Coupon', dev.subscription?.coupon || '—']]} />
            </Section>
            <Section title={`Projects (${devProjects.length})`}>
              {devProjects.length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No projects submitted yet.</p> : (
                <ul className="space-y-1.5">
                  {devProjects.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="truncate" style={{ color: T.textBody }}>{p.name} <span style={{ color: T.textMuted }}>· {p.city}</span></span>
                      <Pill tone={PROJECT_STATUS[p.approval][0]}>{PROJECT_STATUS[p.approval][1]}</Pill>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </>
        ) : null}
      </Drawer>

      {/* misleading-content editor */}
      <Drawer open={!!editPrj} onClose={() => setEditPrj(null)} title="Edit or remove misleading content" sub={editPrj ? projects.find((p) => p.id === editPrj.id)?.name : null}
        footer={editPrj ? (
          <>
            <button type="button" className={btnSecondary} style={{ borderColor: T.danger, color: T.danger }} onClick={removeListing}>Remove listing</button>
            <button type="button" className={btnPrimary} onClick={saveContent}>Save changes</button>
          </>
        ) : null}>
        {editPrj ? (
          <>
            {projects.find((p) => p.id === editPrj.id)?.flag ? (
              <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.dangerSurface, color: T.danger }}>Flag: {projects.find((p) => p.id === editPrj.id).flag}</div>
            ) : null}
            <Field label="Title">
              <input className={inputCls} value={editPrj.name} onChange={(e) => setEditPrj({ ...editPrj, name: e.target.value })} />
            </Field>
            <Field label="Description" help="Remove promises we can't check (guaranteed returns, fake delivery dates, photos of another project). The developer is told what changed.">
              <textarea className={inputCls} rows={8} value={editPrj.description} onChange={(e) => setEditPrj({ ...editPrj, description: e.target.value })} />
            </Field>
          </>
        ) : null}
      </Drawer>

      {dialog}
      <Toast toast={toast} />
    </div>
  );
}
