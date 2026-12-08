'use client';
// Advertisers → Clients → <advertiser>: everything one advertiser's ads did in the active country
// (all its ads together) — components/ads/AdAnalytics.js. Each ad has its own page, /ads/<id>.
// Data: GET /api/ads/advertisers/<slug> (visitor details need buyer migration 033).
import { useState } from 'react';
import Link from 'next/link';
import { T, PageHeader, Banner, btnPrimary } from '@/components/automations/ui';
import { useAdsData, Logo, absLogo } from '@/components/ads/ui';
import { AdsTabs } from '@/components/ads/tabs';
import AdAnalytics, { RANGES, SOURCE_OPTIONS, Toggle } from '@/components/ads/AdAnalytics';
import { COUNTRY_NAMES, COUNTRY_TZ, statusNow } from '@/lib/adsAdmin';

export default function AdvertiserPage({ params }) {
  const slug = params.slug;
  const [days, setDays] = useState(30);
  const [source, setSource] = useState('all');   // all | web | app
  const { data, error, loading } = useAdsData(`/api/ads/advertisers/${encodeURIComponent(slug)}?days=${days}&source=${source}`);
  const country = data?.country || 'py';
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const ads = data?.ads || [];
  const live = ads.filter((a) => statusNow(a, { tz }).label === 'Showing now').length;

  return (
    <div className="space-y-5">
      <AdsTabs active="advertisers" />
      <Link href="/ads/advertisers" className="inline-block text-[12.5px] underline" style={{ color: T.textSecondary }}>← All clients</Link>
      <PageHeader
        title={<span className="inline-flex items-center gap-3"><Logo src={absLogo(country, ads.find((a) => a.logo_url)?.logo_url)} /><span>{data?.advertiser || slug}</span></span>}
        sub={data?.ads ? `${ads.length} placement${ads.length === 1 ? '' : 's'} · ${live} showing now · ${COUNTRY_NAMES[country] || country}` : 'Client'}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <Toggle value={source} onChange={setSource} options={SOURCE_OPTIONS} />
            <Toggle value={days} onChange={setDays} options={RANGES} />
            <Link href="/ads/settings" className={btnPrimary}>Settings</Link>
          </div>
        )}
      />
      {error === 'not_found' ? <Banner>No client called “{slug}” in this country. Switch country or pick one from <Link href="/ads/advertisers" className="underline">Clients</Link>.</Banner> : null}
      {error && error !== 'not_found' ? <Banner>Could not load: {error}</Banner> : null}
      {data?.pending ? <Banner tone="warning"><b>Advertiser placements are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run migrations 031–033 (buyer portal repo).</Banner> : null}
      {data && !data.pending && data.visitorData === false ? (
        <Banner tone="warning"><b>Visitor details are off.</b> Run <span className="font-mono">migrations/033_ad_visitors.sql</span> (buyer portal repo) on this country&apos;s database to record each visitor&apos;s IP, location, device and account. Counts below still work.</Banner>
      ) : null}
      {data?.capped ? <Banner tone="warning">Very busy period — only the newest 200,000 events are counted. Pick a shorter range.</Banner> : null}
      {source !== 'all' && data?.totals ? <Banner tone="info">Showing <b>{source === 'app' ? 'mobile app' : source === 'email' ? 'email campaign' : 'website'}</b> traffic only. <button type="button" className="underline" onClick={() => setSource('all')}>Show all traffic</button></Banner> : null}
      {loading && !data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading…</div> : null}
      {data?.totals ? <AdAnalytics data={data} fileName={`${slug}${source === 'all' ? '' : `-${source}`}`} showAds source={source} onSource={setSource} /> : null}
    </div>
  );
}
