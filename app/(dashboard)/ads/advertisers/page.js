'use client';
// Advertisers → Clients: one card per advertising client we have onboarded (all placements with the
// same advertiser name), with its logo, placements, and how they did. Click a card for its full page.
// Data: GET /api/ads/stats (ad_stats_daily + ad_campaigns).
import { useState } from 'react';
import Link from 'next/link';
import { T, CARD, PageHeader, Pill, Banner, btnPrimary } from '@/components/automations/ui';
import { useAdsData, Logo, absLogo } from '@/components/ads/ui';
import { AdsTabs } from '@/components/ads/tabs';
import { RANGES, Toggle } from '@/components/ads/AdAnalytics';
import { COLORS } from '@/components/ads/charts';
import { COUNTRY_NAMES, COUNTRY_TZ, advertiserSlug, statusNow } from '@/lib/adsAdmin';

const n = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => `${(Number(v || 0) * 100).toFixed(v && v < 0.1 ? 2 : 1)}%`;

export default function AdvertisersPage() {
  const [days, setDays] = useState(30);
  const { data, error, loading } = useAdsData(`/api/ads/stats?days=${days}`);
  const country = data?.country || 'py';
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const list = data?.list || [];
  const perf = new Map((data?.ads || []).map((a) => [a.id, a]));

  const groups = new Map();
  for (const ad of list) {
    const slug = advertiserSlug(ad.advertiser);
    const g = groups.get(slug) || { slug, name: ad.advertiser, logo: null, ads: [], live: 0, cancelled: 0, views: 0, viewers: 0, waClicks: 0, siteClicks: 0, clicks: 0, lastDay: '' };
    const p = perf.get(ad.id) || {};
    g.ads.push(ad); g.logo = g.logo || ad.logo_url;
    if (statusNow(ad, { tz }).label === 'Showing now') g.live += 1;
    if (ad.status === 'cancelled') g.cancelled += 1;
    for (const k of ['views', 'viewers', 'waClicks', 'siteClicks', 'clicks']) g[k] += Number(p[k]) || 0;
    if ((p.lastDay || '') > g.lastDay) g.lastDay = p.lastDay;
    groups.set(slug, g);
  }
  const rows = [...groups.values()].sort((a, b) => b.live - a.live || b.clicks - a.clicks || a.name.localeCompare(b.name));
  const maxClicks = Math.max(1, ...rows.map((r) => r.clicks));

  return (
    <div className="space-y-5">
      <AdsTabs active="advertisers" />
      <PageHeader
        title="Advertisers — Clients"
        sub={`Every advertising client on property pages in ${COUNTRY_NAMES[country] || country}. Open one for its full analytics: listings, neighbourhoods, visitors, IPs, accounts and every click.`}
        action={<div className="flex flex-wrap items-center gap-2"><Toggle value={days} onChange={setDays} options={RANGES} /><Link href="/ads/settings" className={btnPrimary}>+ New placement</Link></div>}
      />
      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data?.pending ? <Banner tone="warning"><b>Advertiser placements are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run migrations 031–033 (buyer portal repo).</Banner> : null}
      {loading && !data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading…</div> : null}
      {data && !data.pending && !rows.length ? <div className="rounded-[14px] p-8 text-center text-[13px]" style={{ ...CARD, color: T.textMuted }}>No clients yet — create a placement in Placements.</div> : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((g) => (
          <Link key={g.slug} href={`/ads/advertisers/${g.slug}`} className="block rounded-[16px] bg-white p-5 transition-shadow hover:shadow-md" style={CARD}>
            <div className="flex items-center gap-3">
              <Logo src={absLogo(country, g.logo)} />
              <div className="min-w-0 flex-1">
                <div className="text-[16px] font-bold truncate" style={{ color: T.textPrimary }}>{g.name}</div>
                <div className="text-[12px]" style={{ color: T.textSecondary }}>{g.ads.length} placement{g.ads.length === 1 ? '' : 's'}{g.lastDay ? ` · last view ${g.lastDay}` : ''}</div>
              </div>
              {g.live ? <Pill tone="success">{g.live} live</Pill> : g.cancelled === g.ads.length ? <Pill tone="danger">Cancelled</Pill> : <Pill tone="neutral">Not showing</Pill>}
            </div>
            <div className="grid grid-cols-4 gap-2 mt-4">
              {[['Views', n(g.views)], ['WhatsApp', n(g.waClicks)], ['Website', n(g.siteClicks)], ['Click rate', g.views ? pct(g.clicks / g.views) : '—']].map(([l, v]) => (
                <div key={l}>
                  <div className="text-[10px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{l}</div>
                  <div className="text-[17px] font-bold tabular-nums" style={{ color: T.textPrimary }}>{v}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 h-[8px] rounded-full overflow-hidden flex" style={{ background: T.bgSurface }} title={`${n(g.waClicks)} WhatsApp · ${n(g.siteClicks)} website`}>
              <span style={{ width: `${(g.waClicks / maxClicks) * 100}%`, background: COLORS.wa }} />
              <span style={{ width: `${(g.siteClicks / maxClicks) * 100}%`, background: COLORS.site }} />
            </div>
            <div className="mt-3 text-[12.5px] font-semibold" style={{ color: T.textPrimary }}>Open analytics →</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
