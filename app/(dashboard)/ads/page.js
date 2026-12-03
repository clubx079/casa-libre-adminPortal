'use client';
// Ads → Performance (active country): how the property-page ads do. Views (the card was at least
// half on screen), clicks, click rate and people reached, per ad / advertiser, per day, per
// neighbourhood and per place on the page. Data: ad_stats_daily (country DB, migration 031),
// filled by the website's /api/ads/event. Settings live on /ads/settings.
import { useState } from 'react';
import Link from 'next/link';
import { T, CARD, PageHeader, Pill, btnPrimary, Banner } from '@/components/automations/ui';
import { Stat, TableBox, useDevData } from '@/components/developers/ui';
import { COUNTRY_NAMES } from '@/lib/devpackAdmin';
import { PLACEMENT_SHORT, COUNTRY_TZ, statusNow, whereText, whenText, adHref, waHref } from '@/lib/adsAdmin';

const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All time']];
const n = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => `${(Number(v || 0) * 100).toFixed(v && v < 0.1 ? 2 : 1)}%`;
const td = 'px-4 py-2.5 text-[13px] whitespace-nowrap';

export default function AdsPerformancePage() {
  const [days, setDays] = useState(30);
  const [pick, setPick] = useState('');
  const { data, error, loading } = useDevData(`/api/ads/stats?days=${days}`);
  const country = data?.country || 'py';
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const list = data?.list || [];
  const byId = new Map(list.map((a) => [a.id, a]));
  const t = data?.totals;
  const maxDay = Math.max(1, ...(data?.days || []).map((d) => d.views));
  const live = list.filter((a) => statusNow(a, { tz }).label === 'Showing now').length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ads — Performance"
        sub={`Property-page ads in ${COUNTRY_NAMES[country] || country}: views, clicks and who they reached.`}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-full p-[3px]" style={{ border: `1px solid ${T.borderLight}` }}>
              {RANGES.map(([d, l]) => (
                <button key={d} type="button" onClick={() => setDays(d)} className="px-3 py-1.5 rounded-full text-[12px] font-semibold"
                  style={days === d ? { background: T.primary, color: '#fff' } : { color: T.textSecondary }}>{l}</button>
              ))}
            </div>
            <Link href="/ads/settings" className={btnPrimary}>Settings</Link>
          </div>
        )}
      />

      {error ? <Banner>Could not load: {error}</Banner> : null}
      {data?.pending ? (
        <Banner tone="warning"><b>Ads are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Run <span className="font-mono">migrations/031_ads.sql</span> (buyer portal repo) on this country&apos;s database, then reload.</Banner>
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
            <Stat label="Ads showing now" value={`${live} / ${list.length}`} hint={`${data.advertisers.length} advertiser${data.advertisers.length === 1 ? '' : 's'}`} />
          </div>

          <section className="space-y-2">
            <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>Per ad</h2>
            <TableBox head={['Advertiser / ad', 'Now', 'Views', 'WhatsApp chats', 'Website visits', 'All clicks', 'Click rate', 'People (views)', 'Last view', '']} minWidth={980}
              empty={data.ads.length ? null : 'No ads yet — create one in Settings.'}>
              {data.ads.map((a) => {
                const ad = byId.get(a.id);
                const now = ad ? statusNow(ad, { tz }) : { tone: 'neutral', label: 'Deleted' };
                return (
                  <tr key={a.id} className="border-t cursor-pointer hover:bg-black/[.02]" style={{ borderColor: T.borderLight, background: pick === a.id ? T.bgSurface : undefined }} onClick={() => setPick(pick === a.id ? '' : a.id)}>
                    <td className={td}><div className="font-semibold" style={{ color: T.textPrimary }}>{a.advertiser || '—'}</div><div className="text-[12px]" style={{ color: T.textSecondary }}>{a.name}</div></td>
                    <td className={td}><Pill tone={now.tone}>{now.label}</Pill></td>
                    <td className={`${td} tabular-nums`}>{n(a.views)}</td>
                    <td className={`${td} tabular-nums`}>{n(a.waClicks)} <span className="text-[11.5px]" style={{ color: T.textMuted }}>· {n(a.waPeople)} ppl</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.siteClicks)} <span className="text-[11.5px]" style={{ color: T.textMuted }}>· {n(a.sitePeople)} ppl</span></td>
                    <td className={`${td} tabular-nums`}>{n(a.clicks)}</td>
                    <td className={`${td} tabular-nums`}>{a.views ? pct(a.ctr) : '—'}</td>
                    <td className={`${td} tabular-nums`}>{n(a.viewers)}</td>
                    <td className={td} style={{ color: T.textSecondary }}>{a.lastDay || '—'}</td>
                    <td className={td}><span className="text-[12px] underline" style={{ color: T.textSecondary }}>{pick === a.id ? 'hide' : 'details'}</span></td>
                  </tr>
                );
              })}
            </TableBox>
            {pick && byId.get(pick) ? (() => {
              const ad = byId.get(pick);
              const wa = waHref(ad);
              return (
                <div className="rounded-[14px] p-4 text-[12.5px] space-y-1.5" style={{ ...CARD, background: T.bgSurface, color: T.textBody }}>
                  <div><b>“{ad.title}”</b> · {ad.advertiser}</div>
                  <div><b>Where:</b> {whereText(ad)}</div>
                  <div><b>When:</b> {whenText(ad)}</div>
                  <div className="pt-1"><b>Tracking</b> — every button tap goes through our counter (/api/ads/go), then on to the advertiser:</div>
                  {wa ? <div className="break-all"><b>WhatsApp:</b> <span className="font-mono text-[11.5px]">{wa}</span></div> : null}
                  {ad.link_url ? (
                    <>
                      <div className="break-all"><b>Website (desktop):</b> <span className="font-mono text-[11.5px]">{adHref(ad, 'sidebar')}</span></div>
                      <div className="break-all"><b>Website (phones):</b> <span className="font-mono text-[11.5px]">{adHref(ad, 'mobile')}</span></div>
                      <div style={{ color: T.textSecondary }}>The advertiser sees these visits in their own Google Analytics as source <span className="font-mono">casa-libre</span> / medium <span className="font-mono">property_ad</span>.</div>
                    </>
                  ) : null}
                  <Link href="/ads/settings" className="inline-block mt-1 underline font-semibold">Edit in Settings</Link>
                </div>
              );
            })() : null}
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
              <TableBox head={['Neighbourhood', 'Views', 'Clicks', 'Click rate']} minWidth={360} empty={data.areas.length ? null : 'No data yet.'}>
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
