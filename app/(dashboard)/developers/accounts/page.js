'use client';
// Developer packages → Developer accounts (active country). Every developer with their plan,
// subscription, projects, WhatsApp enquiries and invoices; click a row for the full account.
// Bank transfers: create the invoice (amount from the subscription's quote), mark it paid (period +
// activation), or void it — an 'upgrade' invoice moves the developer to the new plan. Also: the
// sponsored zone, suspend / reactivate, delete the account (owner 2026-12-07). Paused projects and
// pending downgrades (migration 039) are shown; deleted accounts only with "Show deleted".
import { useMemo, useState } from 'react';
import { Search, Building2 } from 'lucide-react';
import { T, CARD, PageHeader, Pill, fmtDate, inputCls, btnPrimary, btnSecondary, Banner } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';
import { useMarkSeen } from '@/components/unread';
import { unitCap } from '@/lib/devpackCore';
import { COUNTRY_NAMES, DEV_STATUS, PROJECT_STATUS, SUB_STATUS, INVOICE_STATUS, STAGE_LABEL, fmtUsd, pausedLabel, pausedTone, isDevDeletedProject, invoiceReasonLabel, paymentLabel, outreachContacts, outreachSummary, outreachStats } from '@/lib/devpackAdmin';
import {
  CountryTag, useToast, Toast, Drawer, TableBox, Field, InfoList, Section, Stat, useDevData, devCall, PendingSetup, ResultPanel,
  Pending039, deletePrompt, emailLine, errorText,
} from '@/components/developers/ui';

const StatusPill = ({ map, s }) => { const [tone, label] = map[s] || ['neutral', s || '—']; return <Pill tone={tone}>{label}</Pill>; };
const NEXT_INVOICE_ERR = {
  no_subscription: 'No subscription yet — the developer picks a plan on the website first.',
  subscription_closed: 'The subscription is canceled.',
  open_invoice_exists: 'There is already an open invoice — mark it paid or void it first.',
  no_quote: 'The subscription has no price quote.',
};

export default function DeveloperAccountsPage() {
  const { data, error, loading, reload } = useDevData('/api/developers?view=accounts');
  useMarkSeen('devAccounts');   // clears this admin's sidebar badge (lib/unread.js)
  const [q, setQ] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [invoiceNote, setInvoiceNote] = useState(null);   // string while the invoice form is open
  const [zone, setZone] = useState(null);                 // { zone, zoneCity } while editing
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [toast, show] = useToast();
  const { dialog, prompt, confirm } = useDialog();

  const country = data?.country;
  const allDevs = useMemo(() => data?.developers || [], [data]);
  const deletedCount = allDevs.filter((d) => d.status === 'deleted').length;
  // deleted accounts are hidden from the normal list (and from the totals above it)
  const devs = useMemo(() => allDevs.filter((d) => d.status !== 'deleted'), [allDevs]);
  const contactStats = useMemo(() => outreachStats(devs), [devs]);
  const needle = q.trim().toLowerCase();
  const rows = (showDeleted ? allDevs.filter((d) => d.status === 'deleted') : devs)
    .filter((d) => {
      if (!needle) return true;
      const c = outreachContacts(d);
      return [d.brand, d.legal_name, d.contact_email, d.userEmail, d.tax_id, ...[...c.emails, ...c.phones, ...c.whatsapp].map((x) => x.value)].filter(Boolean).join(' ').toLowerCase().includes(needle);
    });
  const subs = devs.map((d) => d.subscription).filter(Boolean);
  const activeSubs = subs.filter((s) => s.status === 'active' || s.status === 'canceling');
  const pastDue = subs.filter((s) => s.status === 'past_due').length;
  const enq30 = devs.reduce((s, d) => s + d.enquiries.last30, 0);
  const openInvoices = devs.flatMap((d) => d.invoices).filter((i) => i.status === 'open');

  const dev = openId ? allDevs.find((d) => d.id === openId) : null;
  const sub = dev?.subscription;
  const plan = sub ? (data?.plans || []).find((p) => p.code === sub.plan_code) : null;
  const close = () => { setOpenId(null); setInvoiceNote(null); setZone(null); };

  async function run(fn, okText, title) {
    setBusy(true);
    try {
      const r = await fn();
      if (title) setResult({ ...r, title });
      show([okText(r), r.email ? emailLine(r.email) : ''].filter(Boolean).join(' '), r.email && r.email.status !== 'sent' ? 'error' : 'ok');
      reload();
      return r;
    } catch (e) {
      show(`Could not save: ${errorText(e)}`, 'error');
      reload();
      return null;
    } finally { setBusy(false); }
  }

  const createInvoice = () => run(
    () => devCall('/api/developers/invoices', 'POST', { developerId: dev.id, note: invoiceNote }),
    (r) => `Invoice ${r.invoice.number} for ${fmtUsd(r.invoice.amount_usd)} created.`,
    `${dev.brand}: bank invoice created`,
  ).then((r) => { if (r) setInvoiceNote(null); });

  async function markPaid(inv) {
    const upgrade = inv.reason === 'upgrade' && inv.plan_code;
    const message = upgrade
      ? `${fmtUsd(inv.amount_usd)} received by bank transfer for the upgrade. The plan changes from ${sub?.planName || 'the current plan'} to ${inv.planName || inv.plan_code} now, paused projects come back up to the new plan's limit, and the developer gets an email. The paid period does not change.`
      : `${fmtUsd(inv.amount_usd)} received by bank transfer. The subscription becomes active for one more month from ${sub?.current_period_end ? fmtDate(sub.current_period_end) : 'today'}.`;
    if (!(await confirm({ title: `Mark ${inv.number} as paid?`, message, confirmLabel: upgrade ? 'Mark paid and upgrade' : 'Mark paid' }))) return;
    run(() => devCall(`/api/developers/invoices/${inv.id}`, 'POST', { action: 'paid' }),
      (r) => (r.upgrade ? `${inv.number} paid — plan is now ${r.upgrade.toName || r.upgrade.to}.` : `${inv.number} paid — active until ${fmtDate(r.subscription?.current_period_end)}.`),
      `${inv.number}: paid${upgrade ? ' (upgrade)' : ''}`);
  }
  async function deleteAccount() {
    const note = await prompt(deletePrompt(dev));
    if (note == null) return;
    const r = await run(() => devCall('/api/developers/decision', 'POST', { kind: 'developer', id: dev.id, action: 'delete', note }),
      () => `${dev.brand} deleted.`, `${dev.brand}: account deleted`);
    if (r) close();
  }
  async function voidInv(inv) {
    if (!(await confirm({ title: `Void ${inv.number}?`, message: 'The invoice is cancelled; you can create a new one.', confirmLabel: 'Void', tone: 'danger' }))) return;
    run(() => devCall(`/api/developers/invoices/${inv.id}`, 'POST', { action: 'void' }), () => `${inv.number} voided.`);
  }
  const saveZone = () => run(
    () => devCall(`/api/developers/subscriptions/${sub.id}`, 'PATCH', zone),
    () => 'Sponsored zone saved.', `${dev.brand}: sponsored zone`,
  ).then((r) => { if (r) setZone(null); });

  async function setStatus(action) {
    const suspend = action === 'suspend';
    const note = await prompt({
      title: `${suspend ? 'Suspend' : 'Reactivate'} ${dev.brand}?`,
      message: suspend ? 'All their projects and units are hidden from the site until you reactivate the account.' : 'Their approved projects and units go back on the site.',
      placeholder: 'Note (optional)', confirmLabel: suspend ? 'Suspend' : 'Reactivate', tone: suspend ? 'danger' : undefined, maxLength: 600,
    });
    if (note == null) return;
    run(() => devCall('/api/developers/decision', 'POST', { kind: 'developer', id: dev.id, action, note }),
      () => `${dev.brand} ${suspend ? 'suspended' : 'reactivated'}.`, `${dev.brand}: ${suspend ? 'suspended' : 'reactivated'}`);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Developer accounts" sub={<span className="inline-flex flex-wrap items-center gap-2">Plans, subscriptions, invoices and projects of every developer. {country ? <CountryTag cc={country} /> : null}</span>} />
      {data?.pending === true ? <PendingSetup country={country} /> : null}
      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data && data.pending !== true && data.v2 === false ? <Pending039 country={country} /> : null}
      <ResultPanel result={result} onClose={() => setResult(null)} />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Active subscriptions" value={activeSubs.length} hint={`of ${devs.length} developers`} />
        <Stat label="Past due" value={pastDue} hint="payment failed, 7-day grace" />
        <Stat label="Open bank invoices" value={openInvoices.length} hint={fmtUsd(openInvoices.reduce((s, i) => s + Number(i.amount_usd || 0), 0))} />
        <Stat label="WhatsApp enquiries 30 d" value={enq30} hint="taps on project WhatsApp buttons" />
      </div>

      {/* their own contacts (developers.outreach_contacts): developers counted once each; unique addresses / numbers below */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Developers with email" value={contactStats.withEmail} hint={`${contactStats.uniqueEmails} unique email${contactStats.uniqueEmails === 1 ? '' : 's'}`} />
        <Stat label="Developers with phone" value={contactStats.withPhone} hint={`${contactStats.uniqueNumbers} unique phone / WhatsApp number${contactStats.uniqueNumbers === 1 ? '' : 's'}`} />
        <Stat label="With email and phone" value={contactStats.withBoth} hint={`of ${contactStats.total} developers`} />
        <Stat label="No contact found" value={contactStats.none} hint={contactStats.unchecked ? `${contactStats.unchecked} not checked yet` : 'all developers checked'} />
      </div>

      <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
        <label className="flex-1 flex items-center gap-2 px-3 py-2 bg-white rounded-full min-w-0" style={{ border: `1px solid ${T.borderLight}` }}>
          <Search className="w-4 h-4 shrink-0" style={{ color: T.textMuted }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brand, legal name, email, tax ID…" className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" />
        </label>
        <label className="inline-flex items-center gap-2 text-[12.5px] whitespace-nowrap px-1" style={{ color: T.textBody }}>
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} />
          Show deleted accounts ({deletedCount})
        </label>
      </div>

      <p className="text-[12px] -mt-2" style={{ color: T.textMuted }}>Their contacts = the developer&apos;s own email / phone / WhatsApp found on its website or official social pages, for the team to contact them. The site never emails or messages these.</p>
      <TableBox head={['Developer', 'Their contacts', 'Plan', 'Subscription', 'Payment', 'Current period', 'Commitment ends', 'Projects', 'Enquiries 30 d / total', 'Founding']} minWidth={1400}
        empty={loading && !data ? 'Loading…' : rows.length ? null : showDeleted ? 'No deleted accounts.' : 'No developer accounts yet.'}>
        {rows.map((d) => {
          const s = d.subscription;
          return (
            <tr key={d.id} onClick={() => setOpenId(d.id)} className="border-b cursor-pointer hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 max-w-[230px]">
                <span className="block text-[13px] font-semibold truncate" style={{ color: T.textPrimary }}>{d.brand}</span>
                <span className="block mt-0.5"><StatusPill map={DEV_STATUS} s={d.status} /></span>
              </td>
              <td className="px-4 py-3 max-w-[230px] text-[12px]" style={{ color: T.textBody }}>
                {(() => {
                  const c = outreachSummary(d);
                  if (c.none) return <span style={{ color: T.textMuted }}>—</span>;
                  return (
                    <>
                      {c.email ? <span className="block truncate" title={c.email}>{c.email}</span> : null}
                      {c.phone ? <span className="block whitespace-nowrap tabular-nums">{c.phone}{c.phoneIsWhatsapp ? <span style={{ color: T.textMuted }}> · WhatsApp</span> : null}</span> : null}
                      {c.more ? <span className="block text-[11px]" style={{ color: T.textMuted }}>+{c.more} more</span> : null}
                    </>
                  );
                })()}
              </td>
              <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>{s ? `${s.planName}${s.term_months > 1 ? ` · ${s.term_months} mo` : ''}` : '—'}{s?.coupon_code ? <span className="block text-[11px] font-mono" style={{ color: T.textMuted }}>{s.coupon_code}</span> : null}{s?.pending_plan_code ? <span className="block text-[11px]" style={{ color: T.warning }}>→ {s.pendingPlanName} at period end</span> : null}</td>
              <td className="px-4 py-3">{s ? <StatusPill map={SUB_STATUS} s={s.status} /> : <span className="text-[12px]" style={{ color: T.textMuted }}>No plan</span>}</td>
              <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>{paymentLabel(s, d)}</td>
              <td className="px-4 py-3 text-[12px] whitespace-nowrap" style={{ color: T.textBody }}>{s?.current_period_start ? `${fmtDate(s.current_period_start)} → ${fmtDate(s.current_period_end)}` : '—'}</td>
              <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{fmtDate(s?.commitment_end)}</td>
              <td className="px-4 py-3 text-[12.5px] tabular-nums" style={{ color: T.textBody }}>{d.projects.length}<span className="block text-[11px]" style={{ color: T.textMuted }}>{d.projects.filter((p) => p.status === 'approved' && !p.paused_at).length} live</span>{d.projects.some((p) => p.paused_at && !isDevDeletedProject(p)) ? <span className="block text-[11px]" style={{ color: T.warning }}>{d.projects.filter((p) => p.paused_at && !isDevDeletedProject(p)).length} paused</span> : null}{d.projects.some(isDevDeletedProject) ? <span className="block text-[11px]" style={{ color: T.danger }}>{d.projects.filter(isDevDeletedProject).length} deleted by developer</span> : null}</td>
              <td className="px-4 py-3 text-[12.5px] tabular-nums" style={{ color: T.textBody }}>{d.enquiries.last30} / {d.enquiries.total}</td>
              <td className="px-4 py-3">{d.founding ? <Pill tone="ink">Founding</Pill> : <span style={{ color: T.textMuted }}>—</span>}</td>
            </tr>
          );
        })}
      </TableBox>

      <Drawer open={!!dev} onClose={close} width={760} title={dev?.brand}
        sub={dev ? <span className="inline-flex flex-wrap items-center gap-2">{dev.legal_name || '—'} · {COUNTRY_NAMES[country] || country} <StatusPill map={DEV_STATUS} s={dev.status} />{dev.founding ? <Pill tone="ink">Founding developer{dev.founding_until ? ` until ${fmtDate(dev.founding_until)}` : ''}</Pill> : null}</span> : null}
        footer={dev && dev.status !== 'deleted' ? (
          <>
            <button type="button" className={btnSecondary} style={{ borderColor: T.danger, color: T.danger }} onClick={deleteAccount} disabled={busy}>Delete account</button>
            {dev.status === 'suspended'
              ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.success }} onClick={() => setStatus('unsuspend')} disabled={busy}>Reactivate</button>
              : <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => setStatus('suspend')} disabled={busy || dev.status === 'rejected'}>Suspend</button>}
            <button type="button" className={btnPrimary} onClick={() => setInvoiceNote('')} disabled={busy || invoiceNote != null || !dev.nextInvoice?.amount || sub?.payment_method !== 'bank'}
              title={sub?.payment_method !== 'bank' ? 'Only for bank-transfer subscriptions' : NEXT_INVOICE_ERR[dev.nextInvoice?.error] || ''}>Create bank invoice</button>
          </>
        ) : null}>
        {dev ? (
          <>
            {dev.status === 'deleted' ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.bgSurface, color: T.textBody }}>Account deleted {fmtDate(dev.deleted_at, true)}{dev.deleted_by ? ` by ${dev.deleted_by}` : ''}. Its projects are paused and nothing of it is on the site. Payment history below is kept.</div> : null}
            {dev.review_note && dev.status !== 'approved' ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.dangerSurface, color: T.danger }}>Team note: {dev.review_note}</div> : null}

            {invoiceNote != null ? (
              <div className="p-4 rounded-[12px] space-y-3" style={{ ...CARD, background: T.bgSurface }}>
                <div className="text-[14px] font-bold" style={{ color: T.textPrimary }}>Bank-transfer invoice</div>
                <InfoList rows={[
                  ['Amount', `${fmtUsd(dev.nextInvoice.amount)} (month ${dev.nextInvoice.month} of the plan, from its price quote)`],
                  ['Due', 'in 7 days'], ['Sent to', dev.contact_email || dev.userEmail || '—'],
                ]} />
                <Field label="Note (optional)" help="Shown on the invoice email."><textarea className={inputCls} rows={2} value={invoiceNote} onChange={(e) => setInvoiceNote(e.target.value)} maxLength={1000} /></Field>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => setInvoiceNote(null)}>Cancel</button>
                  <button type="button" className={btnPrimary} onClick={createInvoice} disabled={busy}>{busy ? 'Creating…' : 'Create and email invoice'}</button>
                </div>
              </div>
            ) : null}

            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-[12px] flex items-center justify-center shrink-0 overflow-hidden" style={{ background: T.bgSurface, border: `1px dashed ${T.borderLight}` }} title="Logo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {dev.logo_url ? <img src={dev.logo_url} alt="" className="w-full h-full object-contain" /> : <Building2 className="w-6 h-6" style={{ color: T.textMuted }} />}
              </div>
              <InfoList rows={[['Tax ID', dev.tax_id ? <span key="t" className="font-mono">{dev.tax_id}</span> : '—'], ['Contact', dev.contact_email || dev.userEmail], ['Sales WhatsApp', `${(dev.sales_whatsapp || []).join(', ') || '—'}${plan ? ` (${(dev.sales_whatsapp || []).length} of ${plan.maxWhatsapp})` : ''}`]]} />
            </div>

            <Section title="Their own contacts (for the team)">
              <OutreachContacts dev={dev} />
            </Section>

            <Section title="Subscription">
              {sub ? (
                <>
                  <InfoList rows={[
                    ['Plan', `${sub.planName} · ${fmtUsd(sub.planPriceUsd)}/month list`],
                    sub.pending_plan_code ? ['Pending downgrade', <span key="pd" style={{ color: T.warning }}>to {sub.pendingPlanName} on {fmtDate(sub.pending_change_at || sub.current_period_end)} (end of the period; projects over the new limit get paused)</span>] : null,
                    sub.previous_plan_code ? ['Plan changed', `from ${sub.previousPlanName}${sub.plan_changed_at ? ` on ${fmtDate(sub.plan_changed_at)}` : ''}`] : null,
                    ['Status', <StatusPill key="s" map={SUB_STATUS} s={sub.status} />],
                    ['Term', `${sub.term_months} month${sub.term_months > 1 ? 's' : ''} · commitment ${sub.commitMonths || sub.term_months} months`],
                    ['Payment method', paymentLabel(sub, dev, { long: true })],
                    ['Coupon', sub.coupon_code || '—'],
                    ['Quote', sub.quoteTotal != null ? `${fmtUsd(sub.quoteToday)} first month · ${fmtUsd(sub.quoteTotal)} over the commitment` : '—'],
                    ['Current period', sub.current_period_start ? `${fmtDate(sub.current_period_start)} → ${fmtDate(sub.current_period_end)}` : 'Not paid yet'],
                    ['Commitment ends', fmtDate(sub.commitment_end)],
                    sub.past_due_since ? ['Past due since', fmtDate(sub.past_due_since)] : null,
                    sub.cancel_at_period_end ? ['Cancels', `at the end of the period (${fmtDate(sub.current_period_end)})`] : null,
                    ['Next bank invoice', dev.nextInvoice?.amount ? `${fmtUsd(dev.nextInvoice.amount)} (month ${dev.nextInvoice.month})` : NEXT_INVOICE_ERR[dev.nextInvoice?.error] || '—'],
                    ['Sponsored zone', zone ? null : `${sub.zone || '—'}${sub.zone_city ? ` · ${sub.zone_city}` : ''}`],
                  ].filter((r) => r && r[1] !== null)} />
                  {zone ? (
                    <div className="mt-3 grid gap-3 grid-cols-1 sm:grid-cols-[1fr_1fr_auto] items-end">
                      <Field label="Zone (neighborhood)"><input className={inputCls} value={zone.zone} onChange={(e) => setZone({ ...zone, zone: e.target.value })} placeholder="Villa Morra" /></Field>
                      <Field label="City"><input className={inputCls} value={zone.zoneCity} onChange={(e) => setZone({ ...zone, zoneCity: e.target.value })} placeholder="Asunción" /></Field>
                      <div className="flex gap-2">
                        <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => setZone(null)}>Cancel</button>
                        <button type="button" className={btnPrimary} onClick={saveZone} disabled={busy}>Save</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className={`${btnSecondary} mt-2`} style={{ borderColor: T.borderLight }} onClick={() => setZone({ zone: sub.zone || '', zoneCity: sub.zone_city || '' })}>
                      Change sponsored zone{plan && !plan.zones ? ' (this plan has no sponsored zone)' : ''}
                    </button>
                  )}
                </>
              ) : <p className="text-[13px]" style={{ color: T.textMuted }}>No subscription yet — the developer picks a plan on the website.</p>}
            </Section>

            <Section title={`Invoices (${dev.invoices.length})`}>
              {dev.invoices.length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No invoices yet.</p> : (
                <div className="overflow-x-auto rounded-[12px]" style={{ border: `1px solid ${T.borderLight}` }}>
                  <table className="w-full text-[12.5px]" style={{ minWidth: 640 }}>
                    <thead style={{ background: T.bgSurface }}><tr className="text-left" style={{ color: T.textMuted }}>{['Number', 'Created', 'Amount', 'For', 'Period', 'Status', ''].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody>
                      {dev.invoices.map((i) => (
                        <tr key={i.id} className="border-t align-top" style={{ borderColor: T.borderLight }}>
                          <td className="px-3 py-2 font-mono text-[11.5px]">{i.number || '—'}{i.note ? <span className="block font-sans text-[11px]" style={{ color: T.textMuted }}>{i.note}</span> : null}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{fmtDate(i.created_at)}{i.due_at && i.status === 'open' ? <span className="block text-[11px]" style={{ color: T.textMuted }}>due {fmtDate(i.due_at)}</span> : null}{i.paid_at ? <span className="block text-[11px]" style={{ color: T.textMuted }}>paid {fmtDate(i.paid_at)}</span> : null}</td>
                          <td className="px-3 py-2 tabular-nums whitespace-nowrap">{fmtUsd(i.amount_usd)}{Number(i.discount_usd) > 0 ? <span className="block text-[11px]" style={{ color: T.textMuted }}>−{fmtUsd(i.discount_usd)} off</span> : null}{Number(i.refunded_usd) > 0 ? <span className="block text-[11px]" style={{ color: T.danger }}>{fmtUsd(i.refunded_usd)} refunded</span> : null}</td>
                          <td className="px-3 py-2">
                            <span className="whitespace-nowrap">{invoiceReasonLabel(i)}</span>
                            <span className="block text-[11px]" style={{ color: T.textMuted }}>{[i.planName ? `${i.reason === 'upgrade' ? 'to ' : ''}${i.planName}` : null, i.term_months ? `${i.term_months} mo term` : null, i.coupon_code || null, i.kind === 'bank' ? 'bank' : i.card || 'card'].filter(Boolean).join(' · ')}</span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{i.period_start ? `${fmtDate(i.period_start)} → ${fmtDate(i.period_end)}` : '—'}</td>
                          <td className="px-3 py-2"><StatusPill map={INVOICE_STATUS} s={i.status} /></td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {i.kind === 'bank' && i.status === 'open' ? (
                              <span className="inline-flex gap-1.5">
                                <button type="button" className={btnSecondary} style={{ borderColor: T.success, color: T.success }} onClick={() => markPaid(i)} disabled={busy}>Mark paid</button>
                                <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => voidInv(i)} disabled={busy}>Void</button>
                              </span>
                            ) : i.hosted_url ? <a href={i.hosted_url} target="_blank" rel="noreferrer" className="underline">Stripe</a> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section title={`Projects (${dev.projects.length}${plan ? ` · limit ${plan.maxProjects}` : ''})`}>
              {dev.projects.length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No projects yet.</p> : (
                <div className="overflow-x-auto rounded-[12px]" style={{ border: `1px solid ${T.borderLight}` }}>
                  <table className="w-full text-[12.5px]" style={{ minWidth: 600 }}>
                    <thead style={{ background: T.bgSurface }}><tr className="text-left" style={{ color: T.textMuted }}>{['Project', 'Stage', 'Units (available / total)', 'Status', 'WhatsApp 30 d', 'Total'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody>
                      {dev.projects.map((p) => (
                        <tr key={p.id} className="border-t" style={{ borderColor: T.borderLight }}>
                          <td className="px-3 py-2">{p.name}<span className="block text-[11px]" style={{ color: T.textMuted }}>{p.city}{p.zone ? ` · ${p.zone}` : ''}</span></td>
                          <td className="px-3 py-2 whitespace-nowrap">{STAGE_LABEL[p.stage] || p.stage}</td>
                          <td className="px-3 py-2 tabular-nums" style={{ color: plan && p.units.total > unitCap(plan) ? T.danger : undefined }}>{p.units.available} / {p.units.total}<span className="block text-[11px]" style={{ color: T.textMuted }}>{p.units.active} listed</span></td>
                          <td className="px-3 py-2"><span className="inline-flex flex-wrap gap-1"><StatusPill map={PROJECT_STATUS} s={p.status} />{p.paused_at ? <span title={`Off the site since ${fmtDate(p.paused_at, true)}`}><Pill tone={pausedTone(p)}>{pausedLabel(p)}</Pill></span> : null}</span></td>
                          <td className="px-3 py-2 tabular-nums">{p.enquiries.last30}</td>
                          <td className="px-3 py-2 tabular-nums">{p.enquiries.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-[11.5px] mt-1.5" style={{ color: T.textMuted }}>Enquiries = taps on the project&apos;s WhatsApp buttons (web + app).</p>
            </Section>
          </>
        ) : null}
      </Drawer>

      {dialog}
      <Toast toast={toast} />
    </div>
  );
}

// The developer's own email / phone / WhatsApp / website / social pages, found on its website or official
// social pages (developers.outreach_contacts, 044). Each item links to the page it was seen on.
function OutreachContacts({ dev }) {
  const c = outreachContacts(dev);
  const link = (href, text) => <a href={href} target="_blank" rel="noreferrer" className="underline break-all" onClick={(e) => e.stopPropagation()}>{text}</a>;
  const seen = (x) => (x.source_url ? <span className="text-[11px]" style={{ color: T.textMuted }}> · {link(x.source_url, 'seen here')}</span> : null);
  const list = (items, href) => (items.length ? items.map((x) => <span key={x.value} className="block">{link(href(x.value), x.value)}{x.kind ? <span className="text-[11px]" style={{ color: T.textMuted }}> ({x.kind})</span> : null}{seen(x)}</span>) : '—');
  const digits = (v) => String(v).replace(/\D/g, '');
  const rows = [
    ['Email', list(c.emails, (v) => `mailto:${v}`)],
    ['WhatsApp', list(c.whatsapp, (v) => `https://wa.me/${digits(v)}`)],
    ['Phone', list(c.phones, (v) => `tel:${v}`)],
    ['Website', c.website ? link(c.website, c.website) : '—'],
    c.instagram ? ['Instagram', link(c.instagram, c.instagram)] : null,
    c.facebook ? ['Facebook', link(c.facebook, c.facebook)] : null,
    c.note ? ['Note', c.note] : null,
    c.checked_at ? ['Checked', fmtDate(c.checked_at)] : null,
  ].filter(Boolean);
  return (
    <>
      <InfoList rows={rows} />
      <p className="mt-2 text-[11.5px]" style={{ color: T.textMuted }}>From the developer&apos;s own website or official social pages. Only for the team; the site never emails or messages these.</p>
    </>
  );
}
