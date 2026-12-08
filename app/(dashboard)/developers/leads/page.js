'use client';
// Developers → New development leads (active country). Owner 2026-12-06.
// Leads: people who typed their name + phone on a new development page before going to WhatsApp
// (or asked to be called), with who / where / device / how they first came / whether WhatsApp opened.
// Clicks: every WhatsApp open and every developer website / Instagram / Facebook visit (tracked links
// with UTM tags). Data: /api/developers/leads (lib/devLeads.js, lib/devLeadsCore.js).
import { useMemo, useState } from 'react';
import { Search, Download } from 'lucide-react';
import { T, PageHeader, Pill, Banner, fmtDate, btnSecondary } from '@/components/automations/ui';
import { COUNTRY_NAMES } from '@/lib/devpackAdmin';
import { leadsCsv } from '@/lib/devLeadsCore';
import { CountryTag, Drawer, TableBox, InfoList, Section, Stat, useDevData } from '@/components/developers/ui';
import { useMarkSeen } from '@/components/unread';

const KIND_TONE = { whatsapp: 'success', website: 'info', instagram: 'warning', facebook: 'info', brochure: 'neutral', share: 'warning' };
const TABS = [['leads', 'Leads'], ['clicks', 'Clicks'], ['projects', 'By project']];
const muted = { color: T.textMuted };
const body = { color: T.textBody };

const waLink = (phone) => `https://wa.me/${String(phone || '').replace(/\D/g, '')}`;
const ExtLink = ({ href, children }) => (href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 break-all" onClick={(e) => e.stopPropagation()}>{children}</a> : <>{children ?? '—'}</>);

// Roland 2026-12-02: "when they click that WhatsApp message, then it opens up a little form because we can
// track those clicks and then we can see what the conversion is". Tapped WhatsApp → filled the form → WhatsApp.
function Funnel({ f }) {
  if (!f) return null;
  const steps = [
    ['Tapped WhatsApp', f.tapped, 'opened the name + phone form', null],
    ['Filled the form', f.filled, `left without filling it: ${f.left}`, f.filledPct],
    ['Opened WhatsApp', f.opened, 'after sending the form', f.openedPct],
  ];
  return (
    <div className="rounded-[14px] p-4 bg-white" style={{ border: `1px solid ${T.borderLight}` }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <div className="text-[11px] font-mono uppercase tracking-label" style={muted}>WhatsApp conversion on development pages</div>
        <div className="text-[11.5px]" style={muted}>&quot;Contact me&quot; button: {f.callbackTapped} taps, {f.callbackFilled} sent the form</div>
      </div>
      <div className="grid gap-2 grid-cols-1 sm:grid-cols-3">
        {steps.map(([label, n, hint, p], i) => (
          <div key={label} className="rounded-[12px] p-3" style={{ background: T.bgSurface }}>
            <div className="text-[12px] font-semibold" style={{ color: T.textSecondary }}>{i + 1}. {label}</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-[22px] font-bold tabular-nums" style={{ color: T.textPrimary }}>{n}</span>
              {p != null ? <span className="text-[12.5px] font-semibold tabular-nums" style={{ color: T.success }}>{p}% of taps</span> : null}
            </div>
            <div className="text-[11.5px]" style={muted}>{hint}</div>
          </div>
        ))}
      </div>
      {f.tapped === 0 ? <div className="text-[11.5px] mt-2" style={muted}>Taps are counted once buyer migration 038 is run in this country&apos;s database.</div> : null}
    </div>
  );
}

function matches(r, needle) {
  if (!needle) return true;
  return [r.name, r.phone, r.email, r.message, r.project?.name, r.developer, r.place, r.ip, r.device, r.user?.email, r.utmText, r.firstVisit, r.lead?.name, r.lead?.phone]
    .filter(Boolean).join(' ').toLowerCase().includes(needle);
}

export default function DevelopmentLeadsPage() {
  const { data, error, loading } = useDevData('/api/developers/leads');
  useMarkSeen('devLeads');   // clears this admin's sidebar badge (lib/unread.js)
  const [tab, setTab] = useState('leads');
  const [q, setQ] = useState('');
  const [project, setProject] = useState('');
  const [openLead, setOpenLead] = useState(null);
  const [openClick, setOpenClick] = useState(null);
  // our own tests from Pakistan: LISTED by default, marked "Team test", never counted (owner 2026-12-08:
  // "I contacted the project from the app … it did not land in the admin portal")
  const [showTeam, setShowTeam] = useState(true);

  const country = data?.country;
  const needle = q.trim().toLowerCase();
  const teamLeads = data?.teamLeads || [];
  const allLeads = useMemo(() => (showTeam ? [...(data?.leads || []), ...teamLeads].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) : data?.leads || []), [data, showTeam]); // eslint-disable-line react-hooks/exhaustive-deps
  const leads = useMemo(() => allLeads.filter((l) => (!project || l.project.id === project) && matches(l, needle)), [allLeads, project, needle]);
  const clicks = useMemo(() => (data?.clicks || []).filter((c) => (!project || c.project.id === project) && matches(c, needle)), [data, project, needle]);
  const projects = data?.byProject || [];
  const t = data?.totals || {};
  const lead = openLead ? allLeads.find((l) => l.id === openLead) : null;
  const click = openClick ? (data?.clicks || []).find((c) => c.id === openClick) : null;

  function downloadCsv() {
    const blob = new Blob([leadsCsv(leads)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `new-development-leads-${country || 'country'}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const whoCell = (r) => (
    <td className="px-4 py-3 text-[12px]" style={body}>
      {r.place || <span style={muted}>Unknown place</span>}
      <span className="block text-[11px]" style={muted}>{[r.device, r.browser].filter(Boolean).join(' · ') || '—'}</span>
    </td>
  );
  const cameCell = (r) => (
    <td className="px-4 py-3 text-[12px] max-w-[220px]" style={body}>
      <span className="block truncate">{r.utmText || <span style={muted}>No UTM</span>}</span>
      <span className="block text-[11px] truncate" style={muted}>{r.firstVisit ? `First visit: ${r.firstVisit}` : 'First visit unknown'}</span>
    </td>
  );
  const accountCell = (r) => (
    <td className="px-4 py-3 text-[12px] max-w-[190px]" style={body}>
      {r.user ? <span className="block truncate">{r.user.email || r.user.name}</span> : <span style={muted}>Not signed in</span>}
    </td>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="New development leads"
        sub={<span className="inline-flex flex-wrap items-center gap-2">People who left their contact details on a new development page, and every WhatsApp, website, Instagram, Facebook, brochure and shared-link click (last {data?.days || 180} days). {country ? <CountryTag cc={country} /> : null}</span>}
        action={tab === 'leads' && leads.length ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.textPrimary }} onClick={downloadCsv}><Download className="w-3.5 h-3.5" /> Download CSV</button> : null} />
      {data?.pending ? (
        <Banner tone="warning">
          <b>Lead tracking is not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run{' '}
          <span className="font-mono">migrations/037_dev_lead_tracking.sql</span> (buyer portal repo) in this country&apos;s database, then reload.
        </Banner>
      ) : null}
      {data?.trackingPending ? (
        <Banner tone="warning">Leads are saved, but clicks and visitor details are not: run <span className="font-mono">migrations/037_dev_lead_tracking.sql</span> (buyer portal repo) in this country&apos;s database.</Banner>
      ) : null}
      {error ? <Banner>Could not load: {error}</Banner> : null}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Leads" value={t.leads ?? '—'} hint={`${t.leads7 ?? 0} in the last 7 days · ${t.callbacks ?? 0} asked to be called${t.teamTests ? ` · ${t.teamTests} team test${t.teamTests === 1 ? '' : 's'} not counted` : ''}`} />
        <Stat label="Went on to WhatsApp" value={t.leads ? `${Math.round((100 * (t.waOpened || 0)) / t.leads)}%` : '—'} hint={`${t.waOpened ?? 0} of ${t.leads ?? 0} leads opened WhatsApp`} />
        <Stat label="WhatsApp opens" value={t.whatsapp ?? '—'} hint="all project WhatsApp buttons" />
        <Stat label="Developer site visits" value={(t.website ?? 0) + (t.social ?? 0)} hint={`${t.website ?? 0} website · ${t.social ?? 0} Instagram / Facebook · ${t.brochure ?? 0} brochure · ${t.share ?? 0} from shared links`} />
      </div>

      <Funnel f={data?.funnel} />

      <div className="flex items-center gap-5 border-b overflow-x-auto" style={{ borderColor: T.borderLight }}>
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className="pb-2.5 -mb-px text-[13.5px] font-semibold border-b-2 whitespace-nowrap transition-colors"
            style={tab === k ? { borderColor: T.textPrimary, color: T.textPrimary } : { borderColor: 'transparent', color: T.textSecondary }}>
            {label} <span className="text-[11.5px] font-normal" style={muted}>{k === 'leads' ? leads.length : k === 'clicks' ? clicks.length : projects.length}</span>
          </button>
        ))}
      </div>

      {tab !== 'projects' ? (
        <div className="flex flex-col sm:flex-row gap-2">
          <label className="flex items-center gap-2 px-3 py-2 bg-white rounded-full min-w-0 flex-1" style={{ border: `1px solid ${T.borderLight}` }}>
            <Search className="w-4 h-4 shrink-0" style={muted} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, project, place, email, UTM…" className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" />
          </label>
          <select value={project} onChange={(e) => setProject(e.target.value)} className="px-3 py-2 bg-white rounded-full text-[13px] outline-none" style={{ border: `1px solid ${T.borderLight}` }} aria-label="Project">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {tab === 'leads' && teamLeads.length ? (
            <button type="button" onClick={() => setShowTeam((v) => !v)} className={btnSecondary} style={{ borderColor: T.borderLight, color: T.textPrimary }}>
              {showTeam ? 'Hide team tests' : `Show team tests (${teamLeads.length})`}
            </button>
          ) : null}
        </div>
      ) : null}

      {tab === 'leads' ? (
        <TableBox head={['Date', 'Person', 'Project', 'Type', 'WhatsApp', 'Account', 'Place / device', 'Came from']} minWidth={1200}
          empty={loading && !data ? 'Loading…' : leads.length ? null : 'No leads yet.'}>
          {leads.map((l) => (
            <tr key={l.id} onClick={() => setOpenLead(l.id)} className="border-b cursor-pointer hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 text-[12px] whitespace-nowrap" style={body}>{fmtDate(l.created_at, true)}</td>
              <td className="px-4 py-3 max-w-[200px]">
                <span className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: T.textPrimary }}><span className="truncate">{l.name}</span>{l.team ? <Pill tone="neutral">Team test</Pill> : null}</span>
                <span className="block text-[12px] tabular-nums" style={body}>{l.phone}</span>
                {l.email ? <span className="block text-[11.5px] truncate" style={muted}>{l.email}</span> : null}
              </td>
              <td className="px-4 py-3 max-w-[200px] text-[12.5px]" style={body}>
                <span className="block truncate">{l.project.name}</span>
                <span className="block text-[11px] truncate" style={muted}>{[l.developer, l.unit].filter(Boolean).join(' · ') || '—'}</span>
              </td>
              <td className="px-4 py-3"><Pill tone={l.kind === 'callback' ? 'warning' : 'neutral'}>{l.kindLabel}</Pill></td>
              <td className="px-4 py-3 text-[12px] whitespace-nowrap">{l.whatsappOpenedAt ? <Pill tone="success">Opened</Pill> : <span style={muted}>{l.kind === 'callback' ? '—' : 'Not opened'}</span>}</td>
              {accountCell(l)}
              {whoCell(l)}
              {cameCell(l)}
            </tr>
          ))}
        </TableBox>
      ) : null}

      {tab === 'clicks' ? (
        <TableBox head={['Date', 'Clicked', 'Project', 'From', 'Lead', 'Account', 'Place / device', 'Came from']} minWidth={1200}
          empty={loading && !data ? 'Loading…' : clicks.length ? null : data?.trackingPending ? 'Clicks are logged once migration 037 is run.' : 'No clicks yet.'}>
          {clicks.map((c) => (
            <tr key={c.id} onClick={() => setOpenClick(c.id)} className="border-b cursor-pointer hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 text-[12px] whitespace-nowrap" style={body}>{fmtDate(c.created_at, true)}</td>
              <td className="px-4 py-3"><Pill tone={KIND_TONE[c.kind] || 'neutral'}>{c.kindLabel}</Pill></td>
              <td className="px-4 py-3 max-w-[200px] text-[12.5px]" style={body}>
                <span className="block truncate">{c.project.name}</span>
                <span className="block text-[11px] truncate" style={muted}>{c.developer || '—'}</span>
              </td>
              <td className="px-4 py-3 text-[12px]" style={body}>{c.sourceLabel || '—'}<span className="block text-[11px]" style={muted}>{c.platform === 'app' ? 'App' : 'Website'}</span></td>
              <td className="px-4 py-3 text-[12px] max-w-[170px]" style={body}>{c.lead ? <><span className="block truncate">{c.lead.name}</span><span className="block text-[11px]" style={muted}>{c.lead.phone}</span></> : <span style={muted}>{c.leftForm ? 'Left the form empty' : 'No form'}</span>}</td>
              {accountCell(c)}
              {whoCell(c)}
              {cameCell(c)}
            </tr>
          ))}
        </TableBox>
      ) : null}

      {tab === 'projects' ? (
        <TableBox head={['Project', 'Developer', 'Tapped WhatsApp', 'Filled the form', 'Tap to form', 'Leads', 'Went on to WhatsApp', 'Asked to be called', 'WhatsApp opens', 'Website', 'Instagram', 'Facebook', 'Brochure', 'Shared link visits']} minWidth={1450}
          empty={loading && !data ? 'Loading…' : projects.length ? null : 'No activity yet.'}>
          {projects.map((p) => (
            <tr key={p.id} className="border-b" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 max-w-[240px] text-[13px] font-semibold" style={{ color: T.textPrimary }}>
                <ExtLink href={p.url}>{p.name}</ExtLink>
                <span className="block text-[11px] font-normal" style={muted}>{p.city || ''}</span>
              </td>
              <td className="px-4 py-3 text-[12.5px]" style={body}>{p.developer || '—'}</td>
              {[p.whatsapp_tap, p.tapsFilled, p.tapToForm == null ? '—' : `${p.tapToForm}%`, p.leads, p.waOpened, p.leadsCallback, p.whatsapp, p.website, p.instagram, p.facebook, p.brochure, p.share].map((n, i) => (
                <td key={i} className="px-4 py-3 text-[13px] tabular-nums" style={body}>{n}</td>
              ))}
            </tr>
          ))}
        </TableBox>
      ) : null}

      <Drawer open={!!lead} onClose={() => setOpenLead(null)} width={640} title={lead?.name}
        sub={lead ? <span className="inline-flex flex-wrap items-center gap-2">{lead.project.name} · {fmtDate(lead.created_at, true)} <Pill tone={lead.kind === 'callback' ? 'warning' : 'neutral'}>{lead.kindLabel}</Pill></span> : null}>
        {lead ? (
          <div className="space-y-5">
            <Section title="Contact">
              <InfoList rows={[
                ['Name', lead.name],
                ['Phone', <ExtLink key="p" href={waLink(lead.phone)}>{lead.phone}</ExtLink>],
                ['Email', lead.email ? <ExtLink key="e" href={`mailto:${lead.email}`}>{lead.email}</ExtLink> : null],
                ...(lead.team ? [['Team test', 'Sent from Pakistan (our team): listed, but not counted in the numbers']] : []),
                ['Message', lead.message],
                ['Tapped the button', lead.tappedAt ? fmtDate(lead.tappedAt, true) : 'Not recorded (before tap tracking)'],
                ['WhatsApp', lead.whatsappOpenedAt ? `Opened ${fmtDate(lead.whatsappOpenedAt, true)}` : lead.kind === 'callback' ? 'Asked to be called instead' : 'Filled the form but did not open WhatsApp'],
                ['Account', lead.user ? `${lead.user.name ? `${lead.user.name} · ` : ''}${lead.user.email || ''}` : 'Not signed in'],
              ]} />
            </Section>
            <Section title="Project">
              <InfoList rows={[
                ['Project', <ExtLink key="pr" href={lead.project.url}>{lead.project.name}</ExtLink>],
                ['Developer', lead.developer],
                ['Unit', lead.unit],
                ['From', `${lead.sourceLabel || '—'} · ${lead.platform === 'app' ? 'App' : 'Website'}`],
              ]} />
            </Section>
            <Section title="Who and where">
              <InfoList rows={[
                ['Place', lead.place],
                ['IP address', lead.ip],
                ['Device', [lead.device, lead.browser].filter(Boolean).join(' · ') || null],
                ['Came from (UTM)', lead.utmText],
                ['First visit', lead.firstVisit],
                ['Page', lead.pageUrl ? <ExtLink key="pg" href={lead.pageUrl}>{lead.pageUrl}</ExtLink> : null],
                ['Referrer', lead.referrer],
                ['PostHog person', lead.phId],
              ]} />
            </Section>
            {lead.clicks.length ? (
              <Section title="Clicks after the form">
                <InfoList rows={lead.clicks.map((c) => [fmtDate(c.created_at, true), c.kindLabel])} />
              </Section>
            ) : null}
          </div>
        ) : null}
      </Drawer>

      <Drawer open={!!click} onClose={() => setOpenClick(null)} width={600} title={click ? `${click.kindLabel} click` : ''}
        sub={click ? `${click.project.name} · ${fmtDate(click.created_at, true)}` : null}>
        {click ? (
          <div className="space-y-5">
            <Section title="Click">
              <InfoList rows={[
                ['Clicked', click.kindLabel],
                ['Went to', click.isTap ? 'The name + phone form' : click.target],
                ['Project', <ExtLink key="pr" href={click.project.url}>{click.project.name}</ExtLink>],
                ['Developer', click.developer],
                ['Unit', click.unit],
                ['From', `${click.sourceLabel || '—'} · ${click.platform === 'app' ? 'App' : 'Website'}`],
                ['Lead form', click.lead ? `${click.lead.name} · ${click.lead.phone}` : click.leftForm ? 'Opened the form but did not send it' : 'No form before this click'],
                ['Account', click.user ? `${click.user.name ? `${click.user.name} · ` : ''}${click.user.email || ''}` : 'Not signed in'],
              ]} />
            </Section>
            <Section title="Who and where">
              <InfoList rows={[
                ['Place', click.place],
                ['IP address', click.ip],
                ['Device', [click.device, click.browser].filter(Boolean).join(' · ') || null],
                ['Came from (UTM)', click.utmText],
                ['First visit', click.firstVisit],
                ['Page', click.pageUrl ? <ExtLink key="pg" href={click.pageUrl}>{click.pageUrl}</ExtLink> : null],
                ['Referrer', click.referrer],
                ['PostHog person', click.phId],
              ]} />
            </Section>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
