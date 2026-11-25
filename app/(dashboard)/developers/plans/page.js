'use client';
// Developer packages → Plans, prices & coupons. Plan limits and prices, add-on prices, prepay
// discounts and coupons. Prices are config: once connected, changing them here needs no deploy.
// Phase 1 UI preview: sample data from lib/devPackagesMock.js, Save only updates this page.
import { useState } from 'react';
import { T, CARD, PageHeader, Pill, inputCls, btnPrimary, btnSecondary } from '@/components/automations/ui';
import { PLANS, ADDONS, PREPAY, COUPONS, COUNTRY_CODES, COUNTRY_NAMES, fmtUsd } from '@/lib/devPackagesMock';
import { SampleNote, DevNav, useToast, Toast, TableBox, Field } from '@/components/developers/ui';

const cellInput = 'w-[92px] px-2 py-1.5 rounded-[8px] border border-ink/20 bg-white text-[13px] tabular-nums outline-none focus:border-ink/60';
const num = (v) => (v === '' ? '' : Number(v));

const PLAN_COLS = [
  ['priceUsd', 'Price US$/month'], ['minMonths', 'Min. months'], ['maxProjects', 'Max projects'], ['maxUnitsPerProject', 'Max units / project'],
  ['maxWhatsapp', 'Max WhatsApp numbers'], ['zonesPerProject', 'Zones / project'], ['pushPerMonth', 'Push / month'], ['adSpendIncludedUsd', 'Ad spend incl. US$'],
];

function Box({ title, sub, aside, children }) {
  return (
    <section className="rounded-[14px] bg-white" style={CARD}>
      <div className="px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2" style={{ borderColor: T.borderLight }}>
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold" style={{ color: T.textPrimary }}>{title}</h2>
          {sub ? <p className="text-[12px] mt-0.5" style={{ color: T.textSecondary }}>{sub}</p> : null}
        </div>
        {aside}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function DeveloperPlansPage() {
  const [plans, setPlans] = useState(PLANS);
  const [savedPlans, setSavedPlans] = useState(PLANS);
  const [addons, setAddons] = useState(ADDONS);
  const [prepay, setPrepay] = useState(PREPAY);
  const [coupons, setCoupons] = useState(COUPONS);
  const [newCoupon, setNewCoupon] = useState(null);
  const [toast, show] = useToast();

  const plansDirty = JSON.stringify(plans) !== JSON.stringify(savedPlans);
  const setPlan = (code, key, value) => setPlans((list) => list.map((p) => (p.code === code ? { ...p, [key]: value } : p)));
  function savePlans() {
    const bad = plans.find((p) => PLAN_COLS.some(([k]) => p[k] === '' || Number(p[k]) < 0));
    if (bad) { show(`Fill every number for ${bad.name}.`, 'error'); return; }
    setSavedPlans(plans);
    show('Saved — plan prices and limits updated.');
  }

  function addCoupon() {
    const code = String(newCoupon.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!code) { show('Give the coupon a code.', 'error'); return; }
    if (coupons.some((c) => c.code === code)) { show(`${code} already exists.`, 'error'); return; }
    const pct = Number(newCoupon.pctOff);
    if (!(pct > 0 && pct <= 100)) { show('% off must be between 1 and 100.', 'error'); return; }
    setCoupons((list) => [...list, {
      code, label: newCoupon.label || code, pctOff: pct, months: Number(newCoupon.months) || 1, minTermMonths: Number(newCoupon.minTermMonths) || 1,
      maxPerCountry: Number(newCoupon.maxPerCountry) || 10, locksPriceMonths: 0, badgeMonths: 0, active: true,
      redemptions: Object.fromEntries(COUNTRY_CODES.map((c) => [c, 0])), note: '',
    }]);
    setNewCoupon(null);
    show(`Coupon ${code} created.`);
  }

  const fundador = coupons.find((c) => c.code === 'FUNDADOR');

  return (
    <div className="space-y-5">
      <PageHeader title="Plans, prices & coupons" sub="What developers pay and what each plan includes." />
      <SampleNote />
      <DevNav />

      {/* plans */}
      <Box title="Plans" sub="Prices are config, changed here without a deploy."
        aside={(
          <div className="flex items-center gap-2">
            {plansDirty ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => setPlans(savedPlans)}>Discard</button> : null}
            <button type="button" className={btnPrimary} onClick={savePlans} disabled={!plansDirty}>Save</button>
          </div>
        )}>
        <div className="overflow-x-auto cl-scroll -mx-5 px-5">
          <table className="w-full text-[13px]" style={{ minWidth: 1180 }}>
            <thead>
              <tr className="text-left" style={{ color: T.textMuted }}>
                <th className="py-2 pr-3 font-medium text-[11px] uppercase tracking-wider">Plan</th>
                {PLAN_COLS.map(([k, l]) => <th key={k} className="py-2 pr-3 font-medium text-[11px] uppercase tracking-wider">{l}</th>)}
                <th className="py-2 pr-3 font-medium text-[11px] uppercase tracking-wider">Carousel incl.</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.code} className="border-t align-middle" style={{ borderColor: T.borderLight, opacity: p.phase > 1 ? 0.75 : 1 }}>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span className="font-semibold" style={{ color: T.textPrimary }}>{p.name}</span>
                    <span className="ml-2">{p.phase > 1 ? <Pill tone="neutral">Phase 2</Pill> : <Pill tone="success">Phase 1</Pill>}</span>
                    <span className="block text-[11.5px] mt-0.5" style={{ color: T.textMuted }}>{p.minMonths > 1 ? `${p.minMonths}-month minimum` : 'Month to month'} · {fmtUsd(p.priceUsd)}/mo</span>
                  </td>
                  {PLAN_COLS.map(([k]) => (
                    <td key={k} className="py-2.5 pr-3">
                      <input type="number" min="0" className={cellInput} value={p[k]} onChange={(e) => setPlan(p.code, k, num(e.target.value))} aria-label={`${p.name} ${k}`} />
                    </td>
                  ))}
                  <td className="py-2.5 pr-3">
                    <label className="inline-flex items-center gap-2 text-[12.5px]" style={{ color: T.textBody }}>
                      <input type="checkbox" checked={!!p.includesCarousel} onChange={(e) => setPlan(p.code, 'includesCarousel', e.target.checked)} />
                      {p.includesCarousel ? 'Yes' : 'No'}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Box>

      <div className="grid gap-5 grid-cols-1 xl:grid-cols-2">
        {/* add-ons */}
        <Box title="Add-on prices" sub="Sold on top of any plan."
          aside={<button type="button" className={btnPrimary} onClick={() => show('Saved — add-on prices updated.')}>Save</button>}>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" style={{ minWidth: 420 }}>
              <thead><tr className="text-left" style={{ color: T.textMuted }}><th className="py-2 pr-3 font-medium">Add-on</th><th className="py-2 pr-3 font-medium">Price</th><th className="py-2 font-medium">Unit</th></tr></thead>
              <tbody>
                {addons.map((a) => (
                  <tr key={a.code} className="border-t" style={{ borderColor: T.borderLight }}>
                    <td className="py-2 pr-3 font-medium" style={{ color: T.textPrimary }}>{a.label}</td>
                    <td className="py-2 pr-3">
                      <div className="inline-flex items-center gap-1.5">
                        {a.pct != null ? null : <span className="text-[12px]" style={{ color: T.textMuted }}>US$</span>}
                        <input type="number" min="0" className={cellInput} value={a.pct != null ? a.pct : a.priceUsd}
                          onChange={(e) => setAddons((list) => list.map((x) => (x.code === a.code ? { ...x, [a.pct != null ? 'pct' : 'priceUsd']: num(e.target.value) } : x)))} aria-label={`${a.label} price`} />
                        {a.pct != null ? <span className="text-[12px]" style={{ color: T.textMuted }}>%</span> : null}
                      </div>
                    </td>
                    <td className="py-2 text-[12.5px]" style={{ color: T.textSecondary }}>{a.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Box>

        {/* prepay */}
        <Box title="Prepay discounts" sub="Pay several months up front and get a lower price."
          aside={<button type="button" className={btnPrimary} onClick={() => show('Saved — prepay discounts updated.')}>Save</button>}>
          <div className="space-y-3">
            {prepay.map((r, i) => {
              const sample = Math.round(399 * r.months * (1 - (Number(r.discountPct) || 0) / 100) * 100) / 100;
              return (
                <div key={i} className="flex flex-wrap items-center gap-3 text-[13px]" style={{ color: T.textBody }}>
                  <input type="number" min="1" className={cellInput} value={r.months} onChange={(e) => setPrepay((l) => l.map((x, j) => (j === i ? { ...x, months: num(e.target.value) } : x)))} aria-label="Months" />
                  <span>months prepaid →</span>
                  <input type="number" min="0" max="100" className={cellInput} value={r.discountPct} onChange={(e) => setPrepay((l) => l.map((x, j) => (j === i ? { ...x, discountPct: num(e.target.value) } : x)))} aria-label="Discount %" />
                  <span>% off</span>
                  <span className="text-[12px]" style={{ color: T.textMuted }}>e.g. Destacado: {fmtUsd(sample)} for {r.months || 0} months</span>
                </div>
              );
            })}
          </div>
        </Box>
      </div>

      {/* coupons */}
      <Box title="Coupons" sub={fundador ? `Founding spots left: ${COUNTRY_CODES.map((c) => `${c.toUpperCase()} ${fundador.maxPerCountry - (fundador.redemptions[c] || 0)} of ${fundador.maxPerCountry}`).join(' · ')}` : null}
        aside={<button type="button" className={btnPrimary} onClick={() => setNewCoupon({ code: '', label: '', pctOff: 20, months: 1, minTermMonths: 3, maxPerCountry: 10 })} disabled={!!newCoupon}>New coupon</button>}>
        {newCoupon ? (
          <div className="p-4 mb-5 rounded-[12px] space-y-3" style={{ ...CARD, background: T.bgSurface }}>
            <div className="text-[14px] font-bold" style={{ color: T.textPrimary }}>New coupon</div>
            <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
              <Field label="Code"><input className={`${inputCls} uppercase font-mono`} value={newCoupon.code} onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value })} placeholder="LAUNCH25" /></Field>
              <Field label="Name"><input className={inputCls} value={newCoupon.label} onChange={(e) => setNewCoupon({ ...newCoupon, label: e.target.value })} placeholder="Shown to the team" /></Field>
              <Field label="% off"><input type="number" min="1" max="100" className={inputCls} value={newCoupon.pctOff} onChange={(e) => setNewCoupon({ ...newCoupon, pctOff: e.target.value })} /></Field>
              <Field label="For months"><input type="number" min="1" className={inputCls} value={newCoupon.months} onChange={(e) => setNewCoupon({ ...newCoupon, months: e.target.value })} /></Field>
              <Field label="Min. term (months)"><input type="number" min="1" className={inputCls} value={newCoupon.minTermMonths} onChange={(e) => setNewCoupon({ ...newCoupon, minTermMonths: e.target.value })} /></Field>
              <Field label="Max per country"><input type="number" min="1" className={inputCls} value={newCoupon.maxPerCountry} onChange={(e) => setNewCoupon({ ...newCoupon, maxPerCountry: e.target.value })} /></Field>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => setNewCoupon(null)}>Cancel</button>
              <button type="button" className={btnPrimary} onClick={addCoupon}>Create coupon</button>
            </div>
          </div>
        ) : null}

        <TableBox head={['Code', '% off', 'Months', 'Min. term', 'Max / country', 'Redemptions per country', 'Status']} minWidth={900}>
          {coupons.map((c) => (
            <tr key={c.code} className="border-b align-top" style={{ borderColor: T.borderLight }}>
              <td className="px-4 py-3 max-w-[260px]">
                <span className="font-mono text-[13px] font-semibold" style={{ color: T.textPrimary }}>{c.code}</span>
                <span className="block text-[11.5px]" style={{ color: T.textMuted }}>{c.label}</span>
                {c.note ? <span className="block text-[11.5px] mt-0.5" style={{ color: T.textSecondary }}>{c.note}</span> : null}
              </td>
              <td className="px-4 py-3 text-[13px] tabular-nums">{c.pctOff}%</td>
              <td className="px-4 py-3 text-[13px] tabular-nums">{c.months}</td>
              <td className="px-4 py-3 text-[13px] whitespace-nowrap">{c.minTermMonths} months</td>
              <td className="px-4 py-3 text-[13px] tabular-nums">{c.maxPerCountry}</td>
              <td className="px-4 py-3">
                <div className="space-y-1 min-w-[220px]">
                  {COUNTRY_CODES.map((cc) => {
                    const used = c.redemptions[cc] || 0;
                    return (
                      <div key={cc} className="flex items-center gap-2 text-[11.5px]" title={COUNTRY_NAMES[cc]}>
                        <span className="w-6 font-mono uppercase" style={{ color: T.textSecondary }}>{cc}</span>
                        <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: T.bgSurface, border: `1px solid ${T.borderLight}` }}>
                          <div className="h-full rounded-full" style={{ width: `${Math.min(100, (used / c.maxPerCountry) * 100)}%`, background: T.primary }} />
                        </div>
                        <span className="w-12 text-right tabular-nums" style={{ color: T.textBody }}>{used} / {c.maxPerCountry}</span>
                      </div>
                    );
                  })}
                </div>
              </td>
              <td className="px-4 py-3">
                <button type="button" onClick={() => { setCoupons((l) => l.map((x) => (x.code === c.code ? { ...x, active: !x.active } : x))); show(`${c.code} ${c.active ? 'paused' : 'active'}.`); }}>
                  <Pill tone={c.active ? 'success' : 'neutral'}>{c.active ? 'Active' : 'Paused'}</Pill>
                </button>
              </td>
            </tr>
          ))}
        </TableBox>
      </Box>

      <Toast toast={toast} />
    </div>
  );
}
