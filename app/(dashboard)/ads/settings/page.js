'use client';
// Advertisers → Placements (active country). Our advertising clients' cards on property pages, e.g. a partner like CasaLimpia:
//   who (advertiser, text, image, link) · where (desktop under the contact card / phones under the
//   photos; all listings or only chosen neighbourhoods, added and removed one by one) ·
//   when (always or between dates; every day or chosen weekdays; all day or between hours,
//   country local time) · priority when several ads fit the same listing.
// Rows: ad_campaigns in the country DB (buyer-portal migration 031). The website picks the ad
// per listing with the same rules (buyer lib/ads/core.js, copied here as lib/adsCore.js).
import { useRef, useState } from 'react';
import Link from 'next/link';
import { T, CARD, PageHeader, Pill, btnPrimary, btnSecondary, Banner } from '@/components/automations/ui';
import { useDialog } from '@/components/Dialog';
import { useToast, Toast, useAdsData, adsCall } from '@/components/ads/ui';
import { Editor, EMPTY, toForm } from '@/components/ads/editor';
import { AdsTabs } from '@/components/ads/tabs';
import { COUNTRY_NAMES, COUNTRY_TZ, validateAd, whereText, whenText, statusNow, reachCount } from '@/lib/adsAdmin';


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
      else show(editing === 'new' ? 'Placement created.' : 'Placement saved.');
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
      <AdsTabs active="settings" />
      <PageHeader
        title="Advertisers — Placements"
        sub={`Advertiser placements on property pages in ${COUNTRY_NAMES[country] || country}: which client, where (all listings or chosen neighbourhoods) and when (dates, days, hours — ${tz.split('/')[1].replace('_', ' ')} time).`}
        action={<div className="flex gap-2">{!editing && !data?.pending ? <button type="button" className={btnPrimary} onClick={() => open(null)}>+ New placement</button> : null}</div>}
      />

      {error ? <Banner>Could not load the placements: {error}</Banner> : null}
      {data?.pending ? (
        <Banner tone="warning"><b>Advertiser placements are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run <span className="font-mono">migrations/031_ads.sql</span> (buyer portal repo) on this country&apos;s database in the AiroBase SQL editor, then reload. Until then Paraguay shows the built-in CasaLimpia card on every listing.</Banner>
      ) : null}

      {editing ? (
        <Editor form={form} setForm={setForm} errors={errors} areas={areas} country={country} busy={busy}
          isNew={editing === 'new'} onSave={save} onCancel={close} />
      ) : null}

      {!data?.pending && !loading ? (
        <section className="space-y-3">
          <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{ads.length} placement{ads.length === 1 ? '' : 's'}</h2>
          {ads.length === 0 ? <div className="rounded-[14px] p-8 text-center text-[13px]" style={{ ...CARD, color: T.textMuted }}>No placements yet. Click “+ New placement”.</div> : null}
          {ads.map((ad) => {
            const now = statusNow(ad, { tz });
            return (
              <div key={ad.id} className="rounded-[14px] bg-white p-4 flex flex-col md:flex-row md:items-center gap-3" style={{ ...CARD, outline: editing === ad.id ? `2px solid ${T.primary}` : 'none' }}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/ads/${ad.id}`} className="text-[14.5px] font-bold hover:underline" style={{ color: T.textPrimary }}>{ad.advertiser}</Link>
                    <Link href={`/ads/${ad.id}`} className="text-[13px] hover:underline" style={{ color: T.textSecondary }}>{ad.name}</Link>
                    <Pill tone={now.tone}>{now.label}</Pill>
                    {ad.priority ? <Pill tone="info">Priority {ad.priority}</Pill> : null}
                  </div>
                  <div className="text-[12.5px] mt-1" style={{ color: T.textBody }}>“{ad.title}”{ad.whatsapp_url ? <> · WhatsApp <span className="font-mono text-[11.5px]">{ad.whatsapp_url.replace(/^https:\/\/(wa\.me\/|api\.whatsapp\.com\/send\?phone=)/, '').split(/[?&]/)[0]}</span></> : null}{ad.link_url ? <> · Site <span className="font-mono text-[11.5px]">{ad.link_url}</span></> : null}</div>
                  <div className="text-[12px] mt-0.5" style={{ color: T.textSecondary }}>Where: {whereText(ad)}{areas.length ? <> · <b style={{ color: T.textBody }}>{reachCount(ad, areas).listings.toLocaleString('en-US')} listings</b></> : null}</div>
                  <div className="text-[12px]" style={{ color: T.textSecondary }}>When: {whenText(ad)}</div>
                  {statById.get(ad.id) ? (() => { const st = statById.get(ad.id); return (
                    <div className="text-[12px] mt-1 tabular-nums" style={{ color: T.textBody }}>
                      <b>Last 30 days:</b> {st.views.toLocaleString('en-US')} views · {st.waClicks.toLocaleString('en-US')} WhatsApp chats · {st.siteClicks.toLocaleString('en-US')} website visits · {st.views ? `${((st.clicks / st.views) * 100).toFixed(1)}%` : '—'} click rate{' '}
                      <Link href={`/ads/${ad.id}`} className="underline" style={{ color: T.textSecondary }}>analytics</Link>
                    </div>
                  ); })() : null}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <Link href={`/ads/${ad.id}`} className={btnPrimary}>Open</Link>
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => open(ad)}>Edit</button>
                  <button type="button" className={btnSecondary} style={{ borderColor: T.borderLight }} onClick={() => toggle(ad)}>{ad.status === 'active' ? 'Pause' : ad.status === 'cancelled' ? 'Reactivate' : 'Activate'}</button>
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

