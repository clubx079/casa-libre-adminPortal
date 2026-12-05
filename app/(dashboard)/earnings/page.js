'use client';
// Earnings — ALL revenue of the country picked in the admin's country switcher, in one ledger:
//   automatic  card payments from `payments` (Featured listing: Verified / Home page / renewals;
//              Paid listing: extra listings past the free ones / 30-day extensions)
//   manual     revenue_items added here (Partner ads like a cleaning company's monthly fee,
//              Developer packages, Bulk portfolios, Pro subscriptions, anything else — migration 018)
// Top: revenue for the period (vs the previous one), outstanding (pending + overdue), monthly
// recurring, failed / abandoned checkouts, month-by-month by product type, breakdown by type.
// Ledger: customer, product / package, amount, monthly or one-time, start, renewal / end, status;
// filters (period, type, status, source, search), CSV export; Add / Edit / Cancel / Delete for
// manual entries. lib/earnings.js does the maths (rules in REVENUE_RULES, shown in the tooltip).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { T, CARD, PageHeader, Banner, Pill, inputCls, btnPrimary, btnSecondary, fmtDate } from '@/components/automations/ui';
import { Field, useToast, Toast } from '@/components/ads/ui';
import { useDialog } from '@/components/Dialog';
import {
  PRODUCT_TYPES, ITEM_STATUSES, STATUS_LABEL, BILLING_LABEL, REVENUE_RULES, MIGRATION_FILE,
  periodRange, previousRange, totals, monthSeries, filterLedger, change, toCsv, chartType, typeOrder, validateItem, isOwed,
  revenueSources, SOURCES, nextRenewal,
} from '@/lib/earnings';

const usd = (n) => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
const usdShort = (n) => (n >= 1000 ? `US$${(n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K` : `US$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const COUNTRY_NAME = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
// Categorical slots in fixed order, one per product type (dataviz reference palette; validated:
// worst adjacent CVD ΔE 11.8). Custom types are stacked as 'Other'. Text never wears these colours.
const TYPE_COLOR = { 'Featured listing': '#257de0', 'Paid listing': '#f47230', 'Bulk portfolio': '#00b894', 'Partner ad': '#f2a600', 'Developer package': '#ee7fac', 'Pro subscription': '#008a17', Other: '#6a4ce2' };
const colorOf = (t) => TYPE_COLOR[chartType(t)];
const PERIODS = [['12m', 'Last 12 months'], ['month', 'This month'], ['last_month', 'Last month'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['year', 'This year'], ['all', 'All time'], ['custom', 'Custom dates']];
const STATUS_FILTERS = [['visible', 'All (hide abandoned)'], ['all', 'All statuses'], ['paid', 'Paid'], ['owed', 'Pending + overdue'], ['pending', 'Pending'], ['overdue', 'Overdue'], ['failed', 'Failed'], ['abandoned', 'Abandoned'], ['cancelled', 'Cancelled']];
const STATUS_TONE = { paid: 'success', pending: 'info', overdue: 'warning', failed: 'danger', abandoned: 'neutral', cancelled: 'neutral' };
const ERR = {
  customer: 'Who pays? (customer or advertiser)', product_type: 'Pick or type a product type.', amount_usd: 'Amount in US$, more than 0.',
  billing: 'Monthly or one-time?', start_date: 'Pick the start date.', end_date: 'The renewal / end date can’t be before the start.',
  status: 'Pick a status.', ad_campaign_id: 'That ad isn’t in this country any more.', stripe_customer: 'A Stripe customer id (cus_…) or the email they pay with.',
};
const monthLabel = (key, long = false) => {
  try { return new Date(`${key}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', ...(long ? { year: 'numeric' } : {}), timeZone: 'UTC' }); } catch { return key; }
};
// A 'YYYY-MM-DD' date is a calendar day (shown as is), a timestamp is shown in local time.
const fmtDay = (v) => {
  if (!v) return '—';
  if (String(v).length <= 10) return new Date(`${v}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return fmtDate(v);
};
const todayStr = () => new Date().toISOString().slice(0, 10);

function Select({ value, onChange, options, testid }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} data-testid={testid}
      className="text-[13px] font-medium px-3 py-2 rounded-full border bg-white outline-none" style={{ borderColor: T.borderLight, color: T.textBody }}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

function Kpi({ label, value, hint, delta, testid, tone }) {
  return (
    <div className="rounded-[14px] p-4" style={CARD} data-testid={testid}>
      <div className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{label}</div>
      <div className="text-[24px] font-bold tracking-head mt-1" style={{ color: tone || T.textPrimary }}>{value}</div>
      <div className="text-[11.5px] mt-0.5 flex items-center gap-1.5" style={{ color: T.textSecondary }}>
        {delta != null && <span className="font-semibold" style={{ color: delta >= 0 ? T.success : T.danger }}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%</span>}
        {hint}
      </div>
    </div>
  );
}

// "How revenue is counted" — shown on hover and on keyboard focus.
function RulesTip() {
  return (
    <span className="relative inline-block group align-middle">
      <button type="button" className="text-[12px] font-medium px-2.5 py-1.5 rounded-full border bg-white" style={{ borderColor: T.borderLight, color: T.textSecondary }} aria-describedby="revenue-rules" data-testid="earn-rules">
        ⓘ How revenue is counted
      </button>
      <span id="revenue-rules" role="tooltip"
        className="invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity absolute right-0 z-30 mt-2 w-[380px] max-w-[85vw] rounded-[12px] p-4 text-left shadow-lg"
        style={CARD}>
        <ul className="space-y-1.5 list-disc pl-4 text-[12px] leading-snug" style={{ color: T.textBody }}>
          {REVENUE_RULES.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </span>
    </span>
  );
}

// Y-axis top: a round number ≥ max (1, 2, 4, 5, 10 × 10^n) so the half-way tick is round too.
function niceMax(v) {
  if (!(v > 0)) return 10;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 10].find((x) => x * p >= v) * p;
}

// Month-by-month stacked columns by product type: hairline grid, 2px gaps between segments, 4px
// rounded cap, ≤24px columns, totals on the peak and latest month, hover / focus tooltip per
// month, legend, and a table view.
function MonthChart({ data }) {
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  if (!data.length) return <p className="text-[13px]" style={{ color: T.textMuted }}>No months in this period.</p>;
  const used = PRODUCT_TYPES.filter((t) => data.some((d) => d.byType[t] > 0));
  const max = niceMax(Math.max(0, ...data.map((d) => d.total)));
  const peak = data.reduce((b, d, i) => (d.total > data[b].total ? i : b), 0);
  const labelled = new Set([peak, data.length - 1].filter((i) => data[i].total > 0));
  const every = Math.max(1, Math.ceil(data.length / 12));
  return (
    <div>
      {asTable ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px] tabular-nums" data-testid="earn-month-table">
            <thead><tr style={{ color: T.textMuted }}><th className="py-1.5 pr-3 text-left font-medium">Month</th>{used.map((t) => <th key={t} className="py-1.5 pr-3 text-right font-medium">{t}</th>)}<th className="py-1.5 text-right font-medium">Total</th></tr></thead>
            <tbody>{data.map((d) => (
              <tr key={d.key} className="border-t" style={{ borderColor: T.borderLight }}>
                <td className="py-1.5 pr-3">{monthLabel(d.key, true)}</td>
                {used.map((t) => <td key={t} className="py-1.5 pr-3 text-right" style={{ color: d.byType[t] ? T.textBody : T.textMuted }}>{d.byType[t] ? usd(d.byType[t]) : '—'}</td>)}
                <td className="py-1.5 text-right font-semibold">{usd(d.total)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2">
          <div className="relative w-[56px] h-[200px] shrink-0 text-[10.5px] tabular-nums" style={{ color: T.textSecondary }}>
            {[1, 0.5, 0].map((f) => <span key={f} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - f) * 100}%` }}>{usdShort(max * f)}</span>)}
          </div>
          <div className="relative flex-1 min-w-0">
            <div className="relative h-[200px]" data-testid="earn-chart">
              {[1, 0.5].map((f) => <div key={f} className="absolute inset-x-0 h-px" style={{ top: `${(1 - f) * 100}%`, background: '#e7e7e7' }} />)}
              <div className="absolute inset-x-0 bottom-0 h-px" style={{ background: '#c2c2c2' }} />
              <div className="absolute inset-0 flex">
                {data.map((d, i) => {
                  const segs = PRODUCT_TYPES.filter((t) => d.byType[t] > 0);
                  const right = i > data.length / 2;
                  return (
                    <div key={d.key} tabIndex={0} aria-label={`${monthLabel(d.key, true)}: ${usd(d.total)}`}
                      onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                      className="relative flex-1 h-full flex flex-col justify-end items-center outline-none" style={{ background: hover === i ? 'rgba(17,17,17,0.04)' : 'transparent' }}>
                      {labelled.has(i) && hover !== i && (
                        <span className="absolute text-[10.5px] font-semibold tabular-nums whitespace-nowrap" style={{ bottom: `calc(${(d.total / max) * 100}% + 4px)`, color: T.textPrimary }}>{usdShort(d.total)}</span>
                      )}
                      <div className="w-full max-w-[24px] flex flex-col-reverse gap-[2px]" style={{ height: `${(d.total / max) * 100}%` }}>
                        {segs.map((t, k) => (
                          <div key={t} style={{ flexGrow: d.byType[t], flexBasis: 0, minHeight: 2, background: TYPE_COLOR[t], borderRadius: k === segs.length - 1 ? '4px 4px 0 0' : 0 }} />
                        ))}
                      </div>
                      {hover === i && (
                        <div role="tooltip" className="absolute z-20 bottom-[calc(100%+6px)] w-[220px] rounded-[10px] p-3 shadow-lg pointer-events-none"
                          style={{ ...CARD, left: right ? 'auto' : 0, right: right ? 0 : 'auto' }}>
                          <div className="text-[12px] font-bold" style={{ color: T.textPrimary }}>{monthLabel(d.key, true)} · {usd(d.total)}</div>
                          {segs.length === 0 ? <div className="text-[11.5px] mt-1" style={{ color: T.textMuted }}>No revenue.</div> : (
                            <div className="mt-1.5 space-y-1">
                              {[...segs].reverse().map((t) => (
                                <div key={t} className="flex items-center gap-1.5 text-[11.5px]" style={{ color: T.textBody }}>
                                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: TYPE_COLOR[t] }} />
                                  <span className="flex-1 truncate">{t}</span><span className="tabular-nums font-semibold">{usd(d.byType[t])}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex mt-1.5">
              {data.map((d, i) => <div key={d.key} className="flex-1 text-[10.5px] text-center truncate" style={{ color: T.textSecondary }}>{i % every === 0 || i === data.length - 1 ? monthLabel(d.key, i === 0 || d.key.endsWith('-01')) : ''}</div>)}
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-3">
        {(used.length ? used : PRODUCT_TYPES).map((t) => <span key={t} className="inline-flex items-center gap-1.5 text-[11.5px]" style={{ color: T.textSecondary }}><span className="w-2.5 h-2.5 rounded-sm" style={{ background: TYPE_COLOR[t] }} />{t}</span>)}
        <button type="button" onClick={() => setAsTable((x) => !x)} className="ml-auto text-[11.5px] underline" style={{ color: T.textSecondary }} data-testid="earn-chart-table">{asTable ? 'Show chart' : 'Show as table'}</button>
      </div>
    </div>
  );
}

function Bar({ name, value, total, shade }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-[13px] gap-2">
        <span className="inline-flex items-center gap-1.5 min-w-0" style={{ color: T.textBody }}><span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: shade }} /><span className="truncate">{name}</span></span>
        <span className="font-semibold tabular-nums whitespace-nowrap">{usd(value)} <span className="font-normal" style={{ color: T.textMuted }}>· {pct}%</span></span>
      </div>
      <div className="h-2 rounded-full mt-1" style={{ background: T.bgSurface }}><div className="h-2 rounded-full" style={{ width: `${pct}%`, background: shade }} /></div>
    </div>
  );
}

const EMPTY = { customer: '', product_type: 'Partner ad', custom_type: '', package: '', amount_usd: '', billing: 'monthly', start_date: '', end_date: '', status: 'pending', ad_campaign_id: '', notes: '', stripe_customer: '' };
const toForm = (r) => {
  const known = PRODUCT_TYPES.includes(r.product_type);
  return {
    ...EMPTY, customer: r.customer || '', product_type: known ? r.product_type : '__custom', custom_type: known ? '' : r.product_type,
    package: r.package || '', amount_usd: String(r.amount_usd ?? ''), billing: r.billing, start_date: r.start || '', end_date: r.end || '',
    status: r.stored_status || 'pending', ad_campaign_id: r.ad_campaign_id || '', notes: r.notes || '', stripe_customer: r.stripe_customer || '',
  };
};
const fromForm = ({ custom_type, ...f }) => ({ ...f, product_type: f.product_type === '__custom' ? custom_type : f.product_type, end_date: f.end_date || null, ad_campaign_id: f.ad_campaign_id || null });

// Add / edit a manual revenue entry.
// Every revenue source, also at US$0 (owner 2026-12-05). Partner ads: one line per company.
const billingText = (b) => (!b || !b.length ? '—' : b.map((x) => BILLING_LABEL[x] || x).join(' / '));
// Top: one plain block per source — name + total earned in the period. Click → its details below.
function Sources({ sources, periodLabel }) {
  const go = (key) => document.getElementById(`src-detail-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return (
    <div data-testid="earn-sources">
      <div className="flex items-baseline gap-2 mb-2">
        <div className="text-[15px] font-bold" style={{ color: T.textPrimary }}>Revenue sources</div>
        <div className="text-[12px]" style={{ color: T.textMuted }}>earned in {periodLabel.toLowerCase()}</div>
      </div>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        {sources.map((s) => (
          <button key={s.key} type="button" onClick={() => go(s.key)} className="rounded-[14px] p-4 text-left hover:opacity-80" style={CARD} data-testid={`src-${s.key}`}>
            <div className="text-[13px] font-medium" style={{ color: T.textSecondary }}>{s.label}</div>
            <div className="text-[24px] font-bold tabular-nums leading-tight mt-1" style={{ color: T.textPrimary }}>{usd(s.revenue)}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

// Below: the details of every source — price, billing, how it comes in, sales, owed; Partner
// ads with one line per company (fee, monthly / one-time, status, since).
function SourceDetails({ sources, canWrite, onAdd }) {
  const th = 'py-2 pr-3 font-medium';
  return (
    <div className="rounded-[14px] p-5" style={CARD} data-testid="earn-source-details">
      <div className="text-[15px] font-bold mb-3" style={{ color: T.textPrimary }}>Source details</div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]" style={{ minWidth: 900 }}>
          <thead><tr className="text-left" style={{ color: T.textMuted }}>
            <th className={th}>Source</th><th className={th}>Price</th><th className={th}>Billing</th><th className={th}>How it comes in</th>
            <th className={`${th} text-right`}>Sales</th><th className={`${th} text-right`}>Earned</th><th className={`${th} text-right`}>Owed</th><th className="py-2 font-medium"><span className="sr-only">Add</span></th>
          </tr></thead>
          <tbody>{sources.map((s) => <DetailRows key={s.key} s={s} canWrite={canWrite} onAdd={onAdd} />)}</tbody>
        </table>
      </div>
    </div>
  );
}
function DetailRows({ s, canWrite, onAdd }) {
  const muted = { color: T.textMuted };
  const def = SOURCES.find((x) => x.key === s.key);
  const addBtn = (prefill, label = '+ Add') => (canWrite ? <button type="button" className="text-[12px] font-semibold underline whitespace-nowrap" onClick={() => onAdd(prefill)}>{label}</button> : null);
  return (
    <>
      <tr id={`src-detail-${s.key}`} className="border-t align-top" style={{ borderColor: T.borderLight }}>
        <td className="py-2.5 pr-3">
          <div className="font-semibold" style={{ color: T.textPrimary }}>{s.label}</div>
          <div className="text-[10.5px] mt-0.5" style={muted}>{s.via === 'card' ? 'Automatic · card checkout' : 'Added by admin'}</div>
        </td>
        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{s.perAd ? <span style={muted}>per company ↓</span> : s.price != null ? usd(s.price) : <span style={muted}>—</span>}</td>
        <td className="py-2.5 pr-3 whitespace-nowrap">{s.perAd ? <span style={muted}>per company ↓</span> : billingText(s.via === 'card' ? ['one_time'] : s.billings)}</td>
        <td className="py-2.5 pr-3 text-[12px] max-w-[340px]" style={{ color: T.textSecondary }}>{s.how}</td>
        <td className="py-2.5 pr-3 text-right tabular-nums">{s.sales}</td>
        <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">{usd(s.revenue)}</td>
        <td className="py-2.5 pr-3 text-right tabular-nums" style={{ color: s.owed ? T.warning : T.textMuted }}>{s.owed ? usd(s.owed) : '—'}</td>
        <td className="py-2.5 text-right">{s.via === 'manual' && !s.perAd ? addBtn({ product_type: def.type, billing: s.key === 'pro' ? 'monthly' : 'one_time' }) : null}</td>
      </tr>
      {s.perAd && (s.lines.length ? s.lines.map((l, i) => (
        <tr key={`${l.adId || l.company}-${i}`} className="align-top" style={{ background: T.bgSurface }} data-testid="src-ad-line">
          <td className="py-2 pr-3 pl-5">
            <div className="font-medium" style={{ color: T.textPrimary }}>{l.company}</div>
            <div className="text-[10.5px]" style={muted}>{l.ad ? `Ad: ${l.ad}${l.adStatus && l.adStatus !== 'active' ? ` (${l.adStatus})` : ''}` : 'No ad linked'}</div>
          </td>
          <td className="py-2 pr-3 tabular-nums whitespace-nowrap font-semibold">{l.amount != null ? <>{usd(l.amount)}{l.billing === 'monthly' && <span className="font-normal" style={muted}> /mo</span>}</> : <span className="font-normal" style={{ color: T.warning }}>No fee entered</span>}</td>
          <td className="py-2 pr-3 whitespace-nowrap">{l.billing === 'monthly' ? 'Monthly' : l.billing ? 'One-time' : <span style={muted}>—</span>}</td>
          <td className="py-2 pr-3 text-[12px]" style={{ color: T.textSecondary }}>
            {l.status ? <><Pill tone={STATUS_TONE[l.status] || 'neutral'}>{STATUS_LABEL[l.status] || l.status}</Pill>{l.start ? <span className="ml-2">since {fmtDay(l.start)}{l.end ? ` · until ${fmtDay(l.end)}` : ''}</span> : null}</> : 'Enter what this company pays to count it here.'}
            {l.stripe ? <div className="text-[11px] mt-1" style={muted}>Stripe: {l.stripe}{l.last_paid ? ` · last payment ${fmtDay(l.last_paid)}` : ' · no payment yet'}{l.payments ? ` · ${l.payments} payment${l.payments === 1 ? '' : 's'}` : ''}</div> : l.amount != null ? <div className="text-[11px] mt-1" style={muted}>Not linked to Stripe — Edit the entry to link it.</div> : null}
          </td>
          <td className="py-2 pr-3 text-right tabular-nums" style={muted}>{l.entries || '—'}</td>
          <td className="py-2 pr-3 text-right tabular-nums">{usd(l.revenue)}</td>
          <td className="py-2 pr-3 text-right tabular-nums" style={{ color: l.owed ? T.warning : T.textMuted }}>{l.owed ? usd(l.owed) : '—'}</td>
          <td className="py-2 text-right">{l.amount == null ? addBtn({ product_type: 'Partner ad', billing: 'monthly', customer: l.company, ad_campaign_id: l.adId || '' }, '+ Add fee') : null}</td>
        </tr>
      )) : (
        <tr style={{ background: T.bgSurface }}><td colSpan={8} className="py-2 pl-5 text-[12px]" style={muted}>No partner ads in this country yet. {addBtn({ product_type: 'Partner ad', billing: 'monthly' }, '+ Add a partner’s fee')}</td></tr>
      ))}
    </>
  );
}

// Stripe link field (migration 019): a cus_… id or the email they pay with; with the read key set,
// the account's recent paying customers are offered to pick from.
function StripeField({ form, setForm, bad, err, stripe }) {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!stripe?.configured) return;
    fetch('/api/earnings/stripe-customers', { cache: 'no-store' }).then((r) => r.json()).then((j) => setList(j.customers || [])).catch(() => {});
  }, [stripe?.configured]);
  if (!stripe?.ready) return null;
  return (
    <Field label="Stripe customer (optional)" help={stripe.configured ? 'Linked → every payment this customer makes in Stripe is added here by itself, and the entry shows Paid while the month is covered.' : 'Stripe isn’t connected yet (STRIPE_REVENUE_KEY). You can still save the link; payments start coming in once it is.'}>
      <input className={inputCls} style={bad('stripe_customer')} value={form.stripe_customer} onChange={(e) => setForm((f) => ({ ...f, stripe_customer: e.target.value.trim() }))} placeholder="cus_… or billing@company.com" list="earn-stripe-list" />
      <datalist id="earn-stripe-list">{list.map((c) => <option key={c.ref} value={c.ref}>{[c.name, c.email, `${c.currency} ${c.last_amount}`, c.last_date].filter(Boolean).join(' · ')}</option>)}</datalist>
      {err('stripe_customer')}
    </Field>
  );
}

function ItemForm({ form, setForm, errors, ads, busy, isNew, onSave, onCancel, stripe }) {
  const set = (k) => (e) => { const val = e.target.value; setForm((f) => ({ ...f, [k]: val })); };
  const bad = (k) => (errors.includes(k) ? { borderColor: T.danger, boxShadow: `0 0 0 1px ${T.danger}` } : undefined);
  const err = (k) => (errors.includes(k) ? <span className="block text-[12px] mt-1" style={{ color: T.danger }}>{ERR[k]}</span> : null);
  const pickAd = (id) => setForm((f) => {
    const ad = ads.find((a) => a.id === id);
    if (!ad) return { ...f, ad_campaign_id: id };
    return { ...f, ad_campaign_id: id, customer: f.customer.trim() ? f.customer : (ad.advertiser || ''), product_type: isNew && f.product_type !== '__custom' ? 'Partner ad' : f.product_type };
  });
  const advertisers = [...new Set(ads.map((a) => a.advertiser).filter(Boolean))];
  return (
    <section className="rounded-[14px] bg-white" style={{ ...CARD, outline: `2px solid ${T.primary}` }} data-testid="earn-form">
      <div className="px-5 py-3 border-b" style={{ borderColor: T.borderLight }}>
        <h3 className="text-[14px] font-bold" style={{ color: T.textPrimary }}>{isNew ? 'Add revenue' : 'Edit revenue'}</h3>
        <p className="text-[12px] mt-0.5" style={{ color: T.textSecondary }}>For money that doesn’t come through card checkout: partner ads, developer packages, bulk portfolios, Pro subscriptions, anything else. Card payments for featured and paid listings are added automatically.</p>
      </div>
      <div className="p-5 grid gap-4 md:grid-cols-2">
        <Field label="Customer / advertiser">
          <input className={inputCls} style={bad('customer')} value={form.customer} onChange={set('customer')} list="earn-advertisers" placeholder="Company or person who pays" maxLength={200} />
          <datalist id="earn-advertisers">{advertisers.map((a) => <option key={a} value={a} />)}</datalist>
          {err('customer')}
        </Field>
        <Field label="Linked ad (optional)" help={ads.length ? 'The partner’s ad in Ads → Settings, this country.' : 'No ads in this country.'}>
          <select className={inputCls} style={bad('ad_campaign_id')} value={form.ad_campaign_id} onChange={(e) => pickAd(e.target.value)} disabled={!ads.length}>
            <option value="">No linked ad</option>
            {ads.map((a) => <option key={a.id} value={a.id}>{a.advertiser} — {a.name}{a.status && a.status !== 'active' ? ` (${a.status})` : ''}</option>)}
          </select>
          {err('ad_campaign_id')}
        </Field>
        <StripeField form={form} setForm={setForm} bad={bad} err={err} stripe={stripe} />
        <Field label="Product type">
          <select className={inputCls} style={bad('product_type')} value={form.product_type} onChange={set('product_type')}>
            {PRODUCT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            <option value="__custom">Custom type…</option>
          </select>
          {form.product_type === '__custom' && <input className={`${inputCls} mt-2`} style={bad('product_type')} value={form.custom_type} onChange={set('custom_type')} placeholder="e.g. Photo shoot" maxLength={60} />}
          {err('product_type')}
        </Field>
        <Field label="Package (optional)" help="e.g. Sidebar + mobile, Gold, 300 listings">
          <input className={inputCls} value={form.package} onChange={set('package')} maxLength={120} />
        </Field>
        <Field label="Amount (US$)" help={form.billing === 'monthly' ? 'Per month.' : 'Once.'}>
          <input className={inputCls} style={bad('amount_usd')} value={form.amount_usd} onChange={set('amount_usd')} inputMode="decimal" placeholder="0.00" />
          {err('amount_usd')}
        </Field>
        <div>
          <span className="block text-[12.5px] font-semibold mb-1" style={{ color: T.textPrimary }}>Billing</span>
          <div className="flex flex-wrap gap-5 py-2.5">
            {[['monthly', 'Recurring (monthly)'], ['one_time', 'One-time']].map(([val, l]) => (
              <label key={val} className="flex items-center gap-2 text-[13px] cursor-pointer" style={{ color: T.textBody }}>
                <input type="radio" name="earn-billing" checked={form.billing === val} onChange={() => setForm((f) => ({ ...f, billing: val }))} />{l}
              </label>
            ))}
          </div>
          {err('billing')}
        </div>
        <Field label="Start date">
          <input type="date" className={inputCls} style={bad('start_date')} value={form.start_date} onChange={set('start_date')} />
          {err('start_date')}
        </Field>
        <Field label={form.billing === 'monthly' ? 'Renewal / end date (optional)' : 'End date (optional)'}
          help={form.billing === 'monthly' ? 'Blank = runs until changed. Months count up to (not including) this date; a pending entry turns overdue after it.' : 'e.g. when a package’s exposure ends.'}>
          <input type="date" className={inputCls} style={bad('end_date')} value={form.end_date} onChange={set('end_date')} min={form.start_date || undefined} />
          {err('end_date')}
        </Field>
        <Field label="Payment status" help="Pending past its due date shows as Overdue automatically.">
          <select className={inputCls} style={bad('status')} value={form.status} onChange={set('status')}>
            {ITEM_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          {err('status')}
        </Field>
        <Field label="Notes (optional)">
          <textarea className={inputCls} rows={2} value={form.notes} onChange={set('notes')} maxLength={2000} placeholder="Invoice number, how they paid…" />
        </Field>
      </div>
      <div className="px-5 pb-5 flex gap-2">
        <button type="button" className={btnPrimary} onClick={onSave} disabled={busy} data-testid="earn-save">{busy ? 'Saving…' : isNew ? 'Add revenue' : 'Save changes'}</button>
        <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={onCancel} disabled={busy}>Close</button>
      </div>
    </section>
  );
}

async function call(url, method, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.data = j; throw e; }
  return j;
}

export default function EarningsPage() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [period, setPeriod] = useState('12m');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [type, setType] = useState('all');
  const [status, setStatus] = useState('visible');
  const [source, setSource] = useState('all');
  const [q, setQ] = useState('');
  const [pageN, setPageN] = useState(0);
  const [editing, setEditing] = useState(null);   // null | 'new' | row id
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const { dialog, confirm } = useDialog();

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/earnings', { cache: 'no-store' }).then((r) => r.json());
      if (j.error) setErr(j.error); else { setErr(''); setData(j); }
    } catch (e) { setErr(String(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPageN(0); }, [period, custom, type, status, source, q]);

  const v = useMemo(() => {
    if (!data) return null;
    const now = new Date();
    const range = periodRange(period, now, custom);
    const base = filterLedger(data.rows, { type, source });           // product type + source narrow the money too
    const prev = previousRange(range);
    return {
      t: totals(base, range, now), p: prev ? totals(base, prev, now) : null,
      sources: revenueSources(data.rows, data.ads || [], range, now).map((x) => ({ ...x, perAd: x.key === 'ads' })),
      months: monthSeries(base, range, now),
      list: filterLedger(base, { ...range, status, q }),
      types: typeOrder([...PRODUCT_TYPES, ...data.rows.map((r) => r.product_type)]),
    };
  }, [data, period, custom, type, status, source, q]);

  if (err && !data) return <Banner>Could not load earnings: {err}</Banner>;
  if (!v) return <div className="text-[13px]" style={{ color: T.textMuted }}>Loading earnings…</div>;
  const { t, p } = v;
  const PER = 25;
  const pages = Math.max(1, Math.ceil(v.list.length / PER));
  const shown = v.list.slice(pageN * PER, pageN * PER + PER);
  const country = COUNTRY_NAME[data.country] || String(data.country || '').toUpperCase();
  const canWrite = !!data.canEdit && !!data.manualReady;
  const typeTotal = Object.values(t.byType).reduce((s, x) => s + x, 0);

  const download = () => {
    const blob = new Blob([toCsv(v.list)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `casa-libre-revenue-${data.country}-${period}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const open = (row) => {
    setEditing(row ? row.id : 'new');
    setForm(row ? toForm(row) : { ...EMPTY, start_date: todayStr() });
    setErrors([]);
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 30);
  };
  // from the sources table: a new entry with the source (and, for an ad, the company) filled in
  const openWith = (prefill) => {
    setEditing('new');
    setForm({ ...EMPTY, start_date: todayStr(), ...prefill });
    setErrors([]);
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 30);
  };
  const close = () => { setEditing(null); setErrors([]); };
  const syncNow = async () => {
    setBusy('sync');
    try {
      const j = await fetch('/api/earnings/stripe-sync', { method: 'POST' }).then((r) => r.json());
      if (j.error) show(`Stripe: ${j.error}`, 'error');
      else show(j.added ? `Stripe: ${j.added} new payment${j.added === 1 ? '' : 's'} added.` : j.errors?.length ? `Stripe: ${j.errors[0]}` : 'Stripe: up to date.', j.errors?.length ? 'error' : undefined);
      await load();
    } finally { setBusy(false); }
  };
  const save = async () => {
    const body = fromForm(form);
    if (!data.stripe?.ready) delete body.stripe_customer;   // migration 019 not run in this country
    const local = validateItem(body).errors;
    if (local.length) { setErrors(local); show('Check the highlighted fields.', 'error'); return; }
    setBusy(true);
    try {
      if (editing === 'new') await call('/api/earnings/items', 'POST', body);
      else await call(`/api/earnings/items/${editing}`, 'PATCH', body);
      show(editing === 'new' ? 'Revenue added.' : 'Saved.');
      close(); load();
    } catch (e) {
      setErrors(e.data?.errors || []);
      show(e.data?.errors?.length ? 'Check the highlighted fields.' : e.message === 'migration_pending' ? `Run ${MIGRATION_FILE} first.` : `Could not save: ${e.message}`, 'error');
    } finally { setBusy(false); }
  };
  const cancelItem = async (r) => {
    if (!(await confirm({ title: `Cancel “${r.customer}”?`, message: 'It stays in the list as Cancelled and stops counting as revenue or as owed. To keep months already paid, use Edit instead: set the end date and leave it Paid.', confirmLabel: 'Cancel entry', tone: 'danger' }))) return;
    try { await call(`/api/earnings/items/${r.id}`, 'PATCH', { status: 'cancelled' }); show('Cancelled.'); load(); } catch (e) { show(`Failed: ${e.message}`, 'error'); }
  };
  const deleteItem = async (r) => {
    if (!(await confirm({ title: `Delete “${r.customer}”?`, message: 'It is removed from Earnings for good. Use Cancel to keep a record.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    try { await call(`/api/earnings/items/${r.id}`, 'DELETE'); show('Deleted.'); if (editing === r.id) close(); load(); } catch (e) { show(`Failed: ${e.message}`, 'error'); }
  };

  return (
    <div className="space-y-6" data-testid="earnings-page">
      <PageHeader title="Earnings"
        sub={`${country} — every paid product in one place: featured and paid listings (card payments), partner ads, developer packages, subscriptions. In US$; switch country at the top to see another.`}
        action={<div className="flex items-center gap-2"><RulesTip />{canWrite && data.stripe?.ready && data.stripe?.configured ? <button type="button" className={btnSecondary} onClick={syncNow} disabled={busy} data-testid="earn-stripe-sync">{busy === 'sync' ? 'Syncing…' : 'Sync with Stripe'}</button> : null}{canWrite && !editing ? <button type="button" className={btnPrimary} onClick={() => open(null)} data-testid="earn-add">+ Add revenue</button> : null}</div>} />

      {err ? <Banner>{err}</Banner> : null}
      {data.manualReady && data.stripe && (!data.stripe.ready || !data.stripe.configured) ? (
        <Banner tone="warning">
          <b>Stripe isn’t connected for {country} yet.</b>{' '}
          {!data.stripe.ready ? <>Run <span className="font-mono">{data.stripe.migration}</span> on this country’s database. </> : null}
          {!data.stripe.configured ? <>Add a read-only Stripe key as <span className="font-mono">STRIPE_REVENUE_KEY</span> in the admin’s settings. </> : null}
          Then link a partner (Edit → Stripe customer) and their payments are added by themselves.
        </Banner>
      ) : null}
      {data.stripe?.errors?.length ? <Banner>Stripe: {data.stripe.errors[0]}</Banner> : null}
      {!data.manualReady ? (
        <Banner tone="warning">
          <b>Manual revenue isn’t set up in {country} yet.</b> Run <span className="font-mono">{MIGRATION_FILE}</span> (admin repo) on this country’s database in the AiroBase SQL editor, then reload.
          Until then this page shows the automatic card payments only (featured and paid listings); partner ads, developer packages and subscriptions can’t be added.
        </Banner>
      ) : null}

      {editing ? <ItemForm form={form} setForm={setForm} errors={errors} ads={data.ads || []} busy={busy} isNew={editing === 'new'} onSave={save} onCancel={close} stripe={data.stripe} /> : null}

      {/* Every revenue source, on top (owner 2026-12-05) */}
      <Sources sources={v.sources} periodLabel={(PERIODS.find(([k]) => k === period) || [null, 'the period'])[1]} />

      {/* Filters */}
      <div className="rounded-[14px] p-4 flex flex-wrap items-center gap-2" style={CARD} data-testid="earn-filters">
        <Select value={period} onChange={setPeriod} options={PERIODS} testid="f-period" />
        {period === 'custom' && (
          <>
            <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="text-[13px] px-3 py-1.5 rounded-full border" style={{ borderColor: T.borderLight }} />
            <span className="text-[12px]" style={{ color: T.textMuted }}>to</span>
            <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="text-[13px] px-3 py-1.5 rounded-full border" style={{ borderColor: T.borderLight }} />
          </>
        )}
        <Select value={type} onChange={setType} options={[['all', 'All product types'], ...v.types.map((x) => [x, x])]} testid="f-type" />
        <Select value={source} onChange={setSource} options={[['all', 'Automatic + manual'], ['auto', 'Automatic (card payments)'], ['manual', 'Added by admin']]} testid="f-source" />
        <Select value={status} onChange={setStatus} options={STATUS_FILTERS} testid="f-status" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer, package, listing…" className="text-[13px] px-3 py-2 rounded-full border outline-none w-[230px]" style={{ borderColor: T.borderLight }} data-testid="f-search" />
        <span className="ml-auto"><Pill tone="ink">{country}</Pill></span>
      </div>

      {/* KPIs */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <Kpi testid="k-revenue" label="Total revenue" value={usd(t.revenue)} delta={p ? change(t.revenue, p.revenue) : null}
          hint={p ? 'vs previous period' : `${t.payments} paid · ${t.customers} customer${t.customers === 1 ? '' : 's'}`} />
        <Kpi testid="k-outstanding" label="Outstanding" value={usd(t.outstanding.amount)} tone={t.outstanding.overdue ? T.warning : undefined}
          hint={t.outstanding.count ? `${t.outstanding.count - t.outstanding.overdue} pending · ${t.outstanding.overdue} overdue (owed now)` : 'nothing owed'} />
        <Kpi testid="k-mrr" label="Monthly recurring" value={usd(t.mrr)} hint="paid monthly entries running today" />
        <Kpi testid="k-failed" label="Failed / abandoned" value={`${t.failed} / ${t.abandoned}`} hint="card checkouts in the period (not revenue)" />
      </div>

      {/* Month by month + by product type */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-[14px] p-5 lg:col-span-2" style={CARD}>
          <div className="text-[15px] font-bold" style={{ color: T.textPrimary }}>Revenue by month</div>
          <div className="text-[12px] mb-4" style={{ color: T.textSecondary }}>Paid revenue, stacked by product type. Monthly entries count in every month they’re billed.</div>
          <MonthChart data={v.months} />
        </div>
        <div className="rounded-[14px] p-5 space-y-3" style={CARD} data-testid="earn-by-type">
          <div className="text-[15px] font-bold" style={{ color: T.textPrimary }}>By product type</div>
          {typeTotal === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>No paid revenue in this period.</p>
            : Object.entries(t.byType).map(([name, val]) => <Bar key={name} name={name} value={val} total={typeTotal} shade={colorOf(name)} />)}
          <p className="text-[11.5px] leading-snug pt-2 border-t" style={{ color: T.textMuted, borderColor: T.borderLight }}>Featured listing = Verified, Home page and renewals. Paid listing = extra listings past the free ones and 30-day extensions. Everything else is added by hand.</p>
        </div>
      </div>

      <SourceDetails sources={v.sources} canWrite={canWrite} onAdd={openWith} />

      {/* Ledger */}
      <div className="rounded-[14px] p-5" style={CARD} data-testid="earn-ledger">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="text-[15px] font-bold mr-auto" style={{ color: T.textPrimary }}>All revenue <span className="text-[12px] font-normal" style={{ color: T.textMuted }}>({v.list.length})</span></div>
          {v.list.some(isOwed) && status !== 'owed' ? <button type="button" className="text-[12px] underline" style={{ color: T.textSecondary }} onClick={() => setStatus('owed')}>Only pending + overdue</button> : null}
          <button onClick={download} className="text-[12.5px] font-semibold px-3.5 py-1.5 rounded-full border" style={{ borderColor: T.textPrimary }} data-testid="earn-csv">Export CSV</button>
        </div>
        {shown.length === 0 ? <p className="text-[13px]" style={{ color: T.textMuted }}>Nothing matches these filters.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" style={{ minWidth: 980 }}>
              <thead><tr className="text-left" style={{ color: T.textMuted }}>
                <th className="py-2 pr-3 font-medium">Customer / advertiser</th><th className="py-2 pr-3 font-medium">Product / package</th>
                <th className="py-2 pr-3 font-medium text-right">Amount</th><th className="py-2 pr-3 font-medium">Billing</th>
                <th className="py-2 pr-3 font-medium">Start</th><th className="py-2 pr-3 font-medium">Renewal / end</th>
                <th className="py-2 pr-3 font-medium">Status</th><th className="py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={`${r.source}${r.id}`} className="border-t align-top" style={{ borderColor: T.borderLight, background: editing === r.id ? T.bgSurface : undefined }} data-testid="earn-row">
                    <td className="py-2 pr-3 max-w-[220px]">
                      <div className="truncate font-medium" style={{ color: T.textPrimary }}>{r.customer}</div>
                      <div className="text-[10.5px] truncate" style={{ color: T.textMuted }}>{r.source === 'auto' ? `Card payment${r.email && r.email !== r.customer ? ` · ${r.email}` : ''}` : r.stripe_ref ? 'Stripe payment · added automatically' : `Added by admin${r.created_by ? ` · ${r.created_by}` : ''}${r.stripe_customer ? ' · linked to Stripe' : ''}`}</div>
                    </td>
                    <td className="py-2 pr-3 max-w-[260px]">
                      <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm shrink-0" style={{ background: colorOf(r.product_type) }} />{r.product_type}</span>
                      {r.package && <span style={{ color: T.textSecondary }}> · {r.package}</span>}
                      {(r.listing || r.ad || r.notes) && <div className="text-[10.5px] truncate" style={{ color: T.textMuted }} title={r.notes || ''}>{[r.listing, r.ad && `Ad: ${r.ad}`, r.notes].filter(Boolean).join(' · ')}</div>}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums font-semibold whitespace-nowrap">{usd(r.amount_usd)}{r.billing === 'monthly' && <span className="font-normal" style={{ color: T.textMuted }}> /mo</span>}</td>
                    <td className="py-2 pr-3">{r.billing === 'monthly' ? <Pill tone="info">{BILLING_LABEL.monthly}</Pill> : <span className="text-[12px]" style={{ color: T.textSecondary }}>{BILLING_LABEL.one_time}</span>}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(r.start)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap" style={{ color: r.end || nextRenewal(r) ? T.textBody : T.textMuted }}>{r.end ? fmtDay(r.end) : nextRenewal(r) ? `Renews ${fmtDay(nextRenewal(r))}` : '—'}</td>
                    <td className="py-2 pr-3">
                      <span title={r.failure || (r.status === 'overdue' ? 'Pending and past its due date' : r.status === 'abandoned' ? 'Checkout opened but not finished within 24 hours' : '')}>
                        <Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}{r.status === 'failed' && r.failure ? ` · ${r.failure}` : ''}</Pill>
                      </span>
                      {r.card && <div className="text-[10.5px] mt-1" style={{ color: T.textMuted }}>{r.card}</div>}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      {r.source === 'manual' && canWrite && !r.stripe_ref ? (
                        <span className="inline-flex gap-1.5">
                          <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => open(r)}>Edit</button>
                          {r.status !== 'cancelled' && <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => cancelItem(r)}>Cancel</button>}
                          <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => deleteItem(r)}>Delete</button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-end gap-2 mt-3 text-[12.5px]">
            <button disabled={pageN === 0} onClick={() => setPageN((n) => n - 1)} className="px-3 py-1 rounded-full border disabled:opacity-40" style={{ borderColor: T.borderLight }}>Previous</button>
            <span style={{ color: T.textMuted }}>{pageN + 1} / {pages}</span>
            <button disabled={pageN >= pages - 1} onClick={() => setPageN((n) => n + 1)} className="px-3 py-1 rounded-full border disabled:opacity-40" style={{ borderColor: T.borderLight }}>Next</button>
          </div>
        )}
      </div>
      <Toast toast={toast} />
      {dialog}
    </div>
  );
}
