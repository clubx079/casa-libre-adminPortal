'use client';
// Earnings — ALL revenue of the country picked in the admin's country switcher, in one ledger:
//   automatic  card payments from `payments` (Featured listing: Verified / Home page / renewals;
//              Paid listing: extra listings past the free ones / 30-day extensions) + developer
//              plans from dev_invoices (Developer package: brand, plan, term, coupon, discount,
//              card or bank, status, period, reason, Stripe invoice link)
//   manual   revenue_items added here (Partner ads like a cleaning company's monthly fee,
//              Developer packages, Bulk portfolios, Pro subscriptions, anything else — migration 018)
// Top: revenue for the period (vs the previous one), outstanding (pending + overdue), monthly
// recurring, failed / abandoned checkouts, month-by-month by product type, breakdown by type.
// Ledger: customer, product / package, amount, monthly or one-time, start, renewal / end, status;
// filters (period, type, status, source, search), CSV export. Read-only (owner 2026-12-06: no
// adding by hand here — the /api/earnings/items backend stays). A Stripe-linked plan (e.g. a
// partner's monthly fee) isn't listed itself: its Stripe payments are, with the plan's billing and
// next renewal. lib/earnings.js does the maths (rules in REVENUE_RULES, shown in the tooltip).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { T, CARD, PageHeader, Banner, Pill, btnSecondary, fmtDate } from '@/components/automations/ui';
import { useToast, Toast } from '@/components/ads/ui';
import {
  PRODUCT_TYPES, STATUS_LABEL, BILLING_LABEL, REVENUE_RULES, MIGRATION_FILE,
  periodRange, previousRange, totals, monthSeries, filterLedger, change, toCsv, chartType, typeOrder, isOwed, isStripePlan,
  revenueSources, nextRenewal,
} from '@/lib/earnings';

const usd = (n) => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
const usdShort = (n) => (n >= 1000 ? `US$${(n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K` : `US$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const COUNTRY_NAME = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
// Categorical slots in fixed order, one per product type (dataviz reference palette; validated:
// worst adjacent CVD ΔE 11.8). Custom types are stacked as 'Other'. Text never wears these colours.
const TYPE_COLOR = { 'Featured listing': '#257de0', 'Paid listing': '#f47230', 'Bulk portfolio': '#00b894', 'Partner ad': '#f2a600', 'Developer package': '#ee7fac', 'Pro subscription': '#008a17', Other: '#6a4ce2' };
const colorOf = (t) => TYPE_COLOR[chartType(t)];
const PERIODS = [['12m', 'Last 12 months'], ['month', 'This month'], ['last_month', 'Last month'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['year', 'This year'], ['all', 'All time'], ['custom', 'Custom dates']];
const STATUS_FILTERS = [['visible', 'All (hide abandoned)'], ['all', 'All statuses'], ['paid', 'Paid'], ['owed', 'Pending + overdue'], ['pending', 'Pending'], ['overdue', 'Overdue'], ['failed', 'Failed'], ['abandoned', 'Abandoned'], ['cancelled', 'Cancelled'], ['refunded', 'Refunded']];
const STATUS_TONE = { paid: 'success', pending: 'info', overdue: 'warning', failed: 'danger', abandoned: 'neutral', cancelled: 'neutral', refunded: 'warning' };
// A developer-plan invoice's status in its own words (void shows as Void, open as Open/Overdue).
const devStatusText = (r) => (r.origin === 'devpack' && r.invoice_status === 'void' ? 'Void' : r.origin === 'devpack' && r.status === 'pending' ? 'Open' : STATUS_LABEL[r.status]);
const monthLabel = (key, long = false) => {
  try { return new Date(`${key}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', ...(long ? { year: 'numeric' } : {}), timeZone: 'UTC' }); } catch { return key; }
};
// A 'YYYY-MM-DD' date is a calendar day (shown as is), a timestamp is shown in local time.
const fmtDay = (v) => {
  if (!v) return '—';
  if (String(v).length <= 10) return new Date(`${v}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return fmtDate(v);
};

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
function SourceDetails({ sources }) {
  const th = 'py-2 pr-3 font-medium';
  return (
    <div className="rounded-[14px] p-5" style={CARD} data-testid="earn-source-details">
      <div className="text-[15px] font-bold mb-3" style={{ color: T.textPrimary }}>Source details</div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]" style={{ minWidth: 900 }}>
          <thead><tr className="text-left" style={{ color: T.textMuted }}>
            <th className={th}>Source</th><th className={th}>Price</th><th className={th}>Billing</th><th className={th}>How it comes in</th>
            <th className={`${th} text-right`}>Sales</th><th className={`${th} text-right`}>Earned</th><th className={`${th} text-right`}>Owed</th>
          </tr></thead>
          <tbody>{sources.map((s) => <DetailRows key={s.key} s={s} />)}</tbody>
        </table>
      </div>
    </div>
  );
}
function DetailRows({ s }) {
  const muted = { color: T.textMuted };
  return (
    <>
      <tr id={`src-detail-${s.key}`} className="border-t align-top" style={{ borderColor: T.borderLight }}>
        <td className="py-2.5 pr-3">
          <div className="font-semibold" style={{ color: T.textPrimary }}>{s.label}</div>
          <div className="text-[10.5px] mt-0.5" style={muted}>{s.via === 'card' ? 'Automatic · card checkout' : s.via === 'auto' ? 'Automatic · developer accounts (+ added by admin)' : 'Added by admin'}</div>
        </td>
        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{s.perAd ? <span style={muted}>per company ↓</span> : s.price != null ? usd(s.price) : <span style={muted}>—</span>}</td>
        <td className="py-2.5 pr-3 whitespace-nowrap">{s.perAd ? <span style={muted}>per company ↓</span> : billingText(s.via === 'card' ? ['one_time'] : s.billings)}</td>
        <td className="py-2.5 pr-3 text-[12px] max-w-[340px]" style={{ color: T.textSecondary }}>{s.how}</td>
        <td className="py-2.5 pr-3 text-right tabular-nums">{s.sales}</td>
        <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">{usd(s.revenue)}</td>
        <td className="py-2.5 pr-3 text-right tabular-nums" style={{ color: s.owed ? T.warning : T.textMuted }}>{s.owed ? usd(s.owed) : '—'}</td>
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
            {l.status ? <><Pill tone={STATUS_TONE[l.status] || 'neutral'}>{STATUS_LABEL[l.status] || l.status}</Pill>{l.start ? <span className="ml-2">since {fmtDay(l.start)}{l.end ? ` · until ${fmtDay(l.end)}` : ''}</span> : null}</> : 'No fee recorded yet.'}
            {l.stripe ? <div className="text-[11px] mt-1" style={muted}>Stripe: {l.stripe}{l.last_paid ? ` · last payment ${fmtDay(l.last_paid)}` : ' · no payment yet'}{l.payments ? ` · ${l.payments} payment${l.payments === 1 ? '' : 's'}` : ''}</div> : null}
          </td>
          <td className="py-2 pr-3 text-right tabular-nums" style={muted}>{l.entries || '—'}</td>
          <td className="py-2 pr-3 text-right tabular-nums">{usd(l.revenue)}</td>
          <td className="py-2 pr-3 text-right tabular-nums" style={{ color: l.owed ? T.warning : T.textMuted }}>{l.owed ? usd(l.owed) : '—'}</td>
        </tr>
      )) : (
        <tr style={{ background: T.bgSurface }}><td colSpan={7} className="py-2 pl-5 text-[12px]" style={muted}>No partner ads in this country yet.</td></tr>
      ))}
    </>
  );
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
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();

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
      // a Stripe-linked plan isn't a payment — its Stripe payments are listed instead (owner 2026-12-06)
      list: filterLedger(base, { ...range, status, q }).filter((r) => !isStripePlan(r)),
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
  const canSync = !!data.canEdit && !!data.manualReady && !!data.stripe?.ready && !!data.stripe?.configured;
  // Stripe payment rows show their plan's billing, and the newest one its next renewal.
  const plans = new Map(data.rows.filter(isStripePlan).map((r) => [r.id, r]));
  const newest = new Map();
  for (const r of data.rows) if (r.parent_id && r.stripe_ref && plans.has(r.parent_id) && !(newest.get(r.parent_id)?.start >= r.start)) newest.set(r.parent_id, r);
  const planOf = (r) => (r.parent_id ? plans.get(r.parent_id) : null);
  const billingOf = (r) => planOf(r)?.billing || r.billing;
  const renewOf = (r) => { const pl = planOf(r); return pl ? (newest.get(pl.id)?.id === r.id ? nextRenewal(pl) : null) : nextRenewal(r); };
  const typeTotal = Object.values(t.byType).reduce((s, x) => s + x, 0);

  const download = () => {
    const blob = new Blob([toCsv(v.list)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `casa-libre-revenue-${data.country}-${period}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const syncNow = async () => {
    setBusy('sync');
    try {
      const j = await fetch('/api/earnings/stripe-sync', { method: 'POST' }).then((r) => r.json());
      if (j.error) show(`Stripe: ${j.error}`, 'error');
      else show(j.added ? `Stripe: ${j.added} new payment${j.added === 1 ? '' : 's'} added.` : j.errors?.length ? `Stripe: ${j.errors[0]}` : 'Stripe: up to date.', j.errors?.length ? 'error' : undefined);
      await load();
    } finally { setBusy(false); }
  };
  return (
    <div className="space-y-6" data-testid="earnings-page">
      <PageHeader title="Earnings"
        sub={`${country} — every paid product in one place: featured and paid listings (card payments), partner ads, developer packages, subscriptions. In US$; switch country at the top to see another.`}
        action={<div className="flex items-center gap-2"><RulesTip />{canSync ? <button type="button" className={btnSecondary} onClick={syncNow} disabled={busy} data-testid="earn-stripe-sync">{busy === 'sync' ? 'Syncing…' : 'Sync with Stripe'}</button> : null}</div>} />

      {err ? <Banner>{err}</Banner> : null}
      {data.stripe?.errors?.length ? <Banner>Stripe: {data.stripe.errors[0]}</Banner> : null}
      {data.devpack?.error ? <Banner>Developer plans could not be read: {data.devpack.error}</Banner> : null}
      {!data.manualReady ? (
        <Banner tone="warning">
          <b>Manual revenue isn’t set up in {country} yet.</b> Run <span className="font-mono">{MIGRATION_FILE}</span> (admin repo) on this country’s database in the AiroBase SQL editor, then reload.
          Until then this page shows the automatic card payments only (featured and paid listings); partner ads, developer packages and subscriptions aren’t shown.
        </Banner>
      ) : null}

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
        <Select value={source} onChange={setSource} options={[['all', 'Automatic + manual'], ['auto', 'Automatic (card payments + developer plans)'], ['manual', 'Added by admin']]} testid="f-source" />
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
          <p className="text-[11.5px] leading-snug pt-2 border-t" style={{ color: T.textMuted, borderColor: T.borderLight }}>Featured listing = Verified, Home page and renewals. Paid listing = extra listings past the free ones and 30-day extensions. Developer package = developer plans from Developer accounts (card and bank transfer). Everything else is added by hand.</p>
        </div>
      </div>

      <SourceDetails sources={v.sources} />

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
                <th className="py-2 pr-3 font-medium">Status</th>
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={`${r.source}${r.id}`} className="border-t align-top" style={{ borderColor: T.borderLight }} data-testid="earn-row">
                    <td className="py-2 pr-3 max-w-[220px]">
                      <div className="truncate font-medium" style={{ color: T.textPrimary }}>{r.customer}</div>
                      <div className="text-[10.5px] truncate" style={{ color: T.textMuted }}>{r.origin === 'devpack' ? `Developer plan · ${r.payment_method === 'bank' ? 'bank transfer' : 'card'}${r.email ? ` · ${r.email}` : ''}` : r.source === 'auto' ? `Card payment${r.email && r.email !== r.customer ? ` · ${r.email}` : ''}` : r.stripe_ref ? 'Stripe payment · added automatically' : `Added by admin${r.created_by ? ` · ${r.created_by}` : ''}`}</div>
                    </td>
                    <td className="py-2 pr-3 max-w-[260px]">
                      <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm shrink-0" style={{ background: colorOf(r.product_type) }} />{r.product_type}</span>
                      {r.package && <span style={{ color: T.textSecondary }}> · {String(r.package).replace(/ — Stripe payment$/, '')}</span>}
                      {(r.listing || r.ad || r.notes) && <div className={`text-[10.5px] ${r.origin === 'devpack' ? 'whitespace-normal' : 'truncate'}`} style={{ color: T.textMuted }} title={r.notes || ''}>{[r.listing, r.ad && `Ad: ${r.ad}`, r.notes].filter(Boolean).join(' · ')}</div>}
                      {r.origin === 'devpack' && (r.link || r.pdf) ? (
                        <div className="text-[10.5px] flex gap-2">
                          {r.link ? <a href={r.link} target="_blank" rel="noreferrer" className="underline" style={{ color: T.textSecondary }}>Stripe invoice</a> : null}
                          {r.pdf ? <a href={r.pdf} target="_blank" rel="noreferrer" className="underline" style={{ color: T.textSecondary }}>PDF</a> : null}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums font-semibold whitespace-nowrap">{usd(r.amount_usd)}{r.billing === 'monthly' && <span className="font-normal" style={{ color: T.textMuted }}> /mo</span>}</td>
                    <td className="py-2 pr-3">{billingOf(r) === 'monthly' ? <Pill tone="info">{BILLING_LABEL.monthly}</Pill> : <span className="text-[12px]" style={{ color: T.textSecondary }}>{BILLING_LABEL.one_time}</span>}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(r.start)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap" style={{ color: r.end || renewOf(r) ? T.textBody : T.textMuted }}>{r.end ? fmtDay(r.end) : renewOf(r) ? `Renews ${fmtDay(renewOf(r))}` : '—'}</td>
                    <td className="py-2 pr-3">
                      <span title={r.failure || (r.status === 'overdue' ? 'Pending and past its due date' : r.status === 'abandoned' ? 'Checkout opened but not finished within 24 hours' : '')}>
                        <Pill tone={STATUS_TONE[r.status]}>{devStatusText(r)}{r.status === 'failed' && r.failure ? ` · ${r.failure}` : ''}</Pill>
                      </span>
                      {r.card && <div className="text-[10.5px] mt-1" style={{ color: T.textMuted }}>{r.card}</div>}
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
    </div>
  );
}
