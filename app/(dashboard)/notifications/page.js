// App notifications: every push notification the website sent to the mobile app in the active
// country — how many, which kinds (what triggers each and how often), who got them on which
// phone (iPhone / Android), which were opened (tapped), and the full list with each message in
// English (button for the original). Data: lib/pushData.js → lib/pushStats.js.
// Tabs: Overview (this) · Send (write a notification, send now / schedule / test —
// components/push/PushSend.js) · Settings (every automatic notification: on/off, texts, hours,
// limits — components/push/PushSettings.js). Both need migration 035. · Allow (owner 2026-12-06:
// how many phones allowed notifications, after which moment of the app's card, when —
// lib/pushAskData.js → lib/pushAskStats.js; needs buyer migration 036).
import Link from 'next/link';
import { activeCountry } from '@/lib/adminCountry';
import { pushFor } from '@/lib/pushData';
import { PUSH_RANGES, CHANNEL_LABELS } from '@/lib/pushStats';
import { Card, CardNote } from '@/components/AdminCard';
import PushMessage from '@/components/PushMessage';
import PushSend from '@/components/push/PushSend';
import PushSettings from '@/components/push/PushSettings';
import { asksFor } from '@/lib/pushAskData';
import { phonesForMany, pushCountries } from '@/lib/pushPhonesData';
import { phoneTotals } from '@/lib/pushPhones';
import { storeTotals } from '@/lib/storeTotals';
import { STATUS } from '@/lib/pushPhones';
import { afterText } from '@/lib/pushAskStats';

export const dynamic = 'force-dynamic';

const NAMES = { py: 'Paraguay', uy: 'Uruguay', bo: 'Bolivia', ve: 'Venezuela', sv: 'El Salvador' };
const TZ = { py: 'America/Asuncion', bo: 'America/La_Paz', uy: 'America/Montevideo', ve: 'America/Caracas', sv: 'America/El_Salvador' };
const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('en-US'));
const when = (iso, cc) => {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ[cc] || TZ.py, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  } catch { return String(iso).slice(0, 16).replace('T', ' '); }
};
const PHONE = { ios: 'iPhone', android: 'Android', unknown: '—' };
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
// opened count, or "—" while taps aren't tracked yet
const Opened = ({ n, of, on }) => (on ? <>{fmt(n)}{of ? <span className="block text-[11px] text-ink/45">{pct(n, of)}</span> : null}</> : <span className="text-ink/35">—</span>);

function Metric({ label, value, sub }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-ink/55">{label}</p>
      <p className="text-[24px] leading-tight font-bold tabular-nums text-ink mt-0.5">{typeof value === 'string' ? value : fmt(value)}</p>
      {sub ? <p className="text-[11.5px] text-ink/45 mt-0.5">{sub}</p> : null}
    </div>
  );
}

const Team = () => <span className="ml-1.5 align-middle text-[10.5px] font-semibold uppercase tracking-wide px-1.5 py-[1px] rounded bg-[#ECE6DA] text-ink/60">team</span>;
const Phone = ({ p }) => (
  <span className={`inline-block text-[11.5px] font-medium px-2 py-[1px] rounded-full ${p === 'ios' ? 'bg-ink text-paper' : p === 'android' ? 'bg-[#E4F1E9] text-[#0F6E56]' : 'bg-ink/5 text-ink/50'}`}>{PHONE[p] || p}</span>
);

function Kinds({ rows, cc, on }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-ink/10 text-[12px] text-ink/50">
            <th scope="col" className="text-left font-medium px-5 py-2.5">Notification</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Who gets it</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">When it is sent</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">How often</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">Sent</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">People</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">iPhone</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">Android</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">Opened</th>
            <th scope="col" className="text-right font-medium px-5 py-2.5">Last sent</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((k) => (
            <tr key={k.kind} className="border-b border-ink/10 last:border-b-0 align-top">
              <th scope="row" className="text-left font-semibold text-ink px-5 py-2.5 whitespace-nowrap">{k.label}</th>
              <td className="px-3 py-2.5 text-ink/70">{k.who}</td>
              <td className="px-3 py-2.5 text-ink/70 min-w-[200px]">{k.when}</td>
              <td className="px-3 py-2.5 text-ink/70 min-w-[170px]">{k.often}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{fmt(k.sent)}{k.failed ? <span className="block text-[11px] font-normal text-[#B3261E]">{fmt(k.failed)} failed</span> : null}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(k.people)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(k.ios)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(k.android)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums"><Opened n={k.opened} of={k.trackedSent} on={on} /></td>
              <td className="px-5 py-2.5 text-right whitespace-nowrap text-ink/60">{when(k.last, cc)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function People({ rows, cc, on }) {
  if (!rows.length) return <p className="p-5 text-[13px] text-ink/50">Nobody got a notification in this period.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-ink/10 text-[12px] text-ink/50">
            <th scope="col" className="text-left font-medium px-5 py-2.5">Person</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Phone</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">Notifications</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">Opened</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Which ones</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5">Last received</th>
            <th scope="col" className="text-right font-medium px-5 py-2.5" title="Last time the app on their phone checked in (opened while signed in, notifications allowed)">Phone last seen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-b border-ink/10 last:border-b-0 align-top">
              <td className="px-5 py-2.5 min-w-[200px]">
                <p className="font-semibold text-ink">{p.name}{p.team ? <Team /> : null}</p>
                {p.email && p.email !== p.name ? <p className="text-[11.5px] text-ink/50 truncate max-w-[280px]" title={p.email}>{p.email}</p> : null}
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap space-x-1">{p.platforms.length ? p.platforms.map((x) => <Phone key={x} p={x} />) : <Phone p="unknown" />}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{fmt(p.sent)}{p.failed ? <span className="block text-[11px] font-normal text-[#B3261E]">{fmt(p.failed)} failed</span> : null}</td>
              <td className="px-3 py-2.5 text-right tabular-nums"><Opened n={p.opened} on={on} /></td>
              <td className="px-3 py-2.5">
                <div className="flex flex-wrap gap-1">
                  {p.kinds.map((k) => <span key={k.kind} className="text-[11.5px] px-2 py-[1px] rounded-full bg-[#F4EFE6] text-ink/75 whitespace-nowrap">{k.label}{k.n > 1 ? ` ×${k.n}` : ''}</span>)}
                </div>
              </td>
              <td className="px-3 py-2.5 text-right whitespace-nowrap text-ink/60">{when(p.last, cc)}</td>
              <td className="px-5 py-2.5 text-right whitespace-nowrap text-ink/60">{when(p.phoneLastSeen, cc)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Log({ rows, total, cc }) {
  if (!rows.length) return <p className="p-5 text-[13px] text-ink/50">No notifications in this period.</p>;
  const shown = rows;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-ink/10 text-[12px] text-ink/50">
            <th scope="col" className="text-left font-medium px-5 py-2.5">Sent</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">To</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Notification</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Message</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Phone</th>
            <th scope="col" className="text-left font-medium px-3 py-2.5">Result</th>
            <th scope="col" className="text-left font-medium px-5 py-2.5">Opened</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={`${r.at}-${i}`} className="border-b border-ink/10 last:border-b-0 align-top">
              <td className="px-5 py-2.5 whitespace-nowrap text-ink/60">{when(r.at, cc)}</td>
              <td className="px-3 py-2.5 min-w-[160px]"><span className="font-semibold text-ink">{r.name}</span>{r.team ? <Team /> : null}</td>
              <td className="px-3 py-2.5 whitespace-nowrap">{r.label}</td>
              <td className="px-3 py-2.5 min-w-[260px] max-w-[460px]">
                <PushMessage title={r.title} body={r.body} titleEn={r.titleEn} bodyEn={r.bodyEn} />
              </td>
              <td className="px-3 py-2.5"><Phone p={r.platform} /></td>
              <td className="px-3 py-2.5 whitespace-nowrap">
                {r.status === 'ok'
                  ? <span className="text-[12px] font-medium text-[#0F6E56]">Sent</span>
                  : <span className="text-[12px] font-medium text-[#B3261E]" title={r.error || ''}>Failed{r.error ? ` · ${String(r.error).slice(0, 40)}` : ''}</span>}
              </td>
              <td className="px-5 py-2.5 whitespace-nowrap text-[12px]">
                {r.openedAt ? <span className="font-medium text-[#0F6E56]">Opened · {when(r.openedAt, cc)}</span>
                  : r.tracked && r.status === 'ok' ? <span className="text-ink/45">Not opened</span>
                  : <span className="text-ink/35" title="Sent before the app started counting taps">—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > rows.length ? <p className="px-5 py-2.5 text-[11.5px] text-ink/45 border-t border-ink/10">Showing the newest {fmt(rows.length)} of {fmt(total)}. Pick a shorter period to see the rest.</p> : null}
    </div>
  );
}

const TABS = [['overview', 'Overview'], ['allow', 'Allow notifications'], ['send', 'Send a notification'], ['settings', 'Settings']];

const PeriodNav = ({ range, tab, href }) => (
  <nav aria-label="Period" className="inline-flex rounded-full border border-ink/15 bg-white p-1">
    {PUSH_RANGES.map((n) => (
      <Link key={n} href={href ? href(n) : `/notifications?${tab ? `tab=${tab}&` : ''}days=${n}`} aria-current={n === range ? 'page' : undefined}
        className={`px-3.5 py-1.5 rounded-full text-[12.5px] font-medium ${n === range ? 'bg-ink text-paper' : 'text-ink/65 hover:bg-ink/5'}`}>
        {n ? `${n} days` : 'All time'}
      </Link>
    ))}
  </nav>
);

// The app's "Activar notificaciones" card: which moments get phones to allow notifications.
// ---- Live: every phone with the app, its notification state now (lib/pushPhones.js) ----------
const TONE = { good: '#1F6B43', bad: '#8A2B16', muted: 'rgba(17,17,17,0.55)' };
const TONE_BG = { good: '#E4F1E9', bad: '#FBEDE9', muted: '#EFEBE3' };
const StatusPill = ({ s }) => (
  <span className="inline-block text-[11.5px] font-semibold px-2 py-[2px] rounded-full whitespace-nowrap" style={{ background: TONE_BG[STATUS[s]?.tone || 'muted'], color: TONE[STATUS[s]?.tone || 'muted'] }}>{STATUS[s]?.label || s}</span>
);
const STATUS_FILTERS = [['all', 'All'], ['on', 'ON'], ['not_yet', 'Not allowed yet'], ['on_quiet', 'Quiet only (iPhone)'], ['said_no', 'Said no'], ['blocked', 'Blocked'], ['off_app', 'OFF — in the app'], ['off_settings', 'OFF — in phone settings'], ['off_old', 'OFF — reason not recorded'], ['gone', 'App deleted'], ['team', 'Team phones']];
const userHref = (p) => `/analytics?user=${encodeURIComponent(p.userId)}${p.email ? `&email=${encodeURIComponent(p.email)}` : ''}`;

// Filters on top (owner 2026-12-06): all countries by default, Country + Phone filters; every
// number, the phone list and the 30-day cards follow them. f = { ccs, ccSel, os, place, qs }.
function AllowFilters({ f, countries }) {
  const pill = (on) => `px-3 py-1.5 rounded-full text-[12.5px] font-medium ${on ? 'bg-ink text-paper' : 'text-ink/65 hover:bg-ink/5'}`;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <nav aria-label="Country" className="inline-flex flex-wrap rounded-full border border-ink/15 bg-white p-1">
        {[['all', 'All countries'], ...countries.map((c) => [c, NAMES[c] || c.toUpperCase()])].map(([k, l]) => (
          <Link key={k} href={f.qs({ cc: k === 'all' ? null : k, st: null })} aria-current={k === f.ccSel ? 'true' : undefined} className={pill(k === f.ccSel)}>{l}</Link>
        ))}
      </nav>
      <nav aria-label="Phone" className="inline-flex rounded-full border border-ink/15 bg-white p-1">
        {[['all', 'All phones'], ['ios', 'iPhone'], ['android', 'Android']].map(([k, l]) => (
          <Link key={k} href={f.qs({ os: k === 'all' ? null : k, st: null })} aria-current={k === f.os ? 'true' : undefined} className={pill(k === f.os)}>{l}</Link>
        ))}
      </nav>
    </div>
  );
}

// Phones with the app installed NOW (owner 2026-12-07: show this instead of the 12-month store
// downloads, which also count deleted apps and re-downloads). Android = Google Play's own count
// (Active Device Installs, every country). iPhone = iPhones that opened the app and didn't delete
// it, because Apple gives no installed-now number. Team phones included, like Google's count.
// The sum is shown on the page (owner 2026-12-07: "the math is not working"): installed now =
// ON + not allowed yet + OFF (the phones we see, team left out) + team phones + Android phones
// Google counts that haven't opened the app since Nov 2 (the app's "opened" report starts then).
function installedNow(store, phones = []) {
  const seen = phones.filter((p) => p.status !== 'gone');
  const ios = seen.filter((p) => p.platform === 'ios').length;
  const ourAndroid = seen.filter((p) => p.platform === 'android').length;
  const other = seen.length - ios - ourAndroid;   // platform not known yet
  const google = store?.androidActive ?? null;
  const android = google == null ? null : Math.max(google, ourAndroid);
  return {
    ios, android, team: seen.filter((p) => p.team).length,
    unseen: android == null ? null : android - ourAndroid,
    total: android == null ? null : android + ios + other,
  };
}

function LiveNow({ d, f, store }) {
  const t = d.totals;
  const s = store;
  const wantIos = f.os !== 'android';
  const wantAndroid = f.os !== 'ios';
  const inst = installedNow(s, d.phones);
  const instNow = f.os === 'ios' ? inst.ios : f.os === 'android' ? inst.android : inst.total;
  const split = f.os === 'all';
  return (
    <Card title="Right now" sub={`The current state of every phone with the app in ${f.place}${f.os !== 'all' ? ` (${PHONE[f.os]} only)` : ''}${f.days ? ` used in the last ${f.days} days` : ''} — each phone counted once, in the one state it is in today (ON + not allowed yet + OFF = phones with the app). Not added up over time. Team phones left out.`}>
      <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Metric label="Notifications ON" value={t.on} sub={`${pct(t.on, t.phones)}${split ? ` · ${fmt(t.onIos)} iPhone · ${fmt(t.onAndroid)} Android` : ''}`} />
        <Metric label="Not allowed yet" value={t.notYet} sub={`${pct(t.notYet, t.phones)}${t.saidNo ? ` · ${fmt(t.saidNo)} of them said no` : ''}${t.onQuiet ? ` · ${fmt(t.onQuiet)} get quiet notifications only (iPhone)` : ''}`} />
        <Metric label="Turned them OFF" value={t.turnedOff} sub={`${fmt(t.offSettings)} in phone settings · ${fmt(t.offApp)} in the app${t.offOld ? ` · ${fmt(t.offOld)} before Dec 6 (where not recorded)` : ''}`} />
        <Metric label="App deleted" value={t.gone} sub="not counted in phones with the app" />
      </div>
      <div className="px-5 pb-4 pt-3 border-t border-ink/5 grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Metric label={`App installed on phones now${f.os !== 'all' ? ` · ${PHONE[f.os]}` : ''}`} value={instNow} sub={s ? (split ? `${fmt(inst.android)} Android · ${fmt(inst.ios)} iPhone · deleted apps not counted` : 'deleted apps not counted') : 'Loading Google Play’s numbers — refresh in a minute'} />
        {wantAndroid ? <Metric label="Android phones with the app now" value={inst.android} sub="Google Play’s own count, every country" /> : null}
        {wantIos ? <Metric label={`iPhones with the app now${f.ccs.length === 1 ? ` · ${f.place}` : ''}`} value={inst.ios} sub="opened the app and didn’t delete it (Apple gives no installed count)" /> : null}
      </div>
      {inst.total != null && f.ccSel === 'all' && f.os === 'all' && !f.days ? (
        <p className="px-5 pb-2 text-[12.5px] text-ink/70">
          <span className="font-semibold text-ink">{fmt(inst.total)} installed now</span> = {fmt(t.on)} ON + {fmt(t.notYet)} not allowed yet + {fmt(t.turnedOff)} OFF + {fmt(inst.team)} team phones + {fmt(inst.unseen)} Android phones that haven’t opened the app since Nov 2
        </p>
      ) : null}
      <p className="px-5 pb-4 text-[11.5px] text-ink/45">Installed now counts only phones that have the app today: deleted apps and re-downloads are not in it. ON + not allowed yet + OFF are the phones we can see (team left out). Google also counts Android phones that haven’t opened the app since Nov 2, when the app started reporting opens, so we can’t see their notification state until they open it again. The sum is shown for all countries, all phones and all time (Google’s count is every country).{s?.errors?.length ? ` · ${s.errors.join(' · ')}` : ''}</p>
      {d.note ? <p className="px-5 pb-4 text-[12px] text-ink/50">App opens (PostHog) couldn&apos;t load: {d.note}. Phones are counted from notification sign-ups only.</p> : null}
      {d.errors?.length ? <p className="px-5 pb-4 text-[12px]" style={{ color: '#8A2B16' }}>Couldn&apos;t load: {d.errors.join(' · ')}</p> : null}
    </Card>
  );
}

function PhonesList({ d, f, st }) {
  // team phones are never in the list or its counts — only under their own 'Team phones' filter (owner 2026-12-06)
  const real = d.phones.filter((p) => !p.team);
  const teamPhones = d.phones.filter((p) => p.team);
  const counts = Object.fromEntries(STATUS_FILTERS.map(([k]) => [k, k === 'all' ? real.length : k === 'team' ? teamPhones.length : real.filter((p) => p.status === k).length]));
  const rows = st === 'team' ? teamPhones : st === 'all' ? real : real.filter((p) => p.status === st);
  const LIMIT = 500;
  const many = f.ccs.length > 1;
  const cols = many ? 'grid-cols-[1.5fr_0.8fr_0.7fr_0.6fr_1.2fr_1fr_1.5fr]' : 'grid-cols-[1.6fr_0.8fr_0.7fr_1.2fr_1fr_1.6fr]';
  return (
    <Card title="Every phone" sub="Who, which phone and app version, notifications ON / OFF now and when the card can show again. Click a phone for everything it did: each card and the answer, where they turned notifications on or off, tries to turn them off." aside={<CardNote>Last opened first · {fmt(rows.length)} · times in each phone’s country</CardNote>}>
      <div className="px-5 pt-3 pb-1 flex flex-wrap gap-1.5">
        {STATUS_FILTERS.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => (
          <Link key={k} href={f.qs({ st: k === 'all' ? null : k })} aria-current={k === st ? 'true' : undefined}
            className={`text-[12px] font-semibold px-2.5 py-1 rounded-full border ${k === st ? 'bg-ink text-paper border-ink' : 'border-ink/15 text-ink/65 hover:text-ink'}`}>
            {l} <span className="tabular-nums opacity-70">{fmt(counts[k])}</span>
          </Link>
        ))}
      </div>
      <div className="overflow-x-auto">
        <div className={many ? 'min-w-[960px]' : 'min-w-[860px]'}>
          <div className={`grid ${cols} gap-3 px-5 py-2.5 border-b border-ink/10 text-[12px] text-ink/50 font-medium`}>
            <span>Who</span><span>Phone</span><span>App</span>{many ? <span>Country</span> : null}<span>Notifications now</span><span>Last opened</span><span>Card next</span>
          </div>
          {rows.length ? rows.slice(0, LIMIT).map((p) => (
            <details key={`${p.cc}-${p.key}`} className="group border-b border-ink/5 last:border-0">
              <summary className={`grid ${cols} gap-3 px-5 py-2.5 text-[13px] cursor-pointer list-none hover:bg-ink/[0.02] items-center`}>
                <span className="min-w-0 truncate">
                  <span className="inline-block w-3 text-ink/40 group-open:rotate-90 transition-transform">›</span>
                  {p.name ? <>{p.name}{p.team ? <Team /> : null}</> : <span className="text-ink/45">Guest (no account){p.team ? <Team /> : null}</span>}
                </span>
                <span><Phone p={p.platform} /></span>
                <span className="text-ink/65 tabular-nums">{p.version || '—'}</span>
                {many ? <span className="text-ink/65">{NAMES[p.cc] || p.cc.toUpperCase()}</span> : null}
                <span><StatusPill s={p.status} /></span>
                <span className="text-ink/65 whitespace-nowrap tabular-nums">{when(p.lastAt, p.cc)}</span>
                <span className="text-ink/65">{p.next.when ? <>From {when(p.next.when, p.cc)}</> : p.next.text}</span>
              </summary>
              <div className="px-5 pb-4 pt-1 ml-3 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
                <div className="space-y-2">
                  <p className="text-[12.5px]"><span className="text-ink/50">Now: </span><span style={{ color: TONE[p.tone] }} className="font-semibold">{p.text}</span></p>
                  {p.summary.map((l, i) => (
                    <p key={i} className="text-[12.5px]" style={{ color: TONE[l.tone] }}>{l.text}{l.at ? <span className="text-ink/45"> · {when(l.at, p.cc)}</span> : null}</p>
                  ))}
                  <p className="text-[12.5px] text-ink/65"><span className="text-ink/50">Card next: </span>{p.next.when ? <>from {when(p.next.when, p.cc)}, at their next good moment</> : p.next.text}{p.next.kind ? <span className="block text-ink/50">{p.next.kind}</span> : null}</p>
                  <p className="text-[11.5px] text-ink/45">
                    {NAMES[p.cc] || p.cc.toUpperCase()} · using the app since {when(p.firstAt, p.cc)}{p.install ? <> · install <span className="font-mono">…{String(p.install).slice(-6)}</span></> : ' · older app (no install id)'}
                    {p.userId && p.cc === f.active ? <> · <Link href={userHref(p)} className="underline underline-offset-2">Open their activity</Link></> : null}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] font-semibold text-ink/60 mb-1.5">Every notification step (newest first)</p>
                  {p.steps.length ? (
                    <ol className="space-y-1.5">
                      {p.steps.map((s, i) => (
                        <li key={i} className="grid grid-cols-[96px_1fr] gap-2 text-[12.5px]">
                          <span className="text-ink/50 tabular-nums whitespace-nowrap">{when(s.at, p.cc)}</span>
                          <span><span className="font-medium" style={{ color: TONE[s.tone] }}>{s.title}</span>{s.detail ? <span className="text-ink/55"> · {s.detail}</span> : null}</span>
                        </li>
                      ))}
                    </ol>
                  ) : <p className="text-[12.5px] text-ink/50">No steps recorded yet — the card and switch steps are recorded from the Dec 6 app update.</p>}
                </div>
              </div>
            </details>
          )) : <p className="px-5 py-4 text-[13px] text-ink/50">No phones here.</p>}
          {rows.length > LIMIT ? <p className="px-5 py-3 text-[12px] text-ink/50">Showing the {fmt(LIMIT)} most recently opened of {fmt(rows.length)}.</p> : null}
        </div>
      </div>
    </Card>
  );
}

async function AllowTab({ f, range, st = 'all' }) {
  let d = null; let err = null; let ph = null; let phErr = null; let store = null;
  const platform = f.os === 'all' ? null : f.os;
  // the phones first: their team flag also leaves team phones out of the card numbers below
  const phones = phonesForMany(f.ccs, { platform, days: range }).then((x) => { ph = x; }).catch((e) => { phErr = String(e?.message || e).slice(0, 200); });
  await Promise.all([
    // one phone recorded as two installs counts once there too (lib/pushPhones.js joinSplitInstalls)
    phones.then(() => asksFor(f.ccs, range, {
      platform,
      teamInstalls: new Set((ph?.phones || []).filter((p) => p.team).flatMap((p) => p.installs || (p.install ? [p.install] : [])).map(String)),
      sameAs: new Map((ph?.phones || []).flatMap((p) => (p.installs || []).slice(1).map((i) => [String(i), String(p.install)]))),
    }))
      .then((x) => { d = x; }).catch((e) => { err = String(e?.message || e).slice(0, 200); }),
    phones,
    storeTotals().then((x) => { store = x; }).catch(() => {}),
  ]);
  const cc = f.ccs[0];
  const live = ph ? <><LiveNow d={ph} f={f} store={store} /><PhonesList d={ph} f={f} st={st} /></>
    : <p className="rounded-[14px] px-4 py-3 text-[13px]" style={{ background: '#FBEDE9', color: '#8A2B16' }}>Couldn&apos;t load the phones: {phErr}</p>;
  const period = range ? `Last ${range} days` : 'All time';
  if (err) return <>{live}<p className="rounded-[14px] px-4 py-3 text-[13px]" style={{ background: '#FBEDE9', color: '#8A2B16' }}>Couldn&apos;t load: {err}</p></>;
  if (!d?.ready) return <>{live}<p className="rounded-[14px] px-4 py-3 text-[13px]" style={{ background: '#FBF3E0', color: '#6B4E12' }}>Not recording yet in {f.place}: run <span className="font-mono">{d?.migration}</span> on the database. Counting starts with the app update that logs the card.</p></>;
  const t = d.totals;
  return (
    <>
      {live}
      <h2 className="text-[13px] font-semibold uppercase tracking-wide text-ink/45 pt-2">{period}: what the card did</h2>
      <Card title="Phones that allowed notifications" sub={`${period}. Counted when the person says yes on the app's card (or turns the switch on in the Account tab). One phone counts once. Team accounts left out.`}>
        <div className="p-5 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-4">
          <Metric label="New phones allowed" value={t.allowedPhones} sub={`${fmt(t.ios)} iPhone · ${fmt(t.android)} Android`} />
          <Metric label="Signed in when allowing" value={t.signedIn} sub={`${fmt(t.allowedPhones - t.signedIn)} guests`} />
          <Metric label="Phones that saw the card" value={t.shownPhones} sub={`${fmt(t.cardsShown)} times shown`} />
          <Metric label="Said yes" value={t.rate == null ? null : `${Math.round(t.rate * 100)}%`} sub="of phones that saw the card" />
          <Metric label="&quot;Ahora no&quot;" value={t.later} sub="card comes back after 3 days" />
          <Metric label="Said no on the phone" value={t.denied} sub="the system question" />
          <Metric label="Turned off in phone settings" value={t.osOff} sub={`unlinked, nothing sent to them · ${fmt(t.osOn)} turned back on`} />
          <Metric label="Turned off in the app" value={t.appOff} sub={`Account tab switch · ${fmt(t.keptOn)} chose "Keep them on" of ${fmt(t.offAsked)} who tried`} />
        </div>
      </Card>

      <Card title="By moment" aside={<CardNote>{period} · what opened the card</CardNote>}>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink/10 text-[12px] text-ink/50">
              <th scope="col" className="text-left font-medium px-5 py-2.5">Moment</th>
              <th scope="col" className="text-right font-medium px-3 py-2.5">Phones shown</th>
              <th scope="col" className="text-right font-medium px-3 py-2.5">Allowed</th>
              <th scope="col" className="text-right font-medium px-3 py-2.5">Said yes</th>
              <th scope="col" className="text-right font-medium px-3 py-2.5">&quot;Ahora no&quot;</th>
              <th scope="col" className="text-right font-medium px-5 py-2.5">Said no</th>
            </tr></thead>
            <tbody>
              {d.byMoment.length ? d.byMoment.map((r) => (
                <tr key={r.moment} className="border-b border-ink/5 last:border-0">
                  <td className="px-5 py-2.5 text-ink">{r.label}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmt(r.shown)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{fmt(r.allowed)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.rate == null ? '—' : `${Math.round(r.rate * 100)}%`}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmt(r.later)}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{fmt(r.denied)}</td>
                </tr>
              )) : <tr><td colSpan={6} className="px-5 py-4 text-ink/50">Nothing yet in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Every step" sub="Each phone's notification pathway: the card shown, Not now, yes / no, the Account tab switch and its turn-off pop-up, on / off in the phone settings. The same steps are on each user's Messages & activity (Analytics → a user)." aside={<CardNote>Newest first · {fmt(d.logTotal)}{d.logTotal > d.log.length ? ` · latest ${fmt(d.log.length)} shown` : ''}</CardNote>}>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink/10 text-[12px] text-ink/50">
              <th scope="col" className="text-left font-medium px-5 py-2.5">When</th>
              <th scope="col" className="text-left font-medium px-3 py-2.5">Step</th>
              <th scope="col" className="text-left font-medium px-3 py-2.5">Where</th>
              <th scope="col" className="text-left font-medium px-3 py-2.5">Phone</th>
              <th scope="col" className="text-left font-medium px-5 py-2.5">Who</th>
            </tr></thead>
            <tbody>
              {d.log.length ? d.log.map((r, i) => (
                <tr key={`${r.at}-${i}`} className="border-b border-ink/5 last:border-0">
                  <td className="px-5 py-2.5 whitespace-nowrap tabular-nums">{when(r.at, r.cc || cc)}</td>
                  <td className="px-3 py-2.5 font-medium" style={{ color: r.tone === 'good' ? '#1F6B43' : r.tone === 'bad' ? '#8A2B16' : undefined }}>{r.title}</td>
                  <td className="px-3 py-2.5 text-ink/65">{r.detail || '—'}</td>
                  <td className="px-3 py-2.5"><Phone p={r.platform || 'unknown'} />{r.phone ? <span className="ml-1.5 text-[11px] text-ink/40 font-mono">…{r.phone}</span> : null}</td>
                  <td className="px-5 py-2.5">{r.name ? <>{r.name}{r.team ? <Team /> : null}</> : <span className="text-ink/45">Guest (no account)</span>}</td>
                </tr>
              )) : <tr><td colSpan={5} className="px-5 py-4 text-ink/50">Nothing yet in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Each phone that allowed" aside={<CardNote>Newest first · {fmt(d.recentTotal)} · times in each phone’s country</CardNote>}>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink/10 text-[12px] text-ink/50">
              <th scope="col" className="text-left font-medium px-5 py-2.5">When</th>
              <th scope="col" className="text-left font-medium px-3 py-2.5">Moment</th>
              <th scope="col" className="text-left font-medium px-3 py-2.5">After the first card</th>
              <th scope="col" className="text-left font-medium px-3 py-2.5">Phone</th>
              <th scope="col" className="text-left font-medium px-5 py-2.5">Who</th>
            </tr></thead>
            <tbody>
              {d.recent.length ? d.recent.map((r, i) => (
                <tr key={`${r.at}-${i}`} className="border-b border-ink/5 last:border-0">
                  <td className="px-5 py-2.5 whitespace-nowrap tabular-nums">{when(r.at, r.cc || cc)}</td>
                  <td className="px-3 py-2.5">{r.label}</td>
                  <td className="px-3 py-2.5 text-ink/65">{afterText(r.afterMs)}{r.times > 1 ? ` · card seen ${r.times} times` : ''}</td>
                  <td className="px-3 py-2.5"><Phone p={r.platform || 'unknown'} /></td>
                  <td className="px-5 py-2.5">{r.name ? <>{r.name}{r.team ? <Team /> : null}</> : <span className="text-ink/45">Guest (no account)</span>}</td>
                </tr>
              )) : <tr><td colSpan={5} className="px-5 py-4 text-ink/50">No phone allowed notifications in this period yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
function Tabs({ tab }) {
  return (
    <nav aria-label="Notifications sections" className="flex gap-1 border-b border-ink/10">
      {TABS.map(([k, l]) => (
        <Link key={k} href={k === 'overview' ? '/notifications' : `/notifications?tab=${k}`} aria-current={k === tab ? 'page' : undefined}
          className={`px-4 py-2.5 -mb-px text-[13.5px] font-semibold border-b-2 ${k === tab ? 'border-ink text-ink' : 'border-transparent text-ink/50 hover:text-ink'}`}>
          {l}
        </Link>
      ))}
    </nav>
  );
}

export default async function NotificationsPage({ searchParams }) {
  const cc = activeCountry();
  const tab = ['send', 'settings', 'allow'].includes(searchParams?.tab) ? searchParams.tab : 'overview';
  if (tab === 'allow') {
    const raw = Number(searchParams?.days);
    // All time by default here (every phone); a period = only phones used in it (owner 2026-12-06)
    const range = PUSH_RANGES.includes(raw) && searchParams?.days != null ? raw : 0;
    // all countries by default; ?cc=py|bo|… and ?os=ios|android filter everything (owner 2026-12-06)
    const countries = pushCountries();
    const ccSel = countries.includes(searchParams?.cc) ? searchParams.cc : 'all';
    const os = ['ios', 'android'].includes(searchParams?.os) ? searchParams.os : 'all';
    const st = STATUS_FILTERS.some(([k]) => k === searchParams?.st) ? searchParams.st : 'all';
    const cur = { days: range ? String(range) : null, cc: ccSel === 'all' ? null : ccSel, os: os === 'all' ? null : os, st: st === 'all' ? null : st };
    const qs = (over = {}) => {
      const p = new URLSearchParams({ tab: 'allow' });
      for (const [k, v] of Object.entries({ ...cur, ...over })) if (v != null && v !== '') p.set(k, v);
      return `/notifications?${p.toString()}`;
    };
    const f = { ccs: ccSel === 'all' ? countries : [ccSel], ccSel, os, days: range, active: cc, qs, place: ccSel === 'all' ? 'all countries' : (NAMES[ccSel] || ccSel.toUpperCase()) };
    return (
      <div className="max-w-[1320px] space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[28px] font-bold tracking-head text-ink">Notifications</h1>
            <p className="text-[13.5px] text-ink/55 mt-0.5">Every phone with the app in {f.place}{os !== 'all' ? ` (${PHONE[os]})` : ''}: notifications ON or OFF right now and why, and everything each phone did — then which moments in the app get phones to allow them.</p>
          </div>
          <PeriodNav range={range} tab="allow" href={(n) => qs({ days: n ? String(n) : null })} />
        </header>
        <Tabs tab="allow" />
        <AllowFilters f={f} countries={countries} />
        <AllowTab f={f} range={range} st={st} />
      </div>
    );
  }
  if (tab !== 'overview') {
    return (
      <div className="max-w-[1320px] space-y-6">
        <header>
          <h1 className="text-[28px] font-bold tracking-head text-ink">Notifications</h1>
          <p className="text-[13.5px] text-ink/55 mt-0.5">{tab === 'send' ? `Write a notification and send it to the Casa-Libre app in ${NAMES[cc] || cc.toUpperCase()}: now, later, or a test to your own phone first.` : `Every automatic notification in ${NAMES[cc] || cc.toUpperCase()}: switch it on or off, change its text, hours and how often.`}</p>
        </header>
        <Tabs tab={tab} />
        {tab === 'send' ? <PushSend /> : <PushSettings />}
      </div>
    );
  }
  const raw = Number(searchParams?.days);
  const range = PUSH_RANGES.includes(raw) && searchParams?.days != null ? raw : 30;
  let d = null; let err = null; let ph = null; let store = null;
  // phones ON now: the SAME count as Allow notifications → ON (owner 2026-12-06: "Allow says 27,
  // Overview says 22") — each phone once, team phones and quiet-only iPhones left out
  await Promise.all([
    pushFor(cc, range).then((x) => { d = x; }).catch((e) => { err = String(e?.message || e).slice(0, 200); }),
    phonesForMany(pushCountries()).then((x) => { ph = x; }).catch(() => {}),
    storeTotals().then((x) => { store = x; }).catch(() => {}),
  ]);
  const inst = ph ? installedNow(store, ph.phones) : null;
  const here = ph ? phoneTotals(ph.phones.filter((p) => p.cc === cc)) : null;
  const onHere = ph ? ph.phones.filter((p) => p.cc === cc && !p.team && p.status === 'on') : [];
  const period = range ? `Last ${range} days` : 'All time';
  const offTotal = d ? Object.values(d.phones.off).reduce((a, b) => a + b, 0) : 0;
  const on = !!d?.tracking?.since;

  return (
    <div className="max-w-[1320px] space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-head text-ink">Notifications</h1>
          <p className="text-[13.5px] text-ink/55 mt-0.5">Notifications sent to the Casa-Libre app (iPhone and Android) in {NAMES[cc] || cc.toUpperCase()}: which kinds, how often, and who got them.</p>
        </div>
        <PeriodNav range={range} />
      </header>
      <Tabs tab="overview" />

      {err ? <p className="rounded-[14px] px-4 py-3 text-[13px]" style={{ background: '#FBEDE9', color: '#8A2B16' }}>Couldn&apos;t load the notifications: {err}</p> : null}

      {d ? (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <Card title="Sent" sub={`${period}. One notification per phone.`}>
              <div className="p-5 grid grid-cols-2 sm:grid-cols-5 gap-4">
                <Metric label="Notifications sent" value={d.totals.sent} sub={d.totals.failed ? `${fmt(d.totals.failed)} failed` : 'none failed'} />
                <Metric label="People reached" value={d.totals.people} />
                <Metric label="To iPhones" value={d.totals.ios} />
                <Metric label="To Android" value={d.totals.android} />
                <Metric label="Opened (tapped)" value={on ? d.totals.opened : null}
                  sub={on ? `${pct(d.totals.opened, d.totals.trackedSent)} of ${fmt(d.totals.trackedSent)} sent since taps are counted` : 'Not counted yet: needs the app update'} />
              </div>
            </Card>
            <Card title="Phones with notifications ON" sub={`Right now, each phone counted once — the same numbers as the Allow notifications tab (ON). Team phones and quiet-only iPhones are left out.`}>
              <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
                {here ? <>
                  <Metric label={`Notifications ON — ${NAMES[cc] || cc.toUpperCase()}`} value={here.on} sub={`${fmt(here.onIos)} iPhone · ${fmt(here.onAndroid)} Android`} />
                  <Metric label="Notifications ON — all countries" value={ph.totals.on} sub={`${fmt(ph.totals.onIos)} iPhone · ${fmt(ph.totals.onAndroid)} Android`} />
                  <Metric label="With an account" value={new Set(onHere.filter((p) => p.userId).map((p) => p.userId)).size} sub={NAMES[cc] || cc.toUpperCase()} />
                  <Metric label="Guest phones (no account)" value={onHere.filter((p) => !p.userId).length} sub={NAMES[cc] || cc.toUpperCase()} />
                </> : <>
                  <Metric label="Phones linked" value={d.phones.registered} sub={`${fmt(d.phones.ios)} iPhone · ${fmt(d.phones.android)} Android (the phone list didn’t load)`} />
                  <Metric label="People with an account" value={d.phones.people} />
                  <Metric label="Guest phones (no account)" value={d.phones.guests ?? 0} />
                </>}
                <Metric label="Guest → account" value={d.phones.fromGuest ?? 0}
                  sub={`allowed as a guest, then signed in · ${fmt(d.phones.fromGuestNewAccounts ?? 0)} created a new account`} />
                <Metric label="Never got one" value={d.phones.neverNotified} sub="registered, nothing sent yet" />
                <Metric label="Switched off in the app" value={offTotal}
                  sub={Object.entries(d.phones.off).map(([c, n]) => `${CHANNEL_LABELS[c]} ${n}`).join(' · ')} />
                {inst ? <Metric label="App installed on phones now — all countries" value={inst.total}
                  sub={store ? `${fmt(inst.android)} Android (Google Play) · ${fmt(inst.ios)} iPhone · deleted apps not counted` : 'Loading Google Play’s numbers — refresh in a minute'} /> : null}
              </div>
            </Card>
          </div>

          <Card title="What we send" aside={<CardNote>{period} · every kind the website can send</CardNote>}>
            <Kinds rows={d.kinds} cc={cc} on={on} />
          </Card>

          <Card title="Who got them" aside={<CardNote>{fmt(d.people.length)} {d.people.length === 1 ? 'person' : 'people'} · {period.toLowerCase()}</CardNote>}>
            <People rows={d.people} cc={cc} on={on} />
          </Card>

          <Card title="Every notification" aside={<CardNote>Newest first · in English{d.translated ? '' : ' when the translation answers'} · times in {NAMES[cc] || cc.toUpperCase()} time</CardNote>}>
            <Log rows={d.recent} total={d.recentTotal} cc={cc} />
          </Card>

          <p className="text-[11.5px] text-ink/40">
            &quot;Sent&quot; = accepted by Expo for Apple / Google. &quot;Opened&quot; = the person tapped it (the app reports each tap{on ? `; counted since ${when(d.tracking.since, cc)}` : ' once the app update with tap counting is out'}); a notification seen but not tapped can&apos;t be counted. Messages are machine-translated to English; &quot;See original&quot; shows the exact words sent.
            &quot;Failed&quot; = refused (for example, the app was removed from that phone — that phone is then dropped). Team accounts are marked <Team />. Removed phones (signed out, uninstalled, switched off in the app or in the phone&apos;s settings): {fmt(d.phones.removed)}.
          </p>
        </>
      ) : null}
    </div>
  );
}
