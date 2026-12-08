'use client';
// Advertisers → Overview (active country): how all our advertising clients' property-page placements do. Click an ad for its own page
// (/ads/<id>: Analytics / Settings / Preview / Cancel), an advertiser for theirs (/ads/advertisers/<slug>). Views (the card was at least
// half on screen), clicks, click rate and people reached, per ad / advertiser, per day, per
// neighbourhood and per place on the page. Data: ad_stats_daily (country DB, migration 031),
// filled by the website's /api/ads/event. Settings live on /ads/settings.
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AdsTabs } from '@/components/ads/tabs';
import { T, CARD, PageHeader, Pill, btnPrimary, Banner } from '@/components/automations/ui';
import { Stat, TableBox, useAdsData } from '@/components/ads/ui';
import { COUNTRY_NAMES, PLACEMENT_SHORT, COUNTRY_TZ, statusNow, advertiserSlug } from '@/lib/adsAdmin';

const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All time']];
const n = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => `${(Number(v || 0) * 100).toFixed(v && v < 0.1 ? 2 : 1)}%`;
const td = 'px-4 py-2.5 text-[13px] whitespace-nowrap';

export default function AdsPerformancePage() {
  const [days, setDays] = useState(30);
  const router = useRouter();
  const { data, error, loading } = useAdsData(`/api/ads/stats?days=${days}`);
  const country = data?.country || 'py';
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const list = data?.list || [];
  const byId = new Map(list.map((a) => [a.id, a]));
  const t = data?.totals;
  const maxDay = Math.max(1, ...(data?.days || []).map((d) => d.views));
  const live = list.filter((a) => statusNow(a, { tz }).label === 'Showing now').length;

  return (
    <div className="space-y-5">
      <AdsTabs active="overview" />
      <PageHeader
        title="Advertisers — Overview"
        sub={`Our advertising clients on property pages in ${COUNTRY_NAMES[country] || country}: views, clicks and who they reached.`}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-full p-[3px]" style={{ border: `1px solid ${T.borderLight}` }}>
              {RANGES.map(([d, l]) => (
                <button key={d} type="button" onClick={() => setDays(d)} className="px-3 py-1.5 rounded-full text-[12px] font-semibold"
                  style={days === d ? { background: T.primary, color: '#fff' } : { color: T.textSecondary }}>{l}</button>
              ))}
            </div>
            <Link href="/ads/settings" className={btnPrimary}>+ New placement</Link>
          </div>
        )}
      />

      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data?.pending ? (
        <Banner tone="warning"><b>Advertiser placements are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run <span className="font-mono">migrations/031_ads.sql</span> (buyer portal repo) on this country&apos;s database, then reload.</Banner>
      ) : null}
      {loading && !data ? <div className="text-[13px]" style={{ color: T.textMuted }}>Loading…</div> : null}

      {t ? (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <Stat label="Views" value={n(t.views)} hint="card at least half on screen" />
            <Stat label="WhatsApp chats opened" value={n(t.waClicks)} hint={`${n(t.waPeople)} people · tapped “Chatear por WhatsApp”`} />
            <Stat label="Website visits" value={n(t.siteClicks)} hint={`${n(t.sitePeople)} people · sent with UTM tags`} />
            <Stat label="Click rate" value={pct(t.ctr)} hint={`all clicks (${n(t.clicks)}) ÷ views`} />
            <Stat label="People reached" value={n(t.viewers)} hint="different visitors per day, added up" />
            <Stat label="Placements showing now" value={`${live} / ${list.length}`} hint={`${data.advertisers.length} advertiser${data.advertisers.length === 1 ? '' : 's'}`} />
          </div>

          {(() => {
            // Website (desktop + phone browsers) vs the mobile app, from the placement of each view / click
            const sum = (rows) => rows.reduce((o, r) => { for (const k of ['views', 'clicks', 'waClicks', 'siteClicks', 'viewers']) o[k] += r[k] || 0; return o; }, { views: 0, clicks: 0, waClicks: 0, siteClicks: 0, viewers: 0 });
            const web = sum(data.placements.filter((p) => p.placement !== 'app')); const app = sum(data.placements.filter((p) => p.placement === 'app'));
            const share = (a, b) => (a + b ? `${Math.round((a / (a + b)) * 100)}%` : '—');
            return (
              <section className="rounded-[14px] bg-white p-4" style={CARD}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                  <h2 className="text-[13.5px] font-semibold" style={{ color: T.textPrimary }}>Website vs mobile app</h2>
                  <span className="text-[11.5px]" style={{ color: T.textMuted }}>open a placement or client to filter every chart by source</span>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {[['Website', '#2A78D6', web, app], ['Mobile app', '#111111', app, web]].map(([label, color, o, other]) => (
                    <div key={label} className="rounded-[12px] p-3.5" style={{ border: `1px solid ${T.borderLight}` }}>
                      <div className="inline-flex items-center gap-2 text-[13.5px] font-bold" style={{ color: T.textPrimary }}><span className="w-[10px] h-[10px] rounded-[3px]" style={{ background: color }} />{label}</div>
                      <div className="grid grid-cols-4 gap-2 mt-2">
                        {[['Views', o.views, other.views], ['WhatsApp', o.waClicks, other.waClicks], ['Website visits', o.siteClicks, other.siteClicks], ['Click rate', null, null]].map(([l, v, ov]) => (
                          <div key={l}>
                            <div className="text-[10px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{l}</div>
                            <div className="text-[17px] font-bold tabular-nums" style={{ color: T.textPrimary }}>{v == null ? (o.views ? pct(o.clicks / o.views) : '—') : n(v)}</div>
                            {v != null ? <div className="text-[11px]" style={{ color: T.textMuted }}>{share(v, ov)} of all</div> : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          <section className="space-y-2">
            <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Per placement — click one for its full page</h2>
            <TableBox head={['Client / placement', 'Now', 'Views', 'WhatsApp chats', 'Website visits', 'All clicks', 'Click rate', 'People (views)', 'Last view', '']} minWidth={980}
              empty={data.ads.length ? null : 'No placements yet — create one in Placements.'}>
              {data.ads.map((a) => {
                const ad = byId.get(a.id);
                const now = ad ? statusNow(ad, { tz }) : { tone: 'neutral', label: 'Deleted' };
                return (
                  <tr key={a.id} className={`border-t ${ad ? 'cursor-pointer hover:bg-black/[.02]' : ''}`} style={{ borderColor: T.borderLight }} onClick={() => { if (ad) router.push(`/ads/${a.id}`); }}>
                    <td className={td}>
                      {a.advertiser ? <Link href={`/ads/advertisers/${advertiserSlug(a.advertiser)}`} onClick={(e) => e.stopPropagation()} className="font-semibold hover:underline" style={{ color: T.textPrimary }}>{a.advertiser}</Link> : <div className="font-semibold">—</div>}
                      <div className="text-[12px]" style={{ color: T.textSecondary }}>{a.name}</div>
                    </td>
                    <td className={td}><Pill tone={now.tone}>{now.label}</Pill></td>
                    <td className={`${td} tabular-nums`}>{n(a.views)}</td>
                    <td className={`${td} tabular-nums`}>{n(a.waClicks)} <span className="text-[11.5px]" style={{ color: T.textMuted }}>· {n(a.waPeople)} ppl</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.siteClicks)} <span className="text-[11.5px]" style={{ color: T.textMuted }}>· {n(a.sitePeople)} ppl</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.clicks)}</td>
                    <td className={`${td} tabular-nums`}>{a.views ? pct(a.ctr) : '—'}</td>
                    <td className={`${td} tabular-nums`}>{n(a.viewers)}</td>
                    <td className={td} style={{ color: T.textSecondary }}>{a.lastDay || '—'}</td>
                    <td className={td}>{ad ? <span className="text-[12px] font-semibold underline" style={{ color: T.textPrimary }}>Open →</span> : null}</td>
                  </tr>
                );
              })}
            </TableBox>
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            <section className="space-y-2">
              <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Per day (UTC)</h2>
              <div className="rounded-[14px] bg-white p-4 space-y-1.5" style={CARD}>
                {data.days.length === 0 ? <div className="text-[13px] py-6 text-center" style={{ color: T.textMuted }}>No views in this period yet.</div> : null}
                {data.days.slice(-31).map((d) => (
                  <div key={d.day} className="grid grid-cols-[86px_minmax(0,1fr)_120px] items-center gap-3 text-[12.5px]">
                    <span className="tabular-nums" style={{ color: T.textSecondary }}>{d.day}</span>
                    <span className="h-[10px] rounded-full" style={{ background: T.bgSurface }}>
                      <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (d.views / maxDay) * 100)}%`, background: T.primary }} />
                    </span>
                    <span className="tabular-nums text-right" style={{ color: T.textBody }}>{n(d.views)} views · {n(d.clicks)} clicks</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Place on the page</h2>
              <TableBox head={['Placement', 'Views', 'Clicks', 'Click rate']} minWidth={360} empty={data.placements.length ? null : 'No data yet.'}>
                {data.placements.map((p) => (
                  <tr key={p.placement} className="border-t" style={{ borderColor: T.borderLight }}>
                    <td className={td}>{PLACEMENT_SHORT[p.placement] || p.placement}</td>
                    <td className={`${td} tabular-nums`}>{n(p.views)}</td>
                    <td className={`${td} tabular-nums`}>{n(p.clicks)}</td>
                    <td className={`${td} tabular-nums`}>{p.views ? pct(p.ctr) : '—'}</td>
                  </tr>
                ))}
              </TableBox>
              <h2 className="text-[11px] font-mono uppercase tracking-label pt-3" style={{ color: T.textMuted }}>Top neighbourhoods</h2>
              <TableBox head={['Neighbourhood', 'Views', 'WhatsApp', 'Website', 'All clicks', 'Click rate']} minWidth={560} empty={data.areas.length ? null : 'No data yet.'}>
                {data.areas.slice(0, 15).map((a) => (
                  <tr key={`${a.city}|${a.barrio}`} className="border-t" style={{ borderColor: T.borderLight }}>
                    <td className={td}>{a.barrio || '(no neighbourhood)'}<span style={{ color: T.textMuted }}>{a.city ? ` · ${a.city}` : ''}</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.views)}</td>
                    <td className={`${td} tabular-nums`}>{n(a.waClicks)} <span className="text-[11.5px]" style={{ color: T.textMuted }}>· {n(a.waPeople)} ppl</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.siteClicks)} <span className="text-[11.5px]" style={{ color: T.textMuted }}>· {n(a.sitePeople)} ppl</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.clicks)}</td>
                    <td className={`${td} tabular-nums`}>{a.views ? pct(a.ctr) : '—'}</td>
                  </tr>
                ))}
              </TableBox>
            </section>
          </div>
          <p className="text-[11.5px]" style={{ color: T.textMuted }}>
            Bots and link previews are not counted. A view counts once per page when at least half of the card is on screen. {data.since ? `Since ${data.since}.` : 'All time.'}
          </p>
        </>
      ) : null}
    </div>
  );
}
