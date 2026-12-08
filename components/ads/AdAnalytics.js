'use client';
// The analytics block of an advertiser page (/ads/advertisers/<slug>) and of an ad's page
// (/ads/<id>, Analytics tab). data = GET /api/ads/advertisers/<slug> or /api/ads/<id>/report.
// Views, people, WhatsApp chats and website visits (UTM-tagged); every day; when people come
// (weekday × hour, parts of the day); which listings / neighbourhoods / cities they came from;
// where the visitors are (IP location), devices, IP addresses, signed-in accounts; every click.
// Staff only — share totals with the advertiser, never IPs or account details.
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { T, CARD, Pill, btnSecondary, inputCls } from '@/components/automations/ui';
import { Stat, TableBox } from '@/components/ads/ui';
import { ChartCard, StackBars, HBars, ShareStrip, Legend, Heatmap, COLORS } from '@/components/ads/charts';
import { COUNTRY_NAMES, COUNTRY_LABEL, COUNTRY_TZ, PLACEMENT_SHORT, SOURCES, statusNow, whereText, clickLogCsv, WEEKDAYS } from '@/lib/adsAdmin';
import { listingUrl } from '@/lib/buyerSite';

export const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All time']];
export const SOURCE_OPTIONS = [['all', 'All traffic'], ['web', 'Website'], ['app', 'Mobile app'], ['email', 'Email campaign']];
const SRC_COLOR = { web: '#2A78D6', app: '#111111', email: '#B4690E' };
const SERIES_SPLIT = [{ key: 'webViews', label: 'Website views', color: SRC_COLOR.web }, { key: 'appViews', label: 'Mobile app views', color: SRC_COLOR.app }];
const SERIES_SPLIT_CLICKS = [{ key: 'webClicks', label: 'Website clicks', color: SRC_COLOR.web }, { key: 'appClicks', label: 'Mobile app clicks', color: SRC_COLOR.app }];
const n = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => `${(Number(v || 0) * 100).toFixed(v && v < 0.1 ? 2 : 1)}%`;
const td = 'px-4 py-2.5 text-[13px] whitespace-nowrap';
const DEVICE_COLORS = { iPhone: '#111111', Android: '#1FA855', iPad: '#6250D6', Windows: '#2A78D6', Mac: '#8A8173', Linux: '#EB6834', Other: '#C9BFAE' };
const PLACE_COLORS = { sidebar: '#2A78D6', mobile: '#1FA855', app: '#111111' };
const WD = Object.fromEntries(WEEKDAYS.map(([d, l]) => [Number(d), l]));
const SERIES_CLICKS = [{ key: 'wa', label: 'WhatsApp chats', color: COLORS.wa }, { key: 'site', label: 'Website visits', color: COLORS.site }];
const SERIES_VIEWS = [{ key: 'views', label: 'Views', color: '#8A8173' }];
const SEGS = [{ key: 'wa', label: 'WhatsApp', color: COLORS.wa }, { key: 'site', label: 'Website', color: COLORS.site }];
const HEAT_COLOR = { people: '17,17,17', views: '138,129,115', clicks: '31,168,85' };

const DAY_SERIES = { clicks: SERIES_CLICKS, views: SERIES_VIEWS, split: SERIES_SPLIT, splitClicks: SERIES_SPLIT_CLICKS };
const place = (r) => [r.city, r.region && r.region !== r.city ? r.region : null, COUNTRY_LABEL[r.country] || r.country].filter(Boolean).join(', ') || 'Unknown';
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function Toggle({ value, onChange, options }) {
  return (
    <div className="flex rounded-full p-[3px]" style={{ border: `1px solid ${T.borderLight}` }}>
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className="px-3 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap"
          style={value === v ? { background: T.primary, color: '#fff' } : { color: T.textSecondary }}>{l}</button>
      ))}
    </div>
  );
}

function Sec({ title, children, right }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Who({ user }) {
  if (!user) return <span style={{ color: T.textMuted }}>Not signed in</span>;
  const phone = String(user.phone || '').replace(/\D/g, '');
  return (
    <div className="leading-tight">
      <div className="font-semibold" style={{ color: T.textPrimary }}>{user.name || '(no name)'}</div>
      <div className="text-[11.5px]" style={{ color: T.textSecondary }}>
        {user.email || '—'}{phone ? <> · <a className="underline" href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">{user.phone}</a></> : null}
      </div>
    </div>
  );
}

// Website vs mobile app, side by side (always both, whatever the filter). Click one to see only it.
function SourceCompare({ sources, source, onSource }) {
  if (!sources) return null;
  const rows = [['Views', 'views'], ['People reached', 'people'], ['WhatsApp chats', 'wa'], ['Website visits', 'site'], ['All clicks', 'clicks'], ['Signed-in clickers', 'signedIn']];
  const both = (k) => (sources.web[k] || 0) + (sources.app[k] || 0);
  return (
    <section className="bg-white p-4" style={{ border: `1px solid ${T.borderLight}`, borderRadius: 14 }}>
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="text-[13.5px] font-semibold" style={{ color: T.textPrimary }}>Website vs mobile app</h3>
          <p className="text-[11.5px] mt-0.5" style={{ color: T.textMuted }}>Where the traffic and the leads (WhatsApp chats, website visits) came from. Click a side to see only its numbers below.</p>
        </div>
        <Legend items={[{ label: 'Website (desktop + phone browsers)', color: SRC_COLOR.web }, { label: 'Mobile app (iPhone + Android)', color: SRC_COLOR.app }]} />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {['web', 'app'].map((k) => {
          const o = sources[k]; const on = source === k;
          return (
            <button key={k} type="button" onClick={() => onSource(on ? 'all' : k)} className="text-left rounded-[12px] p-4 transition-colors"
              style={{ background: on ? T.bgSurface : '#fff', border: `1.5px solid ${on ? SRC_COLOR[k] : T.borderLight}` }}>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[14px] font-bold" style={{ color: T.textPrimary }}><span className="w-[10px] h-[10px] rounded-[3px]" style={{ background: SRC_COLOR[k] }} />{SOURCES[k]}</span>
                <span className="text-[11.5px]" style={{ color: T.textSecondary }}>{on ? 'showing only this ✓' : 'show only this'}</span>
              </div>
              <div className="grid grid-cols-3 gap-x-3 gap-y-2 mt-3">
                {rows.map(([l, key]) => (
                  <div key={key}>
                    <div className="text-[10px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{l}</div>
                    <div className="text-[17px] font-bold tabular-nums" style={{ color: T.textPrimary }}>{n(o[key])}{both(key) ? <span className="text-[11px] font-normal ml-1" style={{ color: T.textMuted }}>{Math.round((o[key] / both(key)) * 100)}%</span> : null}</div>
                  </div>
                ))}
              </div>
              <div className="text-[11.5px] mt-2" style={{ color: T.textSecondary }}>Click rate {o.views ? pct(o.ctr) : '—'} · {n(o.waPeople)} people chatted · {n(o.sitePeople)} visited the site</div>
            </button>
          );
        })}
      </div>
      <div className="grid gap-2 sm:grid-cols-3 mt-4">
        {[['Views', 'views'], ['WhatsApp chats', 'wa'], ['Website visits', 'site']].map(([l, key]) => (
          <div key={key}>
            <div className="text-[11px] mb-1" style={{ color: T.textSecondary }}>{l}</div>
            <ShareStrip parts={['web', 'app'].map((k) => ({ label: SOURCES[k], value: sources[k][key] || 0, color: SRC_COLOR[k] }))} />
          </div>
        ))}
      </div>
    </section>
  );
}

// Clicks on the advertiser's link inside our email campaigns (buyer /e/<campaign>/<link>). Emails
// have no ad "views", so this is clicks only and is kept out of the website/app comparison.
function EmailClicks({ sources, source, onSource }) {
  const o = sources?.email;
  if (!o || !o.clicks) return null;
  const on = source === 'email';
  return (
    <section className="bg-white p-4" style={{ border: `1.5px solid ${on ? SRC_COLOR.email : T.borderLight}`, borderRadius: 14 }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="inline-flex items-center gap-2 text-[13.5px] font-semibold" style={{ color: T.textPrimary }}><span className="w-[10px] h-[10px] rounded-[3px]" style={{ background: SRC_COLOR.email }} />Email campaign</h3>
          <p className="text-[11.5px] mt-0.5" style={{ color: T.textMuted }}>People who clicked this advertiser&apos;s link in a Casa-Libre email and went to their website.</p>
        </div>
        <button type="button" onClick={() => onSource(on ? 'all' : 'email')} className="text-[11.5px] underline" style={{ color: T.textSecondary }}>{on ? 'showing only this ✓' : 'show only this'}</button>
      </div>
      <div className="grid grid-cols-3 gap-3 mt-3">
        {[['Website visits', o.site], ['People', o.sitePeople], ['Signed-in', o.signedIn]].map(([l, v]) => (
          <div key={l}>
            <div className="text-[10px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{l}</div>
            <div className="text-[17px] font-bold tabular-nums" style={{ color: T.textPrimary }}>{n(v)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

const Btn = ({ target }) => (target === 'whatsapp'
  ? <Pill tone="success">WhatsApp</Pill>
  : target === 'site' ? <Pill tone="info">Website</Pill> : <Pill tone="neutral">Click</Pill>);

export default function AdAnalytics({ data, fileName = 'ad', showAds = false, source = 'all', onSource = () => {} }) {
  const [dayMetric, setDayMetric] = useState('clicks');
  const [hourMetric, setHourMetric] = useState('clicks');
  const [heatMetric, setHeatMetric] = useState('people');
  const [q, setQ] = useState('');
  const [btn, setBtn] = useState('all');
  const [shown, setShown] = useState(100);
  const country = data?.country || 'py';
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const t = data?.totals;
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const log = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.log || []).filter((r) => (btn === 'all' || r.target === btn) && (!s || [r.ip, r.city, r.region, r.country, r.device, SOURCES[r.source], r.user?.name, r.user?.email, r.user?.phone, r.listing?.title, r.listing?.city, r.listing?.barrio]
      .some((v) => String(v || '').toLowerCase().includes(s))));
  }, [data, q, btn]);

  if (!t) return null;
  const download = () => {
    const blob = new Blob([`﻿${clickLogCsv(log)}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fileName}-clicks-${country}-${data.range ? `${data.range}d` : 'all'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const tickEvery = Math.max(1, Math.ceil((data.days?.length || 1) / 12));
  const partMax = Math.max(1, ...data.dayparts.map((d) => d.views + d.clicks));
  const topPart = [...data.dayparts].sort((a, b) => (b.views + b.clicks) - (a.views + a.clicks))[0];
  const local = COUNTRY_NAMES[country] || country;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Views" value={n(t.views)} hint="card at least half on screen" />
        <Stat label="People reached" value={n(t.people)} hint="by account, else IP + device" />
        <Stat label="WhatsApp chats" value={n(t.wa)} hint={`${n(t.waPeople)} different people`} />
        <Stat label="Website visits" value={n(t.site)} hint={`${n(t.sitePeople)} people · UTM-tagged`} />
        <Stat label="Click rate" value={t.views ? pct(t.ctr) : '—'} hint={`${n(t.clicks)} clicks ÷ views`} />
        <Stat label="Signed-in clickers" value={n(t.signedIn)} hint="name, email or phone below" />
      </div>

      <SourceCompare sources={data.sources} source={source} onSource={onSource} />
      <EmailClicks sources={data.sources} source={source} onSource={onSource} />

      <ChartCard
        title="Every day"
        sub={`${{ clicks: 'WhatsApp chats + website visits', views: 'Views of the card', split: 'Views: website vs mobile app', splitClicks: 'Clicks: website vs mobile app' }[dayMetric]} per day (${local} time)`}
        right={<div className="flex flex-wrap items-center gap-3"><Legend items={DAY_SERIES[dayMetric]} /><Toggle value={dayMetric} onChange={setDayMetric} options={[['clicks', 'Clicks'], ['views', 'Views'], ['split', 'Web vs app'], ['splitClicks', 'Clicks web vs app']]} /></div>}
      >
        <StackBars rows={data.days} series={DAY_SERIES[dayMetric]} height={220} tickEvery={tickEvery} xLabel={(r) => shortDay(r.day)}
          tip={(r) => (<><b>{shortDay(r.day)}</b><div>Views: {n(r.views)} <span style={{ color: T.textMuted }}>(web {n(r.webViews)} · app {n(r.appViews)})</span></div><div style={{ color: COLORS.wa }}>WhatsApp: {n(r.wa)}</div><div style={{ color: COLORS.site }}>Website visits: {n(r.site)}</div><div>Clicks: web {n(r.webClicks)} · app {n(r.appClicks)}{r.emailClicks ? ` · email ${n(r.emailClicks)}` : ''}</div><div>Click rate: {r.views ? pct((r.wa + r.site) / r.views) : '—'}</div></>)} />
      </ChartCard>

      <ChartCard title="When visitors come" sub={`Weekday × hour, ${local} time — hover a square`}
        right={<Toggle value={heatMetric} onChange={setHeatMetric} options={[['people', 'People'], ['views', 'Views'], ['clicks', 'Clicks']]} />}>
        <Heatmap heat={data.heat} metric={heatMetric} color={HEAT_COLOR[heatMetric]} />
      </ChartCard>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ChartCard title="Hour of the day" sub={`${local} time — when people see and tap the card`}
          right={<Toggle value={hourMetric} onChange={setHourMetric} options={[['clicks', 'Clicks'], ['views', 'Views']]} />}>
          <StackBars rows={data.hours} series={hourMetric === 'clicks' ? SERIES_CLICKS : SERIES_VIEWS} height={190} tickEvery={3} xLabel={(r) => `${String(r.hour).padStart(2, '0')}h`}
            tip={(r) => (<><b>{String(r.hour).padStart(2, '0')}:00–{String(r.hour).padStart(2, '0')}:59</b><div>Views: {n(r.views)}</div><div style={{ color: COLORS.wa }}>WhatsApp: {n(r.wa)}</div><div style={{ color: COLORS.site }}>Website: {n(r.site)}</div></>)} />
        </ChartCard>
        <ChartCard title="Part of the day" sub={topPart && topPart.views + topPart.clicks ? `Most traffic: ${topPart.label.toLowerCase()} (${topPart.range})` : 'views + clicks'}>
          <div className="space-y-3">
            {data.dayparts.map((d) => (
              <div key={d.key} className="text-[12.5px]">
                <div className="flex items-baseline justify-between gap-2">
                  <span style={{ color: T.textPrimary }}><b>{d.label}</b> <span className="text-[11px]" style={{ color: T.textMuted }}>{d.range}</span></span>
                  <span className="tabular-nums text-[12px]" style={{ color: T.textBody }}>{n(d.views)} views · {n(d.clicks)} clicks</span>
                </div>
                <div className="mt-1 h-[8px] rounded-full overflow-hidden flex" style={{ background: T.bgSurface }}>
                  <span style={{ width: `${(d.views / partMax) * 100}%`, background: '#C9BFAE' }} />
                  <span style={{ width: `${(d.wa / partMax) * 100}%`, background: COLORS.wa }} />
                  <span style={{ width: `${(d.site / partMax) * 100}%`, background: COLORS.site }} />
                </div>
              </div>
            ))}
            <Legend items={[{ label: 'Views', color: '#C9BFAE' }, { label: 'WhatsApp', color: COLORS.wa }, { label: 'Website', color: COLORS.site }]} />
          </div>
        </ChartCard>
      </div>

      <ChartCard title="Day of the week" sub="clicks (bar) · views">
        <div className="grid gap-x-8 sm:grid-cols-2">
          <HBars rows={[1, 2, 3, 4].map((d) => data.weekdays[d])} label={(r) => WD[r.weekday]} value={(r) => r.clicks} max={Math.max(1, ...data.weekdays.map((w) => w.clicks))}
            right={(r) => <>{n(r.clicks)} clicks <span style={{ color: T.textMuted }}>· {n(r.views)} views</span></>} limit={7} />
          <HBars rows={[5, 6, 0].map((d) => data.weekdays[d])} label={(r) => WD[r.weekday]} value={(r) => r.clicks} max={Math.max(1, ...data.weekdays.map((w) => w.clicks))}
            right={(r) => <>{n(r.clicks)} clicks <span style={{ color: T.textMuted }}>· {n(r.views)} views</span></>} limit={7} />
        </div>
      </ChartCard>

      <div className="grid gap-5 lg:grid-cols-2">
        <ChartCard title="Listing neighbourhoods" sub="where the listing was when the card was seen / tapped" right={<Legend items={SERIES_CLICKS} />}>
          <HBars rows={data.areas} label={(r) => r.barrio || '(whole city)'} sub={(r) => r.city} value={(r) => r.clicks} segments={SEGS}
            right={(r) => <>{n(r.clicks)} clicks <span style={{ color: T.textMuted }}>· {n(r.views)} views</span></>} empty="No clicks or views yet." />
        </ChartCard>
        <ChartCard title="Listing cities" sub="all neighbourhoods of each city together" right={<Legend items={SERIES_CLICKS} />}>
          <HBars rows={data.cities} label={(r) => r.city || '(no city)'} value={(r) => r.clicks} segments={SEGS}
            right={(r) => <>{n(r.clicks)} clicks <span style={{ color: T.textMuted }}>· {n(r.views)} views · {r.views ? pct(r.ctr) : '—'}</span></>} empty="No clicks or views yet." />
        </ChartCard>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard title="Where the visitors are" sub="from their IP address (city when Cloudflare sends it) — different people">
          <HBars rows={data.visitorPlaces} label={place} value={(r) => r.people} right={(r) => <>{n(r.people)} people <span style={{ color: T.textMuted }}>· {n(r.clicks)} clicks</span></>}
            empty={data.visitorData ? 'No visitors yet.' : 'Needs migration 033.'} />
        </ChartCard>
        <div className="space-y-5">
          <ChartCard title="Devices" sub="share of people">
            <ShareStrip parts={data.devices.map((d) => ({ label: d.device || 'Unknown', value: d.people, color: DEVICE_COLORS[d.device] || '#E7E1D6' }))} />
          </ChartCard>
          <ChartCard title="Where on Casa-Libre" sub="share of views">
            <ShareStrip parts={data.placements.map((p) => ({ label: PLACEMENT_SHORT[p.placement] || 'Unknown', value: p.views, color: PLACE_COLORS[p.placement] || '#E7E1D6' }))} />
          </ChartCard>
          <ChartCard title="Visitor countries" sub="different people">
            <HBars rows={data.visitorCountries} label={(r) => COUNTRY_LABEL[r.country] || r.country || 'Unknown'} value={(r) => r.people} limit={6}
              right={(r) => <>{n(r.people)} <span style={{ color: T.textMuted }}>· {n(r.clicks)} clicks</span></>} />
          </ChartCard>
        </div>
      </div>

      <Sec title={`Listings the people came from (${n(data.listings.length)})`}>
        <TableBox head={['Listing', 'Neighbourhood', 'Views', 'WhatsApp', 'Website', 'Click rate', 'People', '']} minWidth={980}
          empty={data.listings.length ? null : 'No listing data yet.'}>
          {data.listings.slice(0, 50).map((l) => (
            <tr key={l.id} className="border-t" style={{ borderColor: T.borderLight }}>
              <td className={`${td} max-w-[320px]`}><div className="truncate font-semibold" style={{ color: T.textPrimary }}>{l.title || '(listing removed)'}</div><div className="text-[11px] font-mono" style={{ color: T.textMuted }}>{l.id.slice(0, 8)}</div></td>
              <td className={td}>{l.barrio || '—'}<span style={{ color: T.textMuted }}>{l.city ? ` · ${l.city}` : ''}</span></td>
              <td className={`${td} tabular-nums`}>{n(l.views)}</td>
              <td className={`${td} tabular-nums`} style={{ color: l.wa ? COLORS.wa : undefined }}>{n(l.wa)}</td>
              <td className={`${td} tabular-nums`} style={{ color: l.site ? COLORS.site : undefined }}>{n(l.site)}</td>
              <td className={`${td} tabular-nums`}>{l.views ? pct(l.ctr) : '—'}</td>
              <td className={`${td} tabular-nums`}>{n(l.people)}</td>
              <td className={td}>
                <a href={listingUrl(country, l.id)} target="_blank" rel="noreferrer" className="underline text-[12px]" style={{ color: T.textSecondary }}>site</a>
                <Link href={`/properties/${l.id}`} className="underline text-[12px] ml-2" style={{ color: T.textSecondary }}>admin</Link>
              </td>
            </tr>
          ))}
        </TableBox>
        {data.listings.length > 50 ? <p className="text-[11.5px]" style={{ color: T.textMuted }}>Top 50 of {n(data.listings.length)} listings. The CSV has every click.</p> : null}
      </Sec>

      <Sec title={`Signed-in people who saw or tapped the card (${n(data.accounts.length)})`}>
        <TableBox head={['Person', 'WhatsApp', 'Website', 'Views', 'IP addresses', 'Last seen']} minWidth={900}
          empty={data.accounts.length ? null : data.visitorData ? 'No signed-in visitors yet — most people browse without an account.' : 'Needs migration 033.'}>
          {data.accounts.slice(0, 100).map((a) => (
            <tr key={a.user.id} className="border-t" style={{ borderColor: T.borderLight }}>
              <td className={td}><Who user={a.user} /></td>
              <td className={`${td} tabular-nums`} style={{ color: a.wa ? COLORS.wa : undefined }}>{n(a.wa)}</td>
              <td className={`${td} tabular-nums`} style={{ color: a.site ? COLORS.site : undefined }}>{n(a.site)}</td>
              <td className={`${td} tabular-nums`}>{n(a.views)}</td>
              <td className={`${td} font-mono text-[11.5px]`}>{a.ips.slice(0, 2).join(', ')}{a.ips.length > 2 ? ` +${a.ips.length - 2}` : ''}</td>
              <td className={td} style={{ color: T.textSecondary }}>{a.last ? when(a.last) : '—'}</td>
            </tr>
          ))}
        </TableBox>
      </Sec>

      <Sec title={`IP addresses (${n(data.ips.length)})`}>
        <TableBox head={['IP address', 'Location', 'Device', 'Views', 'WhatsApp', 'Website', 'Accounts', 'Last seen']} minWidth={980}
          empty={data.ips.length ? null : data.visitorData ? 'No visitors yet.' : 'Needs migration 033.'}>
          {data.ips.slice(0, 100).map((r) => (
            <tr key={r.ip} className="border-t" style={{ borderColor: T.borderLight }}>
              <td className={`${td} font-mono text-[12px]`}>{r.ip}</td>
              <td className={td}>{place(r)}</td>
              <td className={td}>{r.device || '—'}</td>
              <td className={`${td} tabular-nums`}>{n(r.views)}</td>
              <td className={`${td} tabular-nums`} style={{ color: r.wa ? COLORS.wa : undefined }}>{n(r.wa)}</td>
              <td className={`${td} tabular-nums`} style={{ color: r.site ? COLORS.site : undefined }}>{n(r.site)}</td>
              <td className={td}>{r.users.length ? r.users.map((u) => u.name || u.email || u.phone).join(', ') : <span style={{ color: T.textMuted }}>—</span>}</td>
              <td className={td} style={{ color: T.textSecondary }}>{r.last ? when(r.last) : '—'}</td>
            </tr>
          ))}
        </TableBox>
      </Sec>

      <Sec title={`Every click (${n(log.length)}${data.log.length >= 2000 ? ', newest 2,000' : ''})`}
        right={(
          <div className="flex flex-wrap items-center gap-2">
            <Toggle value={btn} onChange={(v) => { setBtn(v); setShown(100); }} options={[['all', 'All'], ['whatsapp', 'WhatsApp'], ['site', 'Website']]} />
            <input value={q} onChange={(e) => { setQ(e.target.value); setShown(100); }} placeholder="Search IP, city, name, listing…" className={`${inputCls} !w-[240px] !py-1.5 !text-[12.5px]`} />
            <button type="button" onClick={download} disabled={!log.length} className={btnSecondary} style={{ borderColor: T.borderLight }}>Download CSV</button>
          </div>
        )}>
        <TableBox head={['When', 'Button', 'Source', 'Person', 'Visitor location', 'IP / device', 'From listing']} minWidth={1180}
          empty={log.length ? null : 'No clicks match.'}>
          {log.slice(0, shown).map((r, i) => (
            <tr key={`${r.at}-${i}`} className="border-t align-top" style={{ borderColor: T.borderLight }}>
              <td className={td} style={{ color: T.textSecondary }}>{when(r.at)}</td>
              <td className={td}><Btn target={r.target} /></td>
              <td className={td}><span className="inline-flex items-center gap-1.5"><span className="w-[8px] h-[8px] rounded-[2px]" style={{ background: SRC_COLOR[r.source] || '#ccc' }} /><b style={{ color: T.textPrimary }}>{SOURCES[r.source] || '—'}</b></span>{r.source === 'web' && r.placement ? <div className="text-[11.5px]" style={{ color: T.textMuted }}>{PLACEMENT_SHORT[r.placement] || r.placement}</div> : null}</td>
              <td className={td}><Who user={r.user} /></td>
              <td className={td}>{r.ip || r.country ? place(r) : <span style={{ color: T.textMuted }}>—</span>}</td>
              <td className={td}><div className="font-mono text-[11.5px]">{r.ip || '—'}</div><div className="text-[11.5px]" style={{ color: T.textMuted }}>{r.device || ''}</div></td>
              <td className={`${td} max-w-[280px]`}>
                {r.listing ? (
                  <>
                    <a href={listingUrl(country, r.listing.id)} target="_blank" rel="noreferrer" className="block truncate underline" style={{ color: T.textPrimary }}>{r.listing.title || r.listing.id.slice(0, 8)}</a>
                    <div className="text-[11.5px]" style={{ color: T.textMuted }}>{[r.listing.barrio, r.listing.city].filter(Boolean).join(' · ') || '—'}</div>
                  </>
                ) : <span style={{ color: T.textMuted }}>—</span>}
              </td>
            </tr>
          ))}
        </TableBox>
        {log.length > shown ? <button type="button" onClick={() => setShown(shown + 200)} className={btnSecondary} style={{ borderColor: T.borderLight }}>Show 200 more</button> : null}
      </Sec>

      {showAds ? (
        <Sec title={`This client's placements (${data.ads.length})`}>
          <TableBox head={['Placement', 'Now', 'Views', 'WhatsApp', 'Website', 'Click rate', 'Where', '']} minWidth={1000}>
            {data.ads.map((ad) => {
              const perf = data.perAd.find((x) => x.id === ad.id) || {};
              const now = statusNow(ad, { tz });
              return (
                <tr key={ad.id} className="border-t" style={{ borderColor: T.borderLight }}>
                  <td className={td}><Link href={`/ads/${ad.id}`} className="font-semibold hover:underline" style={{ color: T.textPrimary }}>{ad.name}</Link><div className="text-[12px]" style={{ color: T.textSecondary }}>“{ad.title}”</div></td>
                  <td className={td}><Pill tone={now.tone}>{now.label}</Pill></td>
                  <td className={`${td} tabular-nums`}>{n(perf.views)}</td>
                  <td className={`${td} tabular-nums`}>{n(perf.wa)}</td>
                  <td className={`${td} tabular-nums`}>{n(perf.site)}</td>
                  <td className={`${td} tabular-nums`}>{perf.views ? pct(perf.ctr) : '—'}</td>
                  <td className={`${td} max-w-[300px] truncate`} title={whereText(ad)}>{whereText(ad)}</td>
                  <td className={td}><Link href={`/ads/${ad.id}`} className="underline text-[12px]" style={{ color: T.textSecondary }}>open</Link></td>
                </tr>
              );
            })}
          </TableBox>
        </Sec>
      ) : null}

      <div className="rounded-[14px] p-4 text-[12px] leading-relaxed" style={{ ...CARD, background: T.bgSurface, color: T.textSecondary }}>
        <b style={{ color: T.textPrimary }}>How this is counted.</b> A view = the advertiser card at least half on screen (website) or shown (app), once per listing page.
        Every WhatsApp / website tap is counted on our server before the person is sent on, so ad blockers don&apos;t hide it; website visits also carry
        UTM tags (<span className="font-mono">utm_source=casa-libre</span>, <span className="font-mono">utm_medium=property_ad</span>) for the advertiser&apos;s own analytics.
        Bots and link previews are skipped. Location comes from the IP address. Name / email / phone only when the person was signed in.
        <b style={{ color: T.textPrimary }}> Staff only:</b> share totals and charts with the advertiser, not IP addresses or people&apos;s details.
        {data.since ? ` Since ${data.since}.` : ' All time.'}
      </div>
    </div>
  );
}
