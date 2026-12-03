'use client';
// Ads → Settings (active country). The ads shown on property pages, e.g. a partner like CasaLimpia:
//   who (advertiser, text, image, link) · where (desktop under the contact card / phones under the
//   photos; all listings or only chosen neighbourhoods, added and removed one by one) ·
//   when (always or between dates; every day or chosen weekdays; all day or between hours,
//   country local time) · priority when several ads fit the same listing.
// Rows: ad_campaigns in the country DB (buyer-portal migration 031). The website picks the ad
// per listing with the same rules (buyer lib/ads/core.js, copied here as lib/adsCore.js).
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { T, CARD, PageHeader, Pill, inputCls, btnPrimary, btnSecondary, Banner } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';
import { useToast, Toast, Field, useAdsData, adsCall } from '@/components/ads/ui';
import { BUYER_ORIGIN } from '@/lib/buyerSite';
import { COUNTRY_NAMES, PLACEMENTS, PLACEMENT_LABEL, WEEKDAYS, COUNTRY_TZ, validateAd, formModes, whereText, whenText, statusNow } from '@/lib/adsAdmin';

const EMPTY = {
  advertiser: '', name: '', status: 'active', priority: 0,
  label: '', title: '', body: '', cta_label: 'Visitar sitio', link_url: '', whatsapp_url: '', image_url: '', logo_url: '',
  label_en: '', title_en: '', body_en: '', cta_label_en: 'Visit website',
  placements: ['sidebar', 'mobile'], target_mode: 'all', target_areas: [],
  days_mode: 'all', days_of_week: [], hours_mode: 'all', hour_from: 8, hour_to: 20, dates_mode: 'always', starts_on: '', ends_on: '',
};
const toForm = (ad) => ({
  ...EMPTY, ...Object.fromEntries(Object.entries(ad).map(([k, v]) => [k, v ?? (typeof EMPTY[k] === 'number' ? 0 : EMPTY[k] ?? '')])),
  ...formModes(ad),
  hour_from: ad.hour_from ?? 8, hour_to: ad.hour_to ?? 20, starts_on: ad.starts_on || '', ends_on: ad.ends_on || '',
  target_areas: ad.target_areas || [], days_of_week: ad.days_of_week || [], placements: ad.placements || [],
});
const ERR = {
  name: 'Give the ad an internal name.', advertiser: 'Who is the advertiser?', title: 'The ad needs a title.',
  link_url: 'Add a website (https://…) and/or a WhatsApp number — the ad needs at least one button.', whatsapp_url: 'WhatsApp: the number (0972 993 999) or a https://wa.me/… link.', image_url: 'Image: /path or https:// address.', logo_url: 'Logo: /path or https:// address.',
  placements: 'Pick at least one place on the page.', target_areas: 'Add at least one neighbourhood (or choose All listings).',
  days_of_week: 'Pick at least one day.', hours: 'Pick a start and an end hour (different).', dates: 'Check the dates (the end can’t be before the start).',
};
const HOURS = Array.from({ length: 25 }, (_, h) => h);
const hh = (h) => `${String(h).padStart(2, '0')}:00`;

export default function AdsSettingsPage() {
  const { data, error, loading, reload } = useAdsData('/api/ads');
  const stats = useAdsData('/api/ads/stats?days=30');   // last 30 days per ad, shown on each row
  const statById = new Map((stats.data?.ads || []).map((a) => [a.id, a]));
  const [editing, setEditing] = useState(null);       // null | 'new' | ad id
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const { dialog, confirm } = useDialog();
  const top = useRef(null);

  const country = data?.country || 'py';
  const ads = data?.ads || [];
  const areas = data?.areas || [];
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;

  const open = (ad) => {
    setEditing(ad ? ad.id : 'new');
    setForm(ad ? toForm(ad) : { ...EMPTY });
    setErrors([]);
    setTimeout(() => top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const close = () => { setEditing(null); setErrors([]); };

  const save = async () => {
    const local = validateAd(form, { country }).errors;
    if (local.length) { setErrors(local); show('Check the highlighted fields.', 'error'); return; }
    setBusy(true);
    try {
      const res = editing === 'new' ? await adsCall('/api/ads', 'POST', form) : await adsCall(`/api/ads/${editing}`, 'PATCH', form);
      if (res?.warning === 'wa_needs_032') show('Saved, but the WhatsApp button needs migration 032 on this country’s database first.', 'error');
      else show(editing === 'new' ? 'Ad created.' : 'Ad saved.');
      close(); reload(); stats.reload();
    } catch (e) {
      setErrors(e.data?.errors || []);
      show(e.data?.errors?.length ? 'Check the highlighted fields.' : `Could not save: ${e.message}`, 'error');
    } finally { setBusy(false); }
  };

  const toggle = async (ad) => {
    const next = ad.status === 'active' ? 'paused' : 'active';
    try { await adsCall(`/api/ads/${ad.id}`, 'PATCH', { status: next }); show(next === 'active' ? 'Ad is on.' : 'Ad paused.'); reload(); } catch (e) { show(`Failed: ${e.message}`, 'error'); }
  };
  const del = async (ad) => {
    if (!(await confirm({ title: `Delete “${ad.name}”?`, message: 'It disappears from the website and its views and clicks are deleted too. To stop it for now, use Pause instead.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    try { await adsCall(`/api/ads/${ad.id}`, 'DELETE'); show('Ad deleted.'); if (editing === ad.id) close(); reload(); } catch (e) { show(`Failed: ${e.message}`, 'error'); }
  };

  return (
    <div className="space-y-5" ref={top}>
      <PageHeader
        title="Ads — Settings"
        sub={`Ads on property pages in ${COUNTRY_NAMES[country] || country}: who, where (all listings or chosen neighbourhoods) and when (dates, days, hours — ${tz.split('/')[1].replace('_', ' ')} time).`}
        action={<div className="flex gap-2"><Link href="/ads" className={btnSecondary} style={{ borderColor: T.borderLight }}>Performance</Link>{!editing && !data?.pending ? <button type="button" className={btnPrimary} onClick={() => open(null)}>+ New ad</button> : null}</div>}
      />

      {error ? <Banner>Could not load the ads: {error}</Banner> : null}
      {data?.pending ? (
        <Banner tone="warning"><b>Ads are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run <span className="font-mono">migrations/031_ads.sql</span> (buyer portal repo) on this country&apos;s database in the AiroBase SQL editor, then reload. Until then Paraguay shows the built-in CasaLimpia card on every listing.</Banner>
      ) : null}

      {editing ? (
        <Editor form={form} setForm={setForm} errors={errors} areas={areas} country={country} busy={busy}
          isNew={editing === 'new'} onSave={save} onCancel={close} />
      ) : null}

      {!data?.pending && !loading ? (
        <section className="space-y-3">
          <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{ads.length} ad{ads.length === 1 ? '' : 's'}</h2>
          {ads.length === 0 ? <div className="rounded-[14px] p-8 text-center text-[13px]" style={{ ...CARD, color: T.textMuted }}>No ads yet. Click “+ New ad”.</div> : null}
          {ads.map((ad) => {
            const now = statusNow(ad, { tz });
            return (
              <div key={ad.id} className="rounded-[14px] bg-white p-4 flex flex-col md:flex-row md:items-center gap-3" style={{ ...CARD, outline: editing === ad.id ? `2px solid ${T.primary}` : 'none' }}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14.5px] font-bold" style={{ color: T.textPrimary }}>{ad.advertiser}</span>
                    <span className="text-[13px]" style={{ color: T.textSecondary }}>{ad.name}</span>
                    <Pill tone={now.tone}>{now.label}</Pill>
                    {ad.priority ? <Pill tone="info">Priority {ad.priority}</Pill> : null}
                  </div>
                  <div className="text-[12.5px] mt-1" style={{ color: T.textBody }}>“{ad.title}”{ad.whatsapp_url ? <> · WhatsApp <span className="font-mono text-[11.5px]">{ad.whatsapp_url.replace(/^https:\/\/(wa\.me\/|api\.whatsapp\.com\/send\?phone=)/, '').split(/[?&]/)[0]}</span></> : null}{ad.link_url ? <> · Site <span className="font-mono text-[11.5px]">{ad.link_url}</span></> : null}</div>
                  <div className="text-[12px] mt-0.5" style={{ color: T.textSecondary }}>Where: {whereText(ad)}</div>
                  <div className="text-[12px]" style={{ color: T.textSecondary }}>When: {whenText(ad)}</div>
                  {statById.get(ad.id) ? (() => { const st = statById.get(ad.id); return (
                    <div className="text-[12px] mt-1 tabular-nums" style={{ color: T.textBody }}>
                      <b>Last 30 days:</b> {st.views.toLocaleString('en-US')} views · {st.waClicks.toLocaleString('en-US')} WhatsApp chats · {st.siteClicks.toLocaleString('en-US')} website visits · {st.views ? `${((st.clicks / st.views) * 100).toFixed(1)}%` : '—'} click rate{' '}
                      <Link href="/ads" className="underline" style={{ color: T.textSecondary }}>details</Link>
                    </div>
                  ); })() : null}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => open(ad)}>Edit</button>
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => toggle(ad)}>{ad.status === 'active' ? 'Pause' : 'Activate'}</button>
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight, color: T.danger }} onClick={() => del(ad)}>Delete</button>
                </div>
              </div>
            );
          })}
        </section>
      ) : null}
      {loading && !data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading…</div> : null}
      <Toast toast={toast} />
      {dialog}
    </div>
  );
}

function Box({ title, sub, children }) {
  return (
    <section className="rounded-[14px] bg-white" style={CARD}>
      <div className="px-5 py-3 border-b" style={{ borderColor: T.borderLight }}>
        <h3 className="text-[14px] font-bold" style={{ color: T.textPrimary }}>{title}</h3>
        {sub ? <p className="text-[12px] mt-0.5" style={{ color: T.textSecondary }}>{sub}</p> : null}
      </div>
      <div className="p-5 space-y-4">{children}</div>
    </section>
  );
}

function Choice({ name, value, current, onChange, children }) {
  return (
    <label className="flex items-center gap-2 text-[13px] cursor-pointer" style={{ color: T.textBody }}>
      <input type="radio" name={name} checked={current === value} onChange={() => onChange(value)} />{children}
    </label>
  );
}

const errStyle = (bad) => (bad ? { borderColor: T.danger, boxShadow: `0 0 0 1px ${T.danger}` } : undefined);
const Err = ({ k, errors }) => (errors.includes(k) ? <p className="text-[12px] mt-1" style={{ color: T.danger }}>{ERR[k]}</p> : null);

function Editor({ form, setForm, errors, areas, country, busy, isNew, onSave, onCancel }) {
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v && v.target ? v.target.value : v }));
  const bad = (k) => errors.includes(k);
  const [showEn, setShowEn] = useState(!!(form.title_en || form.body_en));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[17px] font-bold" style={{ color: T.textPrimary }}>{isNew ? 'New ad' : `Edit: ${form.name || 'ad'}`}</h2>
        <div className="flex gap-2">
          <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className={btnPrimary} onClick={onSave} disabled={busy}>{busy ? 'Saving…' : isNew ? 'Create ad' : 'Save'}</button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
        <div className="space-y-4">
          <Box title="1. Advertiser" sub="Who pays for it and whether it is on.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Advertiser"><input className={inputCls} style={errStyle(bad('advertiser'))} value={form.advertiser} onChange={set('advertiser')} placeholder="CasaLimpia" /><Err k="advertiser" errors={errors} /></Field>
              <Field label="Internal name" help="Only the team sees it."><input className={inputCls} style={errStyle(bad('name'))} value={form.name} onChange={set('name')} placeholder="CasaLimpia — mudanzas Villa Morra" /><Err k="name" errors={errors} /></Field>
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <Choice name="status" value="active" current={form.status} onChange={set('status')}>Active (shows on the website)</Choice>
              <Choice name="status" value="paused" current={form.status} onChange={set('status')}>Paused</Choice>
              <label className="flex items-center gap-2 text-[13px]" style={{ color: T.textBody }}>
                Priority <input type="number" min={-100} max={100} className="w-[80px] px-2 py-1.5 rounded-[8px] border border-ink/20 text-[13px]" value={form.priority} onChange={set('priority')} />
                <span className="text-[11.5px]" style={{ color: T.textSecondary }}>higher wins when several ads fit a listing</span>
              </label>
            </div>
          </Box>

          <Box title="2. The ad" sub="Looks like the partner card on /casa-limpia: logo, name, a short line, text, then a green WhatsApp button and a website button. People go straight to the advertiser. Spanish shows on the Spanish and Portuguese site; English on the English one (falls back to Spanish).">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name shown"><input className={inputCls} style={errStyle(bad('title'))} value={form.title} onChange={set('title')} maxLength={90} placeholder="CasaLimpia" /><Err k="title" errors={errors} /></Field>
              <Field label="Short line under the name"><input className={inputCls} value={form.label} onChange={set('label')} maxLength={60} placeholder="Limpieza" /></Field>
            </div>
            <Field label="Text"><textarea className={`${inputCls} min-h-[70px]`} value={form.body} onChange={set('body')} maxLength={240} placeholder="Un solo proveedor para dejar el depto listo entre un inquilino y otro…" /></Field>
            <Field label="WhatsApp button" help="The advertiser's number (0972 993 999) or their full https://wa.me/…?text=… link with the ready first message. Leave empty for no WhatsApp button.">
              <input className={inputCls} style={errStyle(bad('whatsapp_url'))} value={form.whatsapp_url} onChange={set('whatsapp_url')} placeholder="https://wa.me/595972993999?text=Hola%20…" /><Err k="whatsapp_url" errors={errors} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Field label="Website button: link" help="Their site (https://…). We add utm_source=casa-libre automatically. Leave empty for no website button.">
                <input className={inputCls} style={errStyle(bad('link_url'))} value={form.link_url} onChange={set('link_url')} placeholder="https://casa-limpia.com.py" /><Err k="link_url" errors={errors} />
              </Field>
              <Field label="Website button text"><input className={inputCls} value={form.cta_label} onChange={set('cta_label')} maxLength={30} placeholder="Visitar sitio" /></Field>
            </div>
            <ImageField label="Logo" value={form.logo_url} onChange={set('logo_url')} bad={bad('logo_url')} errors={errors} k="logo_url" />
            <button type="button" className="text-[12.5px] font-semibold underline" style={{ color: T.textBody }} onClick={() => setShowEn(!showEn)}>{showEn ? 'Hide English text' : '+ English text (optional)'}</button>
            {showEn ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name shown (EN)"><input className={inputCls} value={form.title_en} onChange={set('title_en')} placeholder={form.title || 'CasaLimpia'} /></Field>
                <Field label="Short line (EN)"><input className={inputCls} value={form.label_en} onChange={set('label_en')} placeholder="Cleaning" /></Field>
                <Field label="Text (EN)"><input className={inputCls} value={form.body_en} onChange={set('body_en')} /></Field>
                <Field label="Website button (EN)"><input className={inputCls} value={form.cta_label_en} onChange={set('cta_label_en')} placeholder="Visit website" /></Field>
              </div>
            ) : null}
          </Box>

          <Box title="3. Where" sub="Which part of the property page, and on which listings.">
            <div className="space-y-2">
              {PLACEMENTS.map((p) => (
                <label key={p} className="flex items-center gap-2 text-[13px]" style={{ color: T.textBody }}>
                  <input type="checkbox" checked={form.placements.includes(p)} onChange={(e) => set('placements')(e.target.checked ? [...form.placements, p] : form.placements.filter((x) => x !== p))} />
                  {PLACEMENT_LABEL[p]}
                </label>
              ))}
              <Err k="placements" errors={errors} />
            </div>
            <div className="flex flex-wrap gap-5 pt-1">
              <Choice name="target" value="all" current={form.target_mode} onChange={set('target_mode')}>All listings</Choice>
              <Choice name="target" value="areas" current={form.target_mode} onChange={set('target_mode')}>Only listings in these neighbourhoods</Choice>
            </div>
            {form.target_mode === 'areas' ? <AreaPicker value={form.target_areas} onChange={set('target_areas')} areas={areas} bad={bad('target_areas')} errors={errors} /> : null}
          </Box>

          <Box title="4. When" sub={`Country local time (${COUNTRY_TZ[country] || COUNTRY_TZ.py}).`}>
            <div className="space-y-2">
              <div className="text-[12.5px] font-semibold" style={{ color: T.textPrimary }}>Dates</div>
              <div className="flex flex-wrap items-center gap-5">
                <Choice name="dates" value="always" current={form.dates_mode} onChange={set('dates_mode')}>Always (no end date)</Choice>
                <Choice name="dates" value="range" current={form.dates_mode} onChange={set('dates_mode')}>Between</Choice>
                {form.dates_mode === 'range' ? (
                  <span className="flex items-center gap-2 text-[13px]">
                    <input type="date" className="px-2 py-1.5 rounded-[8px] border border-ink/20 text-[13px]" style={errStyle(bad('dates'))} value={form.starts_on} onChange={set('starts_on')} />
                    and
                    <input type="date" className="px-2 py-1.5 rounded-[8px] border border-ink/20 text-[13px]" style={errStyle(bad('dates'))} value={form.ends_on} onChange={set('ends_on')} />
                    <span className="text-[11.5px]" style={{ color: T.textSecondary }}>(either can be empty)</span>
                  </span>
                ) : null}
              </div>
              <Err k="dates" errors={errors} />
            </div>
            <div className="space-y-2">
              <div className="text-[12.5px] font-semibold" style={{ color: T.textPrimary }}>Days</div>
              <div className="flex flex-wrap items-center gap-5">
                <Choice name="days" value="all" current={form.days_mode} onChange={set('days_mode')}>Every day</Choice>
                <Choice name="days" value="some" current={form.days_mode} onChange={set('days_mode')}>Only on</Choice>
                {form.days_mode === 'some' ? (
                  <span className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map(([n, l]) => {
                      const on = form.days_of_week.map(Number).includes(Number(n));
                      return (
                        <button key={n} type="button" onClick={() => set('days_of_week')(on ? form.days_of_week.filter((d) => Number(d) !== Number(n)) : [...form.days_of_week, Number(n)])}
                          className="px-3 py-1.5 rounded-full text-[12.5px] font-semibold border" style={on ? { background: T.primary, color: '#fff', borderColor: T.primary } : { borderColor: T.borderLight, color: T.textBody }}>{l}</button>
                      );
                    })}
                  </span>
                ) : null}
              </div>
              <Err k="days_of_week" errors={errors} />
            </div>
            <div className="space-y-2">
              <div className="text-[12.5px] font-semibold" style={{ color: T.textPrimary }}>Hours</div>
              <div className="flex flex-wrap items-center gap-5">
                <Choice name="hours" value="all" current={form.hours_mode} onChange={set('hours_mode')}>All day</Choice>
                <Choice name="hours" value="some" current={form.hours_mode} onChange={set('hours_mode')}>From</Choice>
                {form.hours_mode === 'some' ? (
                  <span className="flex items-center gap-2 text-[13px]">
                    <select className="px-2 py-1.5 rounded-[8px] border border-ink/20 text-[13px]" style={errStyle(bad('hours'))} value={form.hour_from} onChange={(e) => set('hour_from')(Number(e.target.value))}>{HOURS.slice(0, 24).map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select>
                    to
                    <select className="px-2 py-1.5 rounded-[8px] border border-ink/20 text-[13px]" style={errStyle(bad('hours'))} value={form.hour_to} onChange={(e) => set('hour_to')(Number(e.target.value))}>{HOURS.slice(1).map((h) => <option key={h} value={h}>{h === 24 ? '24:00 (midnight)' : hh(h)}</option>)}</select>
                    <span className="text-[11.5px]" style={{ color: T.textSecondary }}>e.g. 22:00 to 06:00 runs overnight</span>
                  </span>
                ) : null}
              </div>
              <Err k="hours" errors={errors} />
            </div>
          </Box>
        </div>

        <div className="lg:sticky lg:top-4 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Preview</div>
          <Preview form={form} country={country} />
          <div className="rounded-[14px] p-4 text-[12.5px] space-y-1" style={{ ...CARD, background: T.bgSurface, color: T.textBody }}>
            <div><b>Where:</b> {whereText(asRow(form, country))}</div>
            <div><b>When:</b> {whenText(asRow(form, country))}</div>
            <div><b>Right now:</b> {statusNow(asRow(form, country), { tz: COUNTRY_TZ[country] || COUNTRY_TZ.py }).label}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

const asRow = (f, country) => validateAd(f, { country }).row;

function ImageField({ label, value, onChange, bad, errors, k }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch('/api/ads/upload', { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new Error(j.error === 'too_big' ? 'Max 3 MB.' : j.error === 'bad_type' ? 'Use JPG, PNG, WebP, SVG or GIF.' : j.error || `HTTP ${r.status}`);
      onChange(j.url);
    } catch (x) { setErr(String(x.message || x)); } finally { setBusy(false); }
  };
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <input className={inputCls} style={errStyle(bad)} value={value} onChange={onChange} placeholder="/casa-limpia/svc-apartments.jpg or https://…" />
        <label className={`${btnSecondary} cursor-pointer shrink-0`} style={{ borderColor: T.borderLight }}>
          {busy ? '…' : 'Upload'}<input type="file" accept="image/*" className="hidden" onChange={pick} disabled={busy} />
        </label>
      </div>
      {err ? <p className="text-[12px] mt-1" style={{ color: T.danger }}>{err}</p> : null}
      <Err k={k} errors={errors} />
    </Field>
  );
}

// Neighbourhood list: pick a city + neighbourhood from the listings (or type one), add, remove.
function AreaPicker({ value, onChange, areas, bad, errors }) {
  const cities = useMemo(() => [...new Set(areas.map((a) => a.city))], [areas]);
  const [city, setCity] = useState(cities[0] || '');
  const [barrio, setBarrio] = useState('');
  useEffect(() => { if (!city && cities[0]) setCity(cities[0]); }, [cities, city]);
  const inCity = areas.filter((a) => a.city === city && a.barrio);
  const has = (c, b) => value.some((a) => a.city.toLowerCase() === c.toLowerCase() && (a.barrio || '').toLowerCase() === (b || '').toLowerCase());
  const add = (c, b) => { const cc = c.trim(); const bb = (b || '').trim(); if (!cc && !bb) return; if (!has(cc, bb)) onChange([...value, { city: cc, barrio: bb }]); setBarrio(''); };
  const addAll = () => onChange([...value, ...inCity.filter((a) => !has(a.city, a.barrio)).map((a) => ({ city: a.city, barrio: a.barrio }))]);
  const remove = (i) => onChange(value.filter((_, j) => j !== i));
  return (
    <div className="space-y-3 rounded-[12px] p-4" style={{ background: T.bgSurface, ...(bad ? { outline: `1px solid ${T.danger}` } : {}) }}>
      <div className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
        <input list="ad-cities" className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" />
        <datalist id="ad-cities">{cities.map((c) => <option key={c} value={c} />)}</datalist>
        <input list="ad-barrios" className={inputCls} value={barrio} onChange={(e) => setBarrio(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(city, barrio); } }} placeholder="Neighbourhood (empty = the whole city)" />
        <datalist id="ad-barrios">{inCity.map((a) => <option key={a.barrio} value={a.barrio}>{`${a.listings} listing${a.listings === 1 ? '' : 's'}`}</option>)}</datalist>
        <button type="button" className={btnPrimary} onClick={() => add(city, barrio)}>Add</button>
      </div>
      {inCity.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px]" style={{ color: T.textSecondary }}>In {city}:</span>
          {inCity.slice(0, 30).map((a) => (
            <button key={a.barrio} type="button" disabled={has(a.city, a.barrio)} onClick={() => add(a.city, a.barrio)}
              className="text-[12px] px-2.5 py-1 rounded-full border disabled:opacity-40" style={{ borderColor: T.borderLight, background: '#fff', color: T.textBody }}>
              + {a.barrio} <span style={{ color: T.textMuted }}>({a.listings})</span>
            </button>
          ))}
          <button type="button" onClick={addAll} className="text-[12px] font-semibold underline ml-1" style={{ color: T.textBody }}>add all</button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 ? <span className="text-[12.5px]" style={{ color: T.textMuted }}>No neighbourhoods yet.</span> : null}
        {value.map((a, i) => (
          <span key={`${a.city}|${a.barrio}`} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold pl-3 pr-1.5 py-1 rounded-full" style={{ background: T.primary, color: '#fff' }}>
            {a.barrio ? `${a.barrio}${a.city ? ` · ${a.city}` : ''}` : `All of ${a.city}`}
            <button type="button" aria-label={`Remove ${a.barrio || a.city}`} onClick={() => remove(i)} className="w-5 h-5 rounded-full hover:bg-white/20 leading-none">×</button>
          </span>
        ))}
      </div>
      {value.length ? <button type="button" onClick={() => onChange([])} className="text-[12px] underline" style={{ color: T.textSecondary }}>Remove all</button> : null}
      <Err k="target_areas" errors={errors} />
    </div>
  );
}

// Same look as the website's card (buyer components/SponsoredAd.js), in Spanish or English.
function Preview({ form, country }) {
  const [lang, setLang] = useState('es');
  const origin = BUYER_ORIGIN[country] || BUYER_ORIGIN.py;
  const abs = (u) => (u && u.startsWith('/') ? `${origin}${u}` : u);
  const en = lang === 'en';
  const t = {
    title: (en && form.title_en) || form.title || 'Name',
    label: (en && form.label_en) || form.label,
    body: (en && form.body_en) || form.body,
    cta: en ? form.cta_label_en || 'Visit website' : form.cta_label || 'Visitar sitio',
  };
  const pill = 'flex-1 min-w-0 inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 py-2.5 text-[14px] font-medium';
  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        {['es', 'en'].map((l) => (
          <button key={l} type="button" onClick={() => setLang(l)} className="px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase"
            style={lang === l ? { background: '#111', color: '#fff' } : { color: 'rgba(17,17,17,.55)', border: '1px solid rgba(17,17,17,.15)' }}>{l}</button>
        ))}
      </div>
      <div className="rounded-[18px] p-4 bg-[#FAF7F1]" style={{ border: '1.5px solid #111', color: '#111' }}>
        <div className="flex items-center gap-3">
          {form.logo_url ? (
            <div className="w-16 h-[46px] shrink-0 rounded-[12px] bg-white grid place-items-center p-[5px]" style={{ border: '1px solid rgba(17,17,17,.12)' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={abs(form.logo_url)} alt="" className="w-full h-full object-contain" />
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <b className="text-[16px] leading-tight">{t.title}</b>
              <span className="shrink-0 font-mono text-[9.5px] tracking-[.1em] uppercase rounded-full px-2 py-[2px]" style={{ color: 'rgba(17,17,17,.45)', border: '1px solid rgba(17,17,17,.2)' }}>{en ? 'Sponsored' : 'Publicidad'}</span>
            </div>
            {t.label ? <div className="font-mono text-[11.5px] uppercase mt-0.5" style={{ color: 'rgba(17,17,17,.55)' }}>{t.label}</div> : null}
          </div>
        </div>
        {t.body ? <p className="mt-3 mb-0 text-[14px] leading-[1.5]" style={{ color: 'rgba(17,17,17,.7)' }}>{t.body}</p> : null}
        <div className="flex gap-2 mt-3.5">
          {form.whatsapp_url ? <span className={`${pill} font-semibold text-white`} style={{ background: '#25D366', border: '1.5px solid #111' }}>WhatsApp</span> : null}
          {form.link_url ? <span className={`${pill} bg-white`} style={{ border: '1.5px solid #111' }}>{t.cta}</span> : null}
        </div>
      </div>
    </div>
  );
}
