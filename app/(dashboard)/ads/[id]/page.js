'use client';
// Advertisers → one placement (/ads/<id>). Header: logo, name, advertiser, status, how many listings it reaches,
// Pause / Activate and "Cancel ad" (approval pop-up → off every listing, reports kept).
// Tabs: Analytics (components/ads/AdAnalytics.js — views, WhatsApp chats, website visits, when
// people come, listings / neighbourhoods, visitors, IPs, accounts, every click) · Settings (the
// same form as Advertisers → Placements) · Preview (the card in Spanish / English + where it shows +
// the tracked links).
// Data: GET /api/ads (the row + the country's listing areas) and /api/ads/<id>/report.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { T, CARD, PageHeader, Pill, Banner, btnSecondary } from '@/components/automations/ui';
import { useAdsData, adsCall, useToast, Toast, Logo, absLogo } from '@/components/ads/ui';
import { AdsTabs, TabBar } from '@/components/ads/tabs';
import AdAnalytics, { RANGES, SOURCE_OPTIONS, Toggle } from '@/components/ads/AdAnalytics';
import { Editor, Preview, toForm } from '@/components/ads/editor';
import CancelAdDialog from '@/components/ads/CancelAdDialog';
import { COUNTRY_NAMES, COUNTRY_TZ, PLACEMENT_LABEL, statusNow, whereText, whenText, reachCount, validateAd, advertiserSlug, adHref, waHref } from '@/lib/adsAdmin';
import { listingUrl } from '@/lib/buyerSite';

const TABS = [['analytics', null, 'Analytics'], ['settings', null, 'Settings'], ['preview', null, 'Preview']];
const fmt = (iso, tz) => new Date(iso).toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function AdPage({ params }) {
  const id = params.id;
  const [tab, setTab] = useState('analytics');
  const [days, setDays] = useState(30);
  const [source, setSource] = useState('all');   // all | web | app
  const base = useAdsData('/api/ads');
  const report = useAdsData(`/api/ads/${id}/report?days=${days}&source=${source}`);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [toast, show] = useToast();

  const country = base.data?.country || report.data?.country || 'py';
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const areas = base.data?.areas || [];
  const ad = (base.data?.ads || []).find((a) => a.id === id);
  useEffect(() => { if (ad) setForm(toForm(ad)); }, [ad?.id, ad?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const h = typeof window !== 'undefined' ? window.location.hash.slice(1) : ''; if (TABS.some(([k]) => k === h)) setTab(h); }, []);
  const pick = (k) => { setTab(k); if (typeof window !== 'undefined') window.history.replaceState(null, '', `#${k}`); };

  const reload = () => { base.reload(); report.reload(); };
  const now = ad ? statusNow(ad, { tz }) : null;
  const reach = ad && areas.length ? reachCount(ad, areas) : null;

  const save = async () => {
    const local = validateAd(form, { country }).errors;
    if (local.length) { setErrors(local); show('Check the highlighted fields.', 'error'); return; }
    setBusy(true);
    try {
      const res = await adsCall(`/api/ads/${id}`, 'PATCH', form);
      show(res?.warning === 'wa_needs_032' ? 'Saved, but the WhatsApp button needs migration 032 first.' : 'Placement saved.', res?.warning ? 'error' : 'ok');
      setErrors([]); reload();
    } catch (e) {
      setErrors(e.data?.errors || []);
      show(e.data?.errors?.length ? 'Check the highlighted fields.' : `Could not save: ${e.message}`, 'error');
    } finally { setBusy(false); }
  };
  const toggle = async () => {
    const next = ad.status === 'active' ? 'paused' : 'active';
    try { await adsCall(`/api/ads/${id}`, 'PATCH', { status: next }); show(next === 'active' ? 'Placement is on.' : 'Placement paused.'); reload(); } catch (e) { show(`Failed: ${e.message}`, 'error'); }
  };
  const cancelAd = async () => {
    setBusy(true);
    try {
      const res = await adsCall(`/api/ads/${id}/cancel`, 'POST');
      setCancelOpen(false);
      show(res?.warning === 'cancel_needs_033' ? 'Placement taken down (paused + ended today). Run migration 033 for the Cancelled status.' : 'Placement cancelled — taken down from every listing.');
      reload();
    } catch (e) { show(`Could not cancel: ${e.message}`, 'error'); } finally { setBusy(false); }
  };

  const notFound = base.data && !base.data.pending && !ad;
  return (
    <div className="space-y-5">
      <AdsTabs active={null} />
      <Link href="/ads" className="inline-block text-[12.5px] underline" style={{ color: T.textSecondary }}>← All placements</Link>
      {base.error ? <Banner>Could not load: {base.error}</Banner> : null}
      {base.data?.pending ? <Banner tone="warning"><b>Advertiser placements are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run migrations 031–033 (buyer portal repo).</Banner> : null}
      {notFound ? <Banner>This placement is not in {COUNTRY_NAMES[country] || 'this country'} — switch country, or go back to <Link href="/ads" className="underline">all placements</Link>.</Banner> : null}
      {base.loading && !base.data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading…</div> : null}

      {ad ? (
        <>
          <PageHeader
            title={<span className="inline-flex items-center gap-3"><Logo src={absLogo(country, ad.logo_url)} /><span>{ad.name}</span></span>}
            sub={(
              <span className="inline-flex flex-wrap items-center gap-2">
                <Link href={`/ads/advertisers/${advertiserSlug(ad.advertiser)}`} className="underline font-semibold">{ad.advertiser}</Link>
                <span>·</span><Pill tone={now.tone}>{now.label}</Pill>
                {reach ? <><span>·</span><span>shows on <b style={{ color: T.textPrimary }}>{reach.listings.toLocaleString('en-US')}</b> of {reach.total.toLocaleString('en-US')} listings</span></> : null}
                <span>·</span><span>{COUNTRY_NAMES[country] || country}</span>
              </span>
            )}
            action={(
              <div className="flex flex-wrap items-center gap-2">
                {ad.status !== 'cancelled' ? (
                  <>
                    <button type="button" onClick={toggle} className={btnSecondary} style={{ borderColor: T.borderLight }}>{ad.status === 'active' ? 'Pause' : 'Activate'}</button>
                    <button type="button" onClick={() => setCancelOpen(true)} className={btnSecondary} style={{ borderColor: T.danger, color: T.danger }} data-testid="cancel-ad">Cancel placement</button>
                  </>
                ) : (
                  <button type="button" onClick={toggle} className={btnSecondary} style={{ borderColor: T.borderLight }}>Reactivate</button>
                )}
              </div>
            )}
          />
          {ad.status === 'cancelled' ? (
            <Banner tone="warning"><b>Cancelled{ad.cancelled_at ? ` on ${fmt(ad.cancelled_at, tz)}` : ''}{ad.cancelled_by ? ` by ${ad.cancelled_by}` : ''}.</b> It is off every listing. Its reports stay below; Reactivate puts it back.</Banner>
          ) : null}

          <TabBar tabs={TABS} active={tab} onPick={pick} />

          {tab === 'analytics' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px]" style={{ color: T.textSecondary }}>Where: {whereText(ad)} · When: {whenText(ad)}</span>
                <div className="flex flex-wrap items-center gap-2"><Toggle value={source} onChange={setSource} options={SOURCE_OPTIONS} /><Toggle value={days} onChange={setDays} options={RANGES} /></div>
              </div>
              {report.error ? <Banner>Could not load the analytics: {report.error}</Banner> : null}
              {report.data && report.data.visitorData === false ? (
                <Banner tone="warning"><b>Visitor details are off.</b> Run <span className="font-mono">migrations/033_ad_visitors.sql</span> (buyer portal repo) on this country&apos;s database to record each visitor&apos;s IP, location, device and account.</Banner>
              ) : null}
              {report.data?.capped ? <Banner tone="warning">Very busy period — only the newest 200,000 events are counted. Pick a shorter range.</Banner> : null}
              {source !== 'all' && report.data?.totals ? <Banner tone="info">Showing <b>{source === 'app' ? 'mobile app' : source === 'email' ? 'email campaign' : 'website'}</b> traffic only. <button type="button" className="underline" onClick={() => setSource('all')}>Show all traffic</button></Banner> : null}
              {report.loading && !report.data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading analytics…</div> : null}
              {report.data?.totals ? <AdAnalytics data={report.data} fileName={`${advertiserSlug(ad.advertiser)}${source === 'all' ? '' : `-${source}`}`} source={source} onSource={setSource} /> : null}
            </div>
          ) : null}

          {tab === 'settings' && form ? (
            <Editor form={form} setForm={setForm} errors={errors} areas={areas} country={country} busy={busy} isNew={false}
              title="Settings" cancelLabel="Discard changes" onSave={save} onCancel={() => { setForm(toForm(ad)); setErrors([]); }} />
          ) : null}

          {tab === 'preview' ? (
            <div className="grid gap-5 lg:grid-cols-[380px_minmax(0,1fr)] items-start">
              <div className="space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>How it looks</div>
                <Preview form={toForm(ad)} country={country} />
              </div>
              <div className="rounded-[14px] bg-white p-5 text-[13px] space-y-3" style={{ ...CARD, color: T.textBody }}>
                <div>
                  <div className="font-semibold" style={{ color: T.textPrimary }}>Where it shows</div>
                  <ul className="mt-1 space-y-0.5">
                    {(ad.placements || []).map((p) => <li key={p}>• {PLACEMENT_LABEL[p] || p}</li>)}
                    {(ad.placements || []).includes('mobile') ? <li>• Mobile app — under the property details of each listing (same place as phones)</li> : null}
                  </ul>
                  <div className="mt-1.5">{ad.target_mode === 'areas' ? 'Only listings in:' : 'All listings.'}</div>
                  {ad.target_mode === 'areas' ? (
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {(reach?.perArea || ad.target_areas || []).map((a) => (
                        <span key={`${a.city}|${a.barrio}`} className="text-[12px] px-2.5 py-1 rounded-full" style={{ background: T.bgSurface, border: `1px solid ${T.borderLight}` }}>
                          {a.barrio ? `${a.barrio} · ${a.city}` : `All of ${a.city}`}{a.listings != null ? <b className="ml-1.5 tabular-nums">{a.listings.toLocaleString('en-US')}</b> : null}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {reach ? <div className="mt-2"><b>{reach.listings.toLocaleString('en-US')}</b> of {reach.total.toLocaleString('en-US')} active listings right now.</div> : null}
                </div>
                <div><div className="font-semibold" style={{ color: T.textPrimary }}>When</div>{whenText(ad)} <span style={{ color: T.textSecondary }}>({tz})</span> · now: <Pill tone={now.tone}>{now.label}</Pill></div>
                <div>
                  <div className="font-semibold" style={{ color: T.textPrimary }}>Tracking</div>
                  <div style={{ color: T.textSecondary }}>Every tap goes through our counter (/api/ads/go on the website), then straight to the advertiser.</div>
                  {waHref(ad) ? <div className="break-all mt-1"><b>WhatsApp:</b> <span className="font-mono text-[11.5px]">{waHref(ad)}</span></div> : null}
                  {ad.link_url ? (
                    <>
                      <div className="break-all mt-1"><b>Website (desktop):</b> <span className="font-mono text-[11.5px]">{adHref(ad, 'sidebar')}</span></div>
                      <div className="break-all"><b>Website (phones):</b> <span className="font-mono text-[11.5px]">{adHref(ad, 'mobile')}</span></div>
                      <div className="mt-1" style={{ color: T.textSecondary }}>The advertiser sees these visits in their own analytics as source <span className="font-mono">casa-libre</span> / medium <span className="font-mono">property_ad</span> (app taps: content <span className="font-mono">app</span>).</div>
                    </>
                  ) : null}
                </div>
                {report.data?.listings?.[0] ? (
                  <a href={listingUrl(country, report.data.listings[0].id)} target="_blank" rel="noreferrer" className="inline-block underline font-semibold" style={{ color: T.textPrimary }}>See it on a live listing →</a>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      <CancelAdDialog open={cancelOpen} ad={ad} reach={reach?.listings} busy={busy} onClose={() => setCancelOpen(false)} onConfirm={cancelAd} />
      <Toast toast={toast} />
    </div>
  );
}
