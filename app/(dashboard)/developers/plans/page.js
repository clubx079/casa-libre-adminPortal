'use client';
// Developer packages → Plans, prices & coupons (active country's dev_package_config): the on/off
// switch (off / hidden for a few emails / on), each plan's price and limits, the prepay discounts
// and the FUNDADOR coupon. Saving validates, records who changed it and refreshes the website.
// Also the "Approval emails" list (who gets the team's approval-needed notices), saved on its own.
import { useEffect, useState } from 'react';
import { T, CARD, PageHeader, Pill, inputCls, btnPrimary, btnSecondary, Banner } from '@/components/automations/ui';
import { COUNTRY_NAMES, fmtUsd, validateNotifyEmails, MAX_NOTIFY_EMAILS } from '@/lib/devpackAdmin';
import { CountryTag, useToast, Toast, Field, useDevData, devCall, PendingSetup, ResultPanel } from '@/components/developers/ui';

const cellInput = 'w-[92px] px-2 py-1.5 rounded-[8px] border border-ink/20 bg-white text-[13px] tabular-nums outline-none focus:border-ink/60';
const num = (v) => (v === '' ? '' : Number(v));

const PLAN_NUMS = [
  ['priceUsd', 'Price US$/month'], ['minMonths', 'Min. months'], ['maxProjects', 'Max projects'], ['maxUnits', 'Max units / project (0 = unlimited)'],
  ['maxWhatsapp', 'Max WhatsApp numbers'], ['zones', 'Sponsored zones'], ['nearbyKm', 'Nearby box km'],
];
const PLAN_BOOLS = [['logoPin', 'Logo pin'], ['nearbyBox', 'Nearby box'], ['active', 'Active'], ['comingSoon', 'Coming soon']];
const FOUNDING_NUMS = [['pct', '% off'], ['months', 'For months (max 6)'], ['minTerm', 'Min. term (months)'], ['perCountry', 'Spots per country'], ['badgeMonths', 'Badge months']];
const MODES = [['off', 'Off', 'Nobody sees developer packages.'], ['hidden', 'Hidden', 'Only the emails below see them (quiet launch).'], ['on', 'On', 'Public for everyone.']];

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

// "Approval needed" emails (owner 2026-12-07): new developer, developer re-sent after changes, new
// project, project re-sent — the website sends them ONLY to this list
// (dev_package_config.notify_emails, migration 039; empty → the server default address).
function ApprovalEmails() {
  const { data, error, reload } = useDevData('/api/developers/notify-emails');
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [bad, setBad] = useState([]);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  useEffect(() => { if (data?.emails) { setList(data.emails); setBad([]); } }, [data]);

  const saved = data?.emails || [];
  const dirty = list && JSON.stringify(list) !== JSON.stringify(saved);
  function add() {
    const v = validateNotifyEmails(text);
    if (!v.ok) { setBad(v.invalid || []); show(v.error === 'too_many' ? `At most ${MAX_NOTIFY_EMAILS} addresses.` : `Not a valid email: ${(v.invalid || []).join(', ')}`, 'error'); return; }
    const next = [...new Set([...(list || []), ...v.emails])];
    if (next.length > MAX_NOTIFY_EMAILS) { show(`At most ${MAX_NOTIFY_EMAILS} addresses.`, 'error'); return; }
    setList(next); setText(''); setBad([]);
  }
  async function save() {
    setBusy(true);
    try {
      const r = await devCall('/api/developers/notify-emails', 'PUT', { emails: list });
      show(r.emails.length ? `Saved: ${r.emails.length} address${r.emails.length === 1 ? '' : 'es'}.` : `Saved: the list is empty, notices go to ${r.fallback}.`);
      reload();
    } catch (e) {
      setBad(e.data?.invalid || []);
      show(e.message === 'migration_039' ? 'Run migration 039 on this country first.' : e.data?.invalid?.length ? `Not a valid email: ${e.data.invalid.join(', ')}` : `Could not save: ${e.message}`, 'error');
    } finally { setBusy(false); }
  }

  return (
    <Box title="Approval emails" sub="Who gets the 'approval needed' emails: new developer, developer sent again after changes, new project, project sent again."
      aside={data?.ready ? (
        <div className="flex items-center gap-2">
          {dirty ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => { setList(saved); setBad([]); }}>Discard</button> : null}
          <button type="button" className={btnPrimary} onClick={save} disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save emails'}</button>
        </div>
      ) : null}>
      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data?.pending === true ? <p className="text-[13px]" style={{ color: T.textMuted }}>Developer packages are not set up in this country yet.</p> : null}
      {data && data.pending !== true && data.ready === false ? (
        <Banner tone="warning">
          <b>The approval email list needs migration 039.</b> Run <span className="font-mono">{data.migration}</span> (buyer portal repo) on this country&apos;s database, then reload. Until then every notice goes to {data.fallback}.
        </Banner>
      ) : null}
      {data?.ready && list ? (
        <div className="space-y-3">
          <p className="text-[12.5px]" style={{ color: T.textSecondary }}>
            These notices go <b>only</b> to the addresses below. With an empty list they go to the server default address (<span className="font-mono">{data.fallback}</span>). Emails to developers always go to the developer&apos;s own address.
          </p>
          {list.length ? (
            <ul className="flex flex-wrap gap-2" data-testid="notify-emails">
              {list.map((e) => (
                <li key={e} className="inline-flex items-center gap-1.5 pl-3 pr-1 py-1 rounded-full text-[12.5px]" style={{ border: `1px solid ${T.borderLight}`, background: T.bgSurface, color: T.textBody }}>
                  {e}
                  <button type="button" aria-label={`Remove ${e}`} className="w-6 h-6 rounded-full hover:bg-ink/10 text-[15px] leading-none" style={{ color: T.textSecondary }} onClick={() => setList(list.filter((x) => x !== e))}>×</button>
                </li>
              ))}
            </ul>
          ) : <p className="text-[13px]" style={{ color: T.warning }}>No addresses: notices go to {data.fallback}.</p>}
          <div className="flex flex-col sm:flex-row gap-2 sm:items-start">
            <input className={inputCls} style={bad.length ? { borderColor: T.danger, background: T.dangerSurface } : undefined} value={text}
              onChange={(e) => { setText(e.target.value); setBad([]); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
              placeholder="name@casa-libre.com (several: separate with commas)" aria-label="Add email" />
            <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={add} disabled={!text.trim()}>Add</button>
          </div>
          <p className="text-[11.5px]" style={{ color: T.textMuted }}>Up to {MAX_NOTIFY_EMAILS} addresses for {COUNTRY_NAMES[data.country] || data.country}. Remember to save.{data.updatedBy ? ` Last saved by ${data.updatedBy}.` : ''}</p>
        </div>
      ) : null}
      <Toast toast={toast} />
    </Box>
  );
}

// The editable form from the API's normalized config.
const toForm = (c) => ({
  mode: c.mode,
  allowEmails: (c.allowEmails || []).join('\n'),
  plans: c.plans.map((p) => ({ ...p })),
  prepay: { 6: c.prepay.find((t) => t.months === 6)?.pct ?? 0, 12: c.prepay.find((t) => t.months === 12)?.pct ?? 0 },
  founding: { ...c.founding },
});

export default function DeveloperPlansPage() {
  const { data, error, reload } = useDevData('/api/developers/config');
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState([]);
  const [result, setResult] = useState(null);
  const [toast, show] = useToast();

  useEffect(() => {
    if (data?.config) { const f = toForm(data.config); setForm(f); setSaved(f); setErrors([]); }
  }, [data]);

  const country = data?.country;
  const dirty = form && saved && JSON.stringify(form) !== JSON.stringify(saved);
  const bad = (k) => errors.includes(k);
  const errStyle = (k) => (bad(k) ? { borderColor: T.danger, background: T.dangerSurface } : undefined);
  const setPlan = (code, key, value) => setForm((f) => ({ ...f, plans: f.plans.map((p) => (p.code === code ? { ...p, [key]: value } : p)) }));

  async function save() {
    setBusy(true);
    try {
      const body = {
        mode: form.mode,
        allowEmails: form.allowEmails,
        plans: form.plans.map((p) => Object.fromEntries([['code', p.code], ['name', p.name], ...PLAN_NUMS.map(([k]) => [k, p[k]]), ...PLAN_BOOLS.map(([k]) => [k, !!p[k]])])),
        prepay: form.prepay,
        founding: { ...Object.fromEntries(FOUNDING_NUMS.map(([k]) => [k, form.founding[k]])), code: form.founding.code, active: !!form.founding.active },
      };
      const r = await devCall('/api/developers/config', 'PUT', body);
      setResult({ revalidate: r.revalidate, title: 'Plans & coupons saved' });
      show('Saved.');
      reload();
    } catch (e) {
      setErrors(e.data?.errors || []);
      show(e.data?.errors ? `Check the highlighted fields (${e.data.errors.length}).` : `Could not save: ${e.message}`, 'error');
    } finally { setBusy(false); }
  }

  const saveBar = (
    <div className="flex items-center gap-2">
      {dirty ? <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => { setForm(saved); setErrors([]); }}>Discard</button> : null}
      <button type="button" className={btnPrimary} onClick={save} disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save'}</button>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Plans, prices & coupons" sub={<span className="inline-flex flex-wrap items-center gap-2">What developers pay and what each plan includes. {country ? <CountryTag cc={country} /> : null}</span>} action={form ? saveBar : null} />
      {data?.pending === true ? <PendingSetup country={country} /> : null}
      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data?.config?.missing && !data?.pending ? <Banner tone="warning">No settings row in this country yet — saving creates it.</Banner> : null}
      <ResultPanel result={result} onClose={() => setResult(null)} />
      {data?.row?.updated_by ? <p className="text-[12px]" style={{ color: T.textMuted }}>Last saved by {data.row.updated_by} · {new Date(data.row.updated_at).toLocaleString('en-US')}</p> : null}

      {form ? (
        <>
          <Box title="Who sees developer packages" sub={`${COUNTRY_NAMES[country] || country}: the switch for the website and the app.`}>
            <div className="flex flex-col lg:flex-row gap-5">
              <div className="space-y-2 lg:w-[360px]">
                {MODES.map(([k, label, help]) => (
                  <label key={k} className="flex items-start gap-2.5 text-[13px] cursor-pointer" style={{ color: T.textBody }}>
                    <input type="radio" name="mode" className="mt-1" checked={form.mode === k} onChange={() => setForm({ ...form, mode: k })} />
                    <span><b style={{ color: T.textPrimary }}>{label}</b> <span style={{ color: T.textSecondary }}>— {help}</span></span>
                  </label>
                ))}
              </div>
              <div className="flex-1">
                <Field label="Emails that see it while hidden" help="One per line (or separated by commas).">
                  <textarea className={inputCls} rows={4} value={form.allowEmails} onChange={(e) => setForm({ ...form, allowEmails: e.target.value })} style={errStyle('allowEmails')} placeholder="someone@example.com" />
                </Field>
              </div>
            </div>
          </Box>

          <Box title="Plans" sub="Prices in US$ per month; limits apply per developer (units per project).">
            <div className="overflow-x-auto cl-scroll -mx-5 px-5">
              <table className="w-full text-[13px]" style={{ minWidth: 1180 }}>
                <thead>
                  <tr className="text-left" style={{ color: T.textMuted }}>
                    <th className="py-2 pr-3 font-medium text-[11px] uppercase tracking-wider">Plan</th>
                    {PLAN_NUMS.map(([k, l]) => <th key={k} className="py-2 pr-3 font-medium text-[11px] uppercase tracking-wider">{l}</th>)}
                    {PLAN_BOOLS.map(([k, l]) => <th key={k} className="py-2 pr-3 font-medium text-[11px] uppercase tracking-wider">{l}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {form.plans.map((p) => (
                    <tr key={p.code} className="border-t align-middle" style={{ borderColor: T.borderLight, opacity: p.active ? 1 : 0.75 }}>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span className="font-semibold" style={{ color: T.textPrimary }}>{p.name}</span>
                        <span className="ml-2">{p.comingSoon ? <Pill tone="neutral">Coming soon</Pill> : p.active ? <Pill tone="success">Active</Pill> : <Pill tone="neutral">Off</Pill>}</span>
                        <span className="block text-[11.5px] mt-0.5" style={{ color: T.textMuted }}>{Number(p.minMonths) > 1 ? `${p.minMonths}-month minimum` : 'Month to month'} · {fmtUsd(p.priceUsd)}/mo</span>
                      </td>
                      {PLAN_NUMS.map(([k]) => (
                        <td key={k} className="py-2.5 pr-3">
                          <input type="number" min={k === 'minMonths' ? 1 : 0} step={k === 'priceUsd' || k === 'nearbyKm' ? '0.01' : '1'} className={cellInput} style={errStyle(`plans.${p.code}.${k}`)}
                            value={p[k] ?? ''} onChange={(e) => setPlan(p.code, k, num(e.target.value))} aria-label={`${p.name} ${k}`} />
                        </td>
                      ))}
                      {PLAN_BOOLS.map(([k]) => (
                        <td key={k} className="py-2.5 pr-3">
                          <input type="checkbox" checked={!!p[k]} onChange={(e) => setPlan(p.code, k, e.target.checked)} aria-label={`${p.name} ${k}`} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Box>

          <div className="grid gap-5 grid-cols-1 xl:grid-cols-2">
            <Box title="Prepay discounts" sub="6 and 12 months are charged up front for the whole term, at the discounted monthly price, and renew for the same term. Monthly is charged every month.">
              <div className="space-y-3">
                {[6, 12].map((m) => {
                  const pct = Number(form.prepay[m]) || 0;
                  const destacado = form.plans.find((p) => p.code === 'destacado');
                  return (
                    <div key={m} className="flex flex-wrap items-center gap-3 text-[13px]" style={{ color: T.textBody }}>
                      <span className="w-[90px]">{m} months →</span>
                      <input type="number" min="0" max="100" className={cellInput} style={errStyle(`prepay.${m}`)} value={form.prepay[m]} onChange={(e) => setForm({ ...form, prepay: { ...form.prepay, [m]: num(e.target.value) } })} aria-label={`${m} months %`} />
                      <span>% off</span>
                      {destacado ? <span className="text-[12px]" style={{ color: T.textMuted }}>e.g. Destacado {fmtUsd(Math.round(Number(destacado.priceUsd) * (1 - pct / 100) * 100) / 100)}/month = {fmtUsd(Math.round(Number(destacado.priceUsd) * (1 - pct / 100) * 100) / 100 * m)} up front every {m} months</span> : null}
                    </div>
                  );
                })}
              </div>
            </Box>

            <Box title="FUNDADOR coupon" sub="First developers per country: % off the list price for the first months, on a long enough term. On a 6 or 12-month term it comes off the first up-front charge, so it covers at most 6 months. Developers type the code on the website (not case-sensitive); once per company tax ID."
              aside={<label className="inline-flex items-center gap-2 text-[13px]" style={{ color: T.textBody }}><input type="checkbox" checked={!!form.founding.active} onChange={(e) => setForm({ ...form, founding: { ...form.founding, active: e.target.checked } })} />Active</label>}>
              <div className="grid gap-3 grid-cols-2 md:grid-cols-3">
                <Field label="Code"><input className={`${inputCls} uppercase font-mono`} style={errStyle('founding.code')} value={form.founding.code} onChange={(e) => setForm({ ...form, founding: { ...form.founding, code: e.target.value.toUpperCase() } })} /></Field>
                {FOUNDING_NUMS.map(([k, l]) => (
                  <Field key={k} label={l}>
                    <input type="number" min="0" max={k === 'pct' ? 100 : undefined} className={inputCls} style={errStyle(`founding.${k}`)} value={form.founding[k] ?? ''} onChange={(e) => setForm({ ...form, founding: { ...form.founding, [k]: num(e.target.value) } })} />
                  </Field>
                ))}
              </div>
            </Box>
          </div>

          <ApprovalEmails />

          <Box title="Founding spots left" sub="Per country: spots − developers with a paid (or just-started) FUNDADOR subscription in that country's database.">
            <div className="space-y-1.5">
              {(data.spots || []).map((s) => (
                <div key={s.country} className="flex items-center gap-3 text-[12.5px]" title={COUNTRY_NAMES[s.country]}>
                  <span className="w-28" style={{ color: T.textSecondary }}>{COUNTRY_NAMES[s.country] || s.country}</span>
                  {s.error ? <span style={{ color: T.textMuted }}>not set up ({s.error.slice(0, 60)})</span> : (
                    <>
                      <div className="flex-1 max-w-[320px] h-1.5 rounded-full overflow-hidden" style={{ background: T.bgSurface, border: `1px solid ${T.borderLight}` }}>
                        <div className="h-full rounded-full" style={{ width: `${s.perCountry ? Math.min(100, (s.used / s.perCountry) * 100) : 0}%`, background: T.primary }} />
                      </div>
                      <span className="tabular-nums" style={{ color: T.textBody }}>{s.left} left · {s.used} of {s.perCountry} used</span>
                      <span className="font-mono text-[11px]" style={{ color: T.textMuted }}>{s.code}{s.active ? '' : ' (paused)'} · mode {s.mode}</span>
                    </>
                  )}
                </div>
              ))}
            </div>
          </Box>
        </>
      ) : null}

      <Toast toast={toast} />
    </div>
  );
}
