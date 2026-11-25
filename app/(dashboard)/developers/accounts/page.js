'use client';
// Developer packages → Developer accounts. Every developer with their plan, subscription, money and
// projects; click a row for the full account. Phase 1 UI preview: sample data from
// lib/devPackagesMock.js, every button only changes this page's state.
import { useMemo, useState } from 'react';
import { Search, Building2 } from 'lucide-react';
import { T, CARD, PageHeader, Pill, fmtDate, inputCls, btnPrimary, btnSecondary } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';
import {
  DEVELOPERS, PROJECTS, COUNTRY_CODES, COUNTRY_NAMES, DEV_STATUS, PROJECT_STATUS, SUB_STATUS, STAGE_LABEL,
  planByCode, fmtUsd,
} from '@/lib/devPackagesMock';
import { SampleNote, DevNav, CountryTag, useToast, Toast, Drawer, TableBox, Field, InfoList, Section, Stat } from '@/components/developers/ui';

const PAY_TONE = { Paid: 'success', 'Invoice sent': 'info', Overdue: 'warning', Failed: 'danger', 'Free month': 'neutral' };
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const TODAY = new Date().toISOString().slice(0, 10);

export default function DeveloperAccountsPage() {
  const [devs, setDevs] = useState(DEVELOPERS);
  const [country, setCountry] = useState('all');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState(null);
  const [invoice, setInvoice] = useState(null);   // { months, amount, due } form for the open account
  const [toast, show] = useToast();
  const { dialog, prompt, confirm } = useDialog();

  const projectsOf = (id) => PROJECTS.filter((p) => p.developerId === id);
  const needle = q.trim().toLowerCase();
  const rows = useMemo(() => devs.filter((d) => (country === 'all' || d.country === country)
    && (!needle || [d.brand, d.legalName, d.ownerEmail, d.taxId].join(' ').toLowerCase().includes(needle))), [devs, country, needle]);

  const active = devs.filter((d) => d.subscription?.status === 'active');
  const mrr = devs.reduce((s, d) => s + (d.subscription && d.subscription.status !== 'cancelled' ? d.subscription.mrrUsd : 0), 0);
  const pastDue = devs.filter((d) => d.subscription?.status === 'past_due').length;
  const founding = devs.filter((d) => d.founding).length;

  const setDev = (id, fn) => setDevs((list) => list.map((d) => (d.id === id ? fn(d) : d)));
  const dev = openId ? devs.find((d) => d.id === openId) : null;
  const plan = dev ? planByCode(dev.plan) : null;

  function openInvoice() {
    const p = planByCode(dev.plan);
    setInvoice({ months: 1, amount: String(dev.subscription?.mrrUsd || p?.priceUsd || ''), due: addDays(TODAY, 7) });
  }
  function sendInvoice() {
    const months = Math.max(1, Number(invoice.months) || 1);
    const amount = Number(invoice.amount);
    if (!amount || amount <= 0) { show('Enter an amount in US$.', 'error'); return; }
    const row = {
      id: `inv_${Date.now().toString().slice(-5)}`, date: TODAY, due: invoice.due,
      desc: `${plan?.name || 'Plan'} · ${months} ${months === 1 ? 'month' : 'months'} · bank transfer`, amountUsd: amount, method: 'Bank transfer', status: 'Invoice sent',
    };
    setDev(dev.id, (d) => ({ ...d, payments: [row, ...d.payments] }));
    setInvoice(null);
    show(`Invoice for ${fmtUsd(amount)} sent to ${dev.ownerEmail}.`);
  }
  async function suspend() {
    const reason = await prompt({ title: `Suspend ${dev.brand}?`, message: 'Their projects are hidden from the site until you reactivate the account.', placeholder: 'Reason', required: true, confirmLabel: 'Suspend', tone: 'danger' });
    if (reason == null) return;
    setDev(dev.id, (d) => ({ ...d, status: 'suspended', suspendReason: reason }));
    show(`${dev.brand} suspended.`);
  }
  function reactivate() {
    setDev(dev.id, (d) => ({ ...d, status: 'approved', suspendReason: null }));
    show(`${dev.brand} reactivated.`);
  }
  async function freeMonth() {
    if (!(await confirm({ title: `Give ${dev.brand} a free month?`, message: 'Their next renewal moves one month later. Preview only — nothing is charged or saved.', confirmLabel: 'Give a free month' }))) return;
    setDev(dev.id, (d) => ({
      ...d,
      subscription: d.subscription ? { ...d.subscription, renewsAt: d.subscription.renewsAt ? addMonths(d.subscription.renewsAt, 1) : null } : d.subscription,
      payments: [{ id: `free_${Date.now().toString().slice(-5)}`, date: TODAY, desc: 'Free month given by the team', amountUsd: 0, method: '—', status: 'Free month' }, ...d.payments],
    }));
    show(`Free month added for ${dev.brand}.`);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Developer accounts" sub="Plans, subscriptions, payments and projects of every developer." />
      <SampleNote />
      <DevNav />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Active subscriptions" value={active.length} hint={`of ${devs.length} developers`} />
        <Stat label="MRR" value={fmtUsd(Math.round(mrr * 100) / 100)} hint="active + past due, after discounts" />
        <Stat label="Past due" value={pastDue} hint="waiting for a payment" />
        <Stat label="Founding developers" value={founding} hint="FUNDADOR coupon" />
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <label className="flex-1 flex items-center gap-2 px-3 py-2 bg-white rounded-full min-w-0" style={{ border: `1px solid ${T.borderLight}` }}>
          <Search className="w-4 h-4 shrink-0" style={{ color: T.textMuted }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brand, legal name, email, tax ID…" className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" />
        </label>
        <select value={country} onChange={(e) => setCountry(e.target.value)} className="px-3 py-2 rounded-full bg-white text-[13px] outline-none" style={{ border: `1px solid ${T.borderLight}` }} aria-label="Country">
          <option value="all">All countries</option>
          {COUNTRY_CODES.map((c) => <option key={c} value={c}>{COUNTRY_NAMES[c]}</option>)}
        </select>
      </div>

      <TableBox head={['Developer', 'Country', 'Plan', 'Subscription', 'MRR', 'Projects', 'WhatsApp clicks 30 d', 'Founding', 'Renews']} minWidth={1060}
        empty={rows.length ? null : 'No developer accounts match.'}>
        {rows.map((d) => {
          const p = planByCode(d.plan);
          const used = projectsOf(d.id).filter((x) => x.approval !== 'rejected' && x.approval !== 'removed').length;
          const sub = d.subscription;
          return (
            <tr key={d.id} onClick={() => setOpenId(d.id)} className="border-b cursor-pointer hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 max-w-[230px]">
                <span className="block text-[13px] font-semibold truncate" style={{ color: T.textPrimary }}>{d.brand}</span>
                <span className="block text-[11.5px] truncate" style={{ color: T.textMuted }}>{d.status === 'approved' ? d.legalName : DEV_STATUS[d.status][1]}</span>
              </td>
              <td className="px-4 py-3"><CountryTag cc={d.country} /></td>
              <td className="px-4 py-3 text-[12.5px]" style={{ color: T.textBody }}>{p?.name}</td>
              <td className="px-4 py-3">{sub ? <Pill tone={SUB_STATUS[sub.status][0]}>{SUB_STATUS[sub.status][1]}</Pill> : <span className="text-[12px]" style={{ color: T.textMuted }}>Not started</span>}</td>
              <td className="px-4 py-3 text-[12.5px] tabular-nums whitespace-nowrap" style={{ color: T.textPrimary }}>{sub ? fmtUsd(sub.mrrUsd) : '—'}</td>
              <td className="px-4 py-3 text-[12.5px] tabular-nums" style={{ color: used > (p?.maxProjects || 0) ? T.danger : T.textBody }}>{used} / {p?.maxProjects}</td>
              <td className="px-4 py-3 text-[12.5px] tabular-nums" style={{ color: T.textBody }}>{d.clicks30d}</td>
              <td className="px-4 py-3">{d.founding ? <Pill tone="ink">Founding</Pill> : <span style={{ color: T.textMuted }}>—</span>}</td>
              <td className="px-4 py-3 text-[12.5px] whitespace-nowrap" style={{ color: T.textBody }}>{sub?.renewsAt ? fmtDate(sub.renewsAt) : '—'}</td>
            </tr>
          );
        })}
      </TableBox>

      {/* account detail */}
      <Drawer open={!!dev} onClose={() => { setOpenId(null); setInvoice(null); }} width={720} title={dev?.brand}
        sub={dev ? <span className="inline-flex flex-wrap items-center gap-2">{dev.legalName} · {COUNTRY_NAMES[dev.country]} <Pill tone={DEV_STATUS[dev.status][0]}>{DEV_STATUS[dev.status][1]}</Pill>{dev.founding ? <Pill tone="ink">Founding developer</Pill> : null}</span> : null}
        footer={dev ? (
          <>
            <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={freeMonth} disabled={!dev.subscription}>Give a free month</button>
            {dev.status === 'suspended'
              ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.success }} onClick={reactivate}>Reactivate</button>
              : <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={suspend} disabled={dev.status !== 'approved'}>Suspend</button>}
            <button type="button" className={btnPrimary} onClick={openInvoice} disabled={!!invoice}>Issue bank-transfer invoice</button>
          </>
        ) : null}>
        {dev ? (
          <>
            {dev.status === 'suspended' && dev.suspendReason ? <div className="text-[12.5px] px-3 py-2 rounded-[10px]" style={{ background: T.dangerSurface, color: T.danger }}>Suspended: {dev.suspendReason}</div> : null}

            {invoice ? (
              <div className="p-4 rounded-[12px] space-y-3" style={{ ...CARD, background: T.bgSurface }}>
                <div className="text-[14px] font-bold" style={{ color: T.textPrimary }}>Bank-transfer invoice</div>
                <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
                  <Field label="Months"><input type="number" min="1" max="12" className={inputCls} value={invoice.months} onChange={(e) => setInvoice({ ...invoice, months: e.target.value })} /></Field>
                  <Field label="Amount (US$)"><input type="number" min="0" step="0.01" className={inputCls} value={invoice.amount} onChange={(e) => setInvoice({ ...invoice, amount: e.target.value })} /></Field>
                  <Field label="Due date"><input type="date" className={inputCls} value={invoice.due} onChange={(e) => setInvoice({ ...invoice, due: e.target.value })} /></Field>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => setInvoice(null)}>Cancel</button>
                  <button type="button" className={btnPrimary} onClick={sendInvoice}>Send invoice</button>
                </div>
              </div>
            ) : null}

            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-[12px] flex items-center justify-center shrink-0" style={{ background: T.bgSurface, border: `1px dashed ${T.borderLight}` }} title="Logo (placeholder)">
                <Building2 className="w-6 h-6" style={{ color: T.textMuted }} />
              </div>
              <InfoList rows={[['Tax ID', <span key="t" className="font-mono">{dev.taxId}</span>], ['Address', dev.address], ['Website', dev.website || '—']]} />
            </div>

            <Section title="Owner account">
              <InfoList rows={[['Name', dev.ownerName], ['Email', dev.ownerEmail], ['WhatsApp numbers', `${dev.whatsapp.join(', ')} (${dev.whatsapp.length} of ${plan?.maxWhatsapp})`]]} />
            </Section>

            <Section title="Subscription">
              {dev.subscription ? (
                <InfoList rows={[
                  ['Plan', `${plan?.name} · ${fmtUsd(plan?.priceUsd)}/month`],
                  ['Status', <Pill key="s" tone={SUB_STATUS[dev.subscription.status][0]}>{SUB_STATUS[dev.subscription.status][1]}</Pill>],
                  ['Term', dev.subscription.prepayMonths ? `${dev.subscription.prepayMonths} months prepaid` : 'Billed monthly'],
                  ['Coupon', dev.subscription.coupon || '—'],
                  ['MRR', fmtUsd(dev.subscription.mrrUsd)],
                  ['Started', fmtDate(dev.subscription.startedAt)],
                  ['Renews', dev.subscription.renewsAt ? fmtDate(dev.subscription.renewsAt) : '—'],
                  ['Minimum term ends', fmtDate(dev.subscription.minTermEnd)],
                ]} />
              ) : <p className="text-[13px]" style={{ color: T.textMuted }}>No subscription yet — starts when the account is approved and the first payment comes in.</p>}
            </Section>

            <Section title="Payments">
              {dev.payments.length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No payments yet.</p> : (
                <div className="overflow-x-auto rounded-[12px]" style={{ border: `1px solid ${T.borderLight}` }}>
                  <table className="w-full text-[12.5px]" style={{ minWidth: 560 }}>
                    <thead style={{ background: T.bgSurface }}><tr className="text-left" style={{ color: T.textMuted }}>{['Date', 'Invoice', 'What', 'Amount', 'Method', 'Status'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody>
                      {dev.payments.map((p) => (
                        <tr key={p.id} className="border-t" style={{ borderColor: T.borderLight }}>
                          <td className="px-3 py-2 whitespace-nowrap">{fmtDate(p.date)}{p.due ? <span className="block text-[11px]" style={{ color: T.textMuted }}>due {fmtDate(p.due)}</span> : null}</td>
                          <td className="px-3 py-2 font-mono text-[11.5px]">{p.id}</td>
                          <td className="px-3 py-2">{p.desc}</td>
                          <td className="px-3 py-2 tabular-nums whitespace-nowrap">{fmtUsd(p.amountUsd)}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{p.method}</td>
                          <td className="px-3 py-2"><Pill tone={PAY_TONE[p.status] || 'neutral'}>{p.status}</Pill></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section title={`Projects (${projectsOf(dev.id).length} · limit ${plan?.maxProjects})`}>
              {projectsOf(dev.id).length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No projects yet.</p> : (
                <div className="overflow-x-auto rounded-[12px]" style={{ border: `1px solid ${T.borderLight}` }}>
                  <table className="w-full text-[12.5px]" style={{ minWidth: 520 }}>
                    <thead style={{ background: T.bgSurface }}><tr className="text-left" style={{ color: T.textMuted }}>{['Project', 'Stage', 'Units', 'Status', 'WhatsApp clicks 30 d'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody>
                      {projectsOf(dev.id).map((p) => (
                        <tr key={p.id} className="border-t" style={{ borderColor: T.borderLight }}>
                          <td className="px-3 py-2">{p.name}<span className="block text-[11px]" style={{ color: T.textMuted }}>{p.city} · {p.zone}</span></td>
                          <td className="px-3 py-2 whitespace-nowrap">{STAGE_LABEL[p.stage]}</td>
                          <td className="px-3 py-2 tabular-nums" style={{ color: p.units > (plan?.maxUnitsPerProject || 0) ? T.danger : undefined }}>{p.units}</td>
                          <td className="px-3 py-2"><Pill tone={PROJECT_STATUS[p.approval][0]}>{PROJECT_STATUS[p.approval][1]}</Pill></td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 rounded-full w-20 overflow-hidden" style={{ background: T.bgSurface }}>
                                <div className="h-full rounded-full" style={{ width: `${Math.min(100, (p.clicks30d / 160) * 100)}%`, background: T.success }} />
                              </div>
                              <span className="tabular-nums">{p.clicks30d}</span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-[11.5px] mt-1.5" style={{ color: T.textMuted }}>Enquiries = taps on the project&apos;s WhatsApp button, last 30 days (sample).</p>
            </Section>
          </>
        ) : null}
      </Drawer>

      {dialog}
      <Toast toast={toast} />
    </div>
  );
}
