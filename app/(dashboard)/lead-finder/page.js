'use client';
// Lead Finder - US private / hard-money / DSCR lenders found and researched by the lender lead engine,
// for the sales team. List + filters + full research per lead (every fact with its source link),
// sales status / note per lead, CSV export (Aerophone-ready first columns). Data: CONTROL DB lender_leads.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { T, CARD, PageHeader, Pill, Banner, inputCls, btnPrimary, btnSecondary, fmtDate } from '@/components/automations/ui';
import { GRADE_FILTERS, SALES_STATUSES, statusInfo, filterLeads, sortLeads, leadKpis } from '@/lib/leadFinder/view';

const GRADE_TONE = { A: 'success', B: 'warning', C: 'neutral' };
const EMAIL_TONE = { verified: 'success', catch_all: 'warning', risky: 'warning', guess: 'neutral', unknown: 'neutral', invalid: 'danger' };
const nice = (s) => String(s ?? '').replace(/_/g, ' ');

function A({ href, children }) {
  if (!href) return null;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="underline break-all" style={{ color: T.info }}>{children || href}</a>;
}
function KV({ rows }) {
  const list = rows.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false);
  if (!list.length) return <p className="text-[12px]" style={{ color: T.textMuted }}>Nothing found.</p>;
  return (
    <div className="grid gap-x-3 gap-y-1.5 text-[13px]" style={{ gridTemplateColumns: '150px 1fr' }}>
      {list.map(([k, v]) => [<div key={`${k}-k`} style={{ color: T.textSecondary }}>{k}</div>, <div key={`${k}-v`} style={{ color: T.textBody }}>{v}</div>])}
    </div>
  );
}
function Section({ title, children }) {
  return (
    <div className="mt-5">
      <h3 className="text-[11px] font-bold uppercase tracking-wide pb-1 mb-2" style={{ color: T.textPrimary, borderBottom: `1px solid ${T.borderLight}` }}>{title}</h3>
      {children}
    </div>
  );
}
function Sources({ list }) {
  if (!list?.length) return null;
  return (
    <div className="space-y-0.5">
      {list.map((s, i) => (
        <div key={i} className="text-[12px]">{nice(s.source)}{s.detail ? ` - ${s.detail}` : ''} {s.url ? <A href={s.url}>[link]</A> : null}</div>
      ))}
    </div>
  );
}

function Detail({ id, onSaved }) {
  const [lead, setLead] = useState(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [raw, setRaw] = useState(false);
  useEffect(() => {
    let off = false;
    setLead(null); setErr(''); setRaw(false);
    fetch(`/api/lead-finder/${encodeURIComponent(id)}`).then((r) => r.json()).then((j) => {
      if (off) return;
      if (j.lead) { setLead(j.lead); setNote(j.lead.sales_note || ''); } else setErr(j.error || 'Could not load this lead.');
    }).catch(() => !off && setErr('Could not load this lead.'));
    return () => { off = true; };
  }, [id]);

  const save = async (patch) => {
    setSaving(true); setErr('');
    try {
      const r = await fetch(`/api/lead-finder/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Save failed');
      setLead((l) => ({ ...l, ...j.saved }));
      onSaved(id, j.saved);
    } catch (e) { setErr(e.message); } finally { setSaving(false); }
  };

  if (err && !lead) return <Banner>{err}</Banner>;
  if (!lead) return <p className="text-[13px]" style={{ color: T.textMuted }}>Loading...</p>;
  const l = lead.data || {};
  const s = l.signals || {}; const c = l.contacts || {}; const o = l.decisionMaker;
  const ads = s.googleAds || {}; const g = s.gbp; const t = s.traffic || {}; const site = s.site || {}; const tags = s.tags || {};
  const oe = c.owner?.email; const op = c.owner?.phone;
  const act = l.activity;

  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-bold" style={{ color: T.textPrimary }}>{lead.company}</h2>
          <div className="text-[12px] mt-0.5" style={{ color: T.textSecondary }}>
            <A href={lead.website}>{lead.domain || lead.website}</A>{lead.city || lead.state ? ` - ${[lead.city, lead.state].filter(Boolean).join(', ')}` : ''}
          </div>
        </div>
        <div className="text-right">
          {lead.blocked ? <Pill tone="danger">Blocked: {nice(lead.blocked)}</Pill> : <Pill tone={GRADE_TONE[lead.grade]}>Grade {lead.grade}</Pill>}
          <div className="text-[12px] mt-1" style={{ color: T.textSecondary }}>{lead.points} points{lead.rank ? ` - rank ${lead.rank}` : ''}</div>
        </div>
      </div>

      <div className="mt-4 p-3 rounded-[12px]" style={{ background: T.bgSurface, border: `1px solid ${T.borderLight}` }}>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="lf-status" className="text-[12px] font-semibold" style={{ color: T.textPrimary }}>Sales status</label>
          <select id="lf-status" className="px-2.5 py-1.5 rounded-lg border text-[13px]" style={{ borderColor: T.borderLight }} disabled={saving}
            value={lead.sales_status || 'new'} onChange={(e) => save({ status: e.target.value })}>
            {SALES_STATUSES.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
          </select>
          {lead.sales_updated_at ? <span className="text-[11px]" style={{ color: T.textMuted }}>updated {fmtDate(lead.sales_updated_at, true)}{lead.sales_updated_by ? ` by ${lead.sales_updated_by}` : ''}</span> : null}
        </div>
        <textarea className={`${inputCls} mt-2`} rows={2} placeholder="Call notes (who you spoke to, what they said, next step)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="mt-2 flex items-center gap-2">
          <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} disabled={saving || note === (lead.sales_note || '')} onClick={() => save({ note })}>{saving ? 'Saving...' : 'Save note'}</button>
          {err ? <span className="text-[12px]" style={{ color: T.danger }}>{err}</span> : null}
        </div>
      </div>

      {lead.why_fit ? (
        <Section title="Why they fit">
          <div className="text-[13px] px-3 py-2 rounded-r-[10px]" style={{ background: T.successSurface, borderLeft: `3px solid ${T.success}`, color: T.textBody }}>{lead.why_fit}</div>
        </Section>
      ) : null}

      <Section title="Owner / decision maker">
        {o ? (
          <KV rows={[
            ['Name', <span key="n"><b>{o.name}</b> <Pill tone={o.confirmed ? 'success' : 'warning'}>{o.confirmed ? 'confirmed (2+ sources)' : 'one source'}</Pill></span>],
            ['Title', o.title],
            ['Sources', <Sources key="s" list={o.sources} />],
            ['LinkedIn', l.linkedin?.owner ? <span key="li"><A href={l.linkedin.owner.url} /> <Pill tone={l.linkedin.owner.confidence === 'confirmed' ? 'success' : 'warning'}>{l.linkedin.owner.confidence}</Pill></span> : null],
          ]} />
        ) : <p className="text-[12px]" style={{ color: T.textMuted }}>Not found - left blank rather than guessed.</p>}
        {(l.people || []).length > 1 ? (
          <details className="mt-2 text-[12px]">
            <summary className="cursor-pointer" style={{ color: T.textSecondary }}>All {l.people.length} people seen</summary>
            <ul className="mt-1 ml-4 list-disc space-y-1">
              {l.people.map((p, i) => <li key={i}>{p.name}{p.title ? ` - ${p.title}` : ''}<div style={{ color: T.textMuted }}><Sources list={p.sources} /></div></li>)}
            </ul>
          </details>
        ) : null}
      </Section>

      <Section title="Contacts">
        <KV rows={[
          ['Owner email', oe ? <span key="oe">{oe.value} <Pill tone={EMAIL_TONE[oe.status] || 'neutral'}>{nice(oe.status)}</Pill> <span style={{ color: T.textMuted }}>{nice(oe.source)}</span></span> : null],
          ['Owner phone', op ? <span key="op">{op.value} <span style={{ color: T.textMuted }}>{nice(op.source)}</span> {op.url ? <A href={op.url}>[link]</A> : null}</span> : null],
          ['Business phones', (c.business?.phones || []).length ? <div key="bp">{c.business.phones.map((p, i) => <div key={i}>{p.value} <A href={p.url}>[link]</A></div>)}</div> : null],
          ['Business emails', (c.business?.emails || []).length ? <div key="be">{c.business.emails.map((e, i) => <div key={i}>{e.value} <Pill tone={EMAIL_TONE[e.status] || 'neutral'}>{nice(e.status || 'seen')}</Pill> <A href={e.url}>[link]</A></div>)}</div> : null],
          ['WhatsApp', (c.business?.whatsapp || []).map((w) => (typeof w === 'string' ? w : w.value || w.e164)).join(', ')],
          ['Company LinkedIn', l.linkedin?.company ? <A key="cl" href={l.linkedin.company.url} /> : null],
          ['Socials', Object.entries(l.socials || {}).filter(([, v]) => v).length ? <div key="so">{Object.entries(l.socials).filter(([, v]) => v).map(([k, v]) => <div key={k}>{k}: <A href={v} /></div>)}</div> : null],
        ]} />
      </Section>

      <Section title="Marketing signals">
        <KV rows={[
          ['Google Ads', <span key="ga">{ads.running == null ? 'unknown' : ads.running ? <b>running</b> : ads.recentlyRan ? 'stopped' : 'not running'}{ads.adCount != null ? ` (${ads.adCount} ads${ads.lastShown ? `, last ${ads.lastShown}` : ''})` : ''} <A href={ads.url}>[Transparency Center]</A></span>],
          ['Google profile', g ? <span key="gp">{g.rating ?? '-'} stars, {g.reviews ?? 0} reviews {g.category ? `(${g.category})` : ''} <A href={g.url}>[Maps]</A><div style={{ color: T.textMuted }}>{g.address}</div></span> : (s.gbpChecked ? 'No matching profile found' : null)],
          ['Traffic tier', t.tier ? <span key="tt"><b>{t.tier}</b><div className="text-[12px]" style={{ color: T.textMuted }}>{t.evidence}</div></span> : null],
          ['Tranco rank', t.trancoRank ? `${t.trancoRank} of the top 1M sites` : (t.tier ? 'not in the top 1M sites' : null)],
          ['Archived days (12 mo)', t.waybackDays12m != null ? `${t.waybackDays12m} days` : null],
          ['Sitemap / blog', t.sitemapUrls != null ? `${t.sitemapUrls} pages, ${t.blogPosts ?? 0} blog posts${t.latestBlogPost ? `, newest ${t.latestBlogPost}` : ''}` : null],
          ['Website', [site.platform, site.https === false && 'no SSL', site.mobileViewport === false && 'not mobile-ready', site.hasForm === false && 'no form', site.hasPhone === false && 'no phone', site.copyrightYear && `copyright ${site.copyrightYear}`].filter(Boolean).join(', ')],
          ['Tags', tags.evidence],
        ]} />
      </Section>

      <Section title="Lending activity and type">
        <KV rows={[
          ['Type', l.type ? <span key="ty">{nice(l.type)} <span style={{ color: T.textMuted }}>confidence {l.typeEvidence?.confidence ?? '-'} ({l.typeEvidence?.method || 'rules'})</span> {l.typeEvidence?.url ? <A href={l.typeEvidence.url}>[evidence]</A> : null}</span> : null],
          ['Products', (l.products || []).map(nice).join(', ')],
          ['Recorded loans', act ? <span key="rl">{act.loans} in {act.period} ({act.scope || act.source}) <A href={act.url}>[source]</A></span> : null],
          ['Last recorded loan', act?.lastLoan ? `${act.lastLoan}${act.daysSinceLastLoan != null ? ` (${act.daysSinceLastLoan} days ago)` : ''}${act.last90 != null ? `, ${act.last90} loans in the last 90 days` : ''}` : null],
          ['Headquarters', l.hq?.address || [l.hq?.city, l.hq?.state].filter(Boolean).join(', ')],
          ['Lends in', (l.lendsIn || []).join(', ')],
        ]} />
      </Section>

      <Section title="Score reasons">
        <ul className="text-[12px] space-y-0.5 ml-4 list-disc">
          {(l.score?.reasons || []).map((r, i) => <li key={i} style={{ color: /^\+/.test(r) ? T.success : /^-|^C:/.test(r) ? T.danger : T.textBody }}>{r}</li>)}
        </ul>
      </Section>

      <Section title="Found in">
        <ul className="text-[12px] space-y-0.5 ml-4 list-disc">
          {(l.discoveredFrom || []).map((d, i) => <li key={i}>{nice(d.source)}{d.detail ? ` - ${d.detail}` : ''} <A href={d.url}>[link]</A></li>)}
        </ul>
      </Section>

      {(l.notes || []).length ? (
        <Section title="Engine notes">
          <ul className="text-[12px] space-y-0.5 ml-4 list-disc" style={{ color: T.textSecondary }}>{l.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </Section>
      ) : null}

      <Section title="Raw record">
        <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => setRaw((v) => !v)}>{raw ? 'Hide' : 'Show'} all fields</button>
        {raw ? <pre className="mt-2 text-[11px] p-2 rounded-lg overflow-auto max-h-[360px] whitespace-pre-wrap break-all" style={{ background: T.bgSurface, border: `1px solid ${T.borderLight}` }}>{JSON.stringify(l, null, 2)}</pre> : null}
      </Section>
      <p className="text-[11px] mt-4" style={{ color: T.textMuted }}>Run {lead.run_name || '-'} - first seen {fmtDate(lead.first_seen)} - updated {fmtDate(lead.updated_at, true)}</p>
    </div>
  );
}

export default function LeadFinderPage() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ grade: 'AB', q: '', ads: '', owner: '', status: 'any', state: 'any', run: 'any' });
  const [sort, setSort] = useState({ key: 'rank', dir: 1 });
  const [sel, setSel] = useState(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(() => {
    fetch('/api/lead-finder').then((r) => r.json()).then((j) => { if (j.error) setErr(j.error); else setData(j); }).catch(() => setErr('Could not load the leads.'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const leads = data?.leads || [];
  const kpi = useMemo(() => leadKpis(leads), [leads]);
  const shown = useMemo(() => sortLeads(filterLeads(leads, f), sort.key, sort.dir), [leads, f, sort]);
  const states = useMemo(() => [...new Set(leads.flatMap((l) => [l.state, ...(l.lends_in || [])]).filter(Boolean))].sort(), [leads]);
  useEffect(() => { if (!sel && shown.length) setSel(shown[0].id); }, [shown, sel]);

  const onSaved = (id, patch) => setData((d) => ({ ...d, leads: d.leads.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target ? e.target.value : e }));
  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : 1 }));

  const exportCsv = async () => {
    setExporting(true);
    try {
      const r = await fetch('/api/lead-finder/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: shown.map((l) => l.id) }) });
      if (!r.ok) throw new Error(await r.text());
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `lender-leads-${f.grade.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { setErr(`Export failed: ${String(e.message || e).slice(0, 160)}`); } finally { setExporting(false); }
  };

  const th = (key, label) => (
    <th className="text-left px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap select-none" style={{ color: T.textSecondary, cursor: key ? 'pointer' : 'default' }} onClick={key ? () => sortBy(key) : undefined}>
      {label}{sort.key === key ? (sort.dir === 1 ? ' ^' : ' v') : ''}
    </th>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Lead Finder"
        sub="US private, hard-money and DSCR lenders that are active but under-marketed, with the owner and how to reach them. Every fact links to its source."
        action={<button type="button" className={btnPrimary} onClick={exportCsv} disabled={exporting || !shown.length}>{exporting ? 'Exporting...' : `Export CSV (${shown.length})`}</button>}
      />
      {err ? <Banner>{err}</Banner> : null}
      {data?.pending ? (
        <Banner tone="warning"><b>Not set up yet.</b> Run <span className="font-mono">migrations/control/005_lead_finder.sql</span> in the AiroBase SQL editor of the CONTROL DB, then sync a run from the lead engine.</Banner>
      ) : null}
      {data && !data.pending && !leads.length ? <Banner tone="info">No leads yet. Sync a run from the lead engine (scripts/lender/push-admin.js).</Banner> : null}

      {leads.length ? (
        <>
          <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            {[[kpi.total, 'lenders researched'], [kpi.A, 'grade A'], [kpi.B, 'grade B'], [kpi.C, 'grade C'],
              [`${kpi.abWithOwner}/${kpi.ab}`, 'A+B with owner'], [kpi.abOwnerConfirmed, 'A+B owner confirmed'],
              [`${kpi.abWithPhone}/${kpi.ab}`, 'A+B with phone'], [kpi.ownerEmailsVerified, 'owner emails verified'], [kpi.worked, 'worked by sales']].map(([v, label]) => (
              <div key={label} className="px-3.5 py-2.5" style={CARD}>
                <div className="text-[20px] font-bold" style={{ color: T.textPrimary }}>{v}</div>
                <div className="text-[11px]" style={{ color: T.textSecondary }}>{label}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input className="px-3 py-2 rounded-lg border text-[13px] w-[260px]" style={{ borderColor: T.borderLight }} placeholder="Search company, owner, website, state..." value={f.q} onChange={set('q')} />
            <div className="flex gap-1">
              {GRADE_FILTERS.map((g) => (
                <button key={g.value} type="button" onClick={() => setF((x) => ({ ...x, grade: g.value }))}
                  className="text-[12px] px-3 py-1.5 rounded-full border" style={f.grade === g.value ? { background: T.primary, color: '#fff', borderColor: T.primary } : { borderColor: T.borderLight, color: T.textBody }}>{g.label}</button>
              ))}
            </div>
            {[['ads', [['', 'Google Ads: any'], ['no', 'Not running'], ['yes', 'Running']]],
              ['owner', [['', 'Owner: any'], ['confirmed', 'Owner confirmed'], ['found', 'Owner found']]],
              ['status', [['any', 'Sales status: any'], ...SALES_STATUSES.map((s) => [s.value, s.label])]],
              ['state', [['any', 'State: any'], ...states.map((s) => [s, s])]],
              ['run', [['any', 'Run: any'], ...(data.runs || []).map((r) => [r.name, r.name])]],
            ].map(([k, opts]) => (
              <select key={k} aria-label={k} className="px-2.5 py-2 rounded-lg border text-[13px]" style={{ borderColor: T.borderLight }} value={f[k]} onChange={set(k)}>
                {opts.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            ))}
            <span className="text-[12px]" style={{ color: T.textMuted }}>{shown.length} shown</span>
          </div>

          <div className="grid gap-4 items-start" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(380px, 520px)' }}>
            <div className="overflow-x-auto" style={CARD}>
              <table className="w-full text-[13px]">
                <thead style={{ background: T.bgSurface }}>
                  <tr>{th('rank', 'Grade')}{th('points', 'Pts')}{th('company', 'Company')}{th('owner', 'Owner')}{th(null, 'Phone')}{th(null, 'Email')}{th(null, 'Ads')}{th('reviews', 'Reviews')}{th('loans', 'Loans')}{th('last_loan', 'Last loan')}{th('state', 'HQ')}{th('status', 'Sales')}</tr>
                </thead>
                <tbody>
                  {shown.map((l) => {
                    const st = statusInfo(l.sales_status);
                    return (
                      <tr key={l.id} onClick={() => setSel(l.id)} className="cursor-pointer align-top" style={{ borderTop: `1px solid ${T.borderLight}`, background: sel === l.id ? T.infoSurface : undefined }}>
                        <td className="px-2.5 py-2">{l.blocked ? <Pill tone="danger">X</Pill> : <Pill tone={GRADE_TONE[l.grade]}>{l.grade}</Pill>}</td>
                        <td className="px-2.5 py-2">{l.points}</td>
                        <td className="px-2.5 py-2"><b style={{ color: T.textPrimary }}>{l.company}</b><div className="text-[11px]" style={{ color: T.textMuted }}>{l.domain}</div></td>
                        <td className="px-2.5 py-2">{l.owner_name ? <>{l.owner_name} {l.owner_confirmed ? <Pill tone="success">confirmed</Pill> : null}<div className="text-[11px]" style={{ color: T.textMuted }}>{l.owner_title}</div></> : <span style={{ color: T.textMuted }}>-</span>}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap text-[12px]">{l.phone || <span style={{ color: T.textMuted }}>-</span>}</td>
                        <td className="px-2.5 py-2 text-[12px]">{l.email ? <>{l.email}<div><Pill tone={l.email === l.owner_email ? (EMAIL_TONE[l.owner_email_status] || 'neutral') : 'neutral'}>{l.email === l.owner_email ? `owner ${nice(l.owner_email_status)}` : 'business'}</Pill></div></> : <span style={{ color: T.textMuted }}>-</span>}</td>
                        <td className="px-2.5 py-2">{l.google_ads || '-'}</td>
                        <td className="px-2.5 py-2">{l.reviews ?? '-'}{l.rating ? <span className="text-[11px]" style={{ color: T.textMuted }}> ({l.rating})</span> : null}</td>
                        <td className="px-2.5 py-2">{l.loans || ''}</td>
                        <td className="px-2.5 py-2 text-[12px] whitespace-nowrap">{l.last_loan || ''}{l.loans_90d ? <div className="text-[11px]" style={{ color: T.textMuted }}>{l.loans_90d} in 90d</div> : null}</td>
                        <td className="px-2.5 py-2 text-[12px]">{[l.city, l.state].filter(Boolean).join(', ')}</td>
                        <td className="px-2.5 py-2"><Pill tone={st.tone}>{st.label}</Pill></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="p-4 sticky top-3 max-h-[calc(100vh-24px)] overflow-auto" style={CARD}>
              {sel ? <Detail id={sel} onSaved={onSaved} /> : <p className="text-[13px]" style={{ color: T.textMuted }}>Select a lender.</p>}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
