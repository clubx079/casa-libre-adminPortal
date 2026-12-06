'use client';
// Ads charts — plain SVG / HTML (no chart library), in the admin palette. Used by the advertiser
// page (/ads/advertisers/<slug>). Every chart has a hover tooltip and a legend.
import { useEffect, useRef, useState } from 'react';
import { T } from '@/components/automations/ui';

export const COLORS = { wa: '#1FA855', site: '#2A78D6', views: '#C9BFAE', ink: '#111111' };
const GRID = '#EFE9DE';
const n = (v) => Number(v || 0).toLocaleString('en-US');

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const x = v / p;
  return (x <= 1 ? 1 : x <= 2 ? 2 : x <= 2.5 ? 2.5 : x <= 5 ? 5 : 10) * p;
}

export function Legend({ items }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-[11.5px]" style={{ color: T.textSecondary }}>
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block w-[10px] h-[10px] rounded-[3px]" style={{ background: it.color }} />{it.label}
        </span>
      ))}
    </div>
  );
}

export function ChartCard({ title, sub, right, children, className = '' }) {
  return (
    <section className={`bg-white p-4 ${className}`} style={{ border: `1px solid ${T.borderLight}`, borderRadius: 14 }}>
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="text-[13.5px] font-semibold" style={{ color: T.textPrimary }}>{title}</h3>
          {sub ? <p className="text-[11.5px] mt-0.5" style={{ color: T.textMuted }}>{sub}</p> : null}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function Tip({ x, width, children }) {
  if (x == null) return null;
  const left = Math.min(Math.max(4, x + 12), width - 196);
  return (
    <div className="absolute top-0 z-10 pointer-events-none text-[11.5px] leading-snug px-3 py-2 rounded-lg shadow-md"
      style={{ left, width: 188, background: '#fff', border: `1px solid ${T.borderLight}`, color: T.textBody }}>
      {children}
    </div>
  );
}

// Vertical stacked bars. rows: [{ ...values }], series: [{ key, label, color }],
// xLabel(row) → tick text, tip(row) → tooltip content, tickEvery → label every N bars.
export function StackBars({ rows = [], series = [], xLabel = () => '', tip, height = 190, tickEvery = 1, empty = 'No data in this period yet.' }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const total = (r) => series.reduce((s, k) => s + (Number(r[k.key]) || 0), 0);
  const max = niceMax(Math.max(0, ...rows.map(total)));
  const padL = 34; const padB = 22; const padT = 8;
  const innerW = Math.max(10, w - padL - 4); const innerH = height - padB - padT;
  const step = rows.length ? innerW / rows.length : innerW;
  const bw = Math.max(2, Math.min(28, step * 0.72));
  const y = (v) => padT + innerH - (v / max) * innerH;
  const hasData = rows.some((r) => total(r) > 0);
  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label="bar chart">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={w - 4} y1={y(max * f)} y2={y(max * f)} stroke={GRID} />
            <text x={padL - 6} y={y(max * f) + 3.5} textAnchor="end" fontSize="10" fill={T.textMuted}>{n(Math.round(max * f * 10) / 10)}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          let acc = 0;
          const x = padL + i * step + (step - bw) / 2;
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={padL + i * step} y={padT} width={step} height={innerH} fill={hover === i ? 'rgba(17,17,17,.04)' : 'transparent'} />
              {series.map((s) => {
                const v = Number(r[s.key]) || 0;
                if (!v) return null;
                const y1 = y(acc + v); const y0 = y(acc); acc += v;
                return <rect key={s.key} x={x} y={y1} width={bw} height={Math.max(1, y0 - y1)} rx={bw > 6 ? 2 : 0} fill={s.color} />;
              })}
              {i % tickEvery === 0 ? <text x={x + bw / 2} y={height - 6} textAnchor="middle" fontSize="10" fill={T.textMuted}>{xLabel(r, i)}</text> : null}
            </g>
          );
        })}
      </svg>
      {!hasData ? <div className="absolute inset-0 flex items-center justify-center text-[12.5px]" style={{ color: T.textMuted }}>{empty}</div> : null}
      {hover != null && rows[hover] && tip ? <Tip x={padL + hover * step + step / 2} width={w}>{tip(rows[hover])}</Tip> : null}
    </div>
  );
}

// Horizontal bars, one line each: label + sub, a bar split by series, and the value text.
// rows: [{ ... }], value(row) → bar length, segments: [{ key, color, label }] (parts of the bar).
export function HBars({ rows = [], label, sub, value, segments, right, max: maxIn, limit = 12, empty = 'No data yet.' }) {
  const [all, setAll] = useState(false);
  const list = all ? rows : rows.slice(0, limit);
  const max = maxIn || Math.max(1, ...rows.map(value));
  if (!rows.length) return <div className="text-[12.5px] py-6 text-center" style={{ color: T.textMuted }}>{empty}</div>;
  return (
    <div className="space-y-2.5">
      {list.map((r, i) => {
        const v = value(r);
        return (
          <div key={i} className="text-[12.5px]" title={segments ? segments.map((s) => `${s.label}: ${n(r[s.key])}`).join(' · ') : undefined}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate" style={{ color: T.textPrimary }}>{label(r)}{sub ? <span className="ml-1.5 text-[11.5px]" style={{ color: T.textMuted }}>{sub(r)}</span> : null}</span>
              <span className="shrink-0 tabular-nums text-[12px]" style={{ color: T.textBody }}>{right ? right(r) : n(v)}</span>
            </div>
            <div className="mt-1 h-[8px] rounded-full overflow-hidden flex" style={{ background: T.bgSurface }}>
              {segments
                ? segments.map((s) => (Number(r[s.key]) ? <span key={s.key} className="h-full" style={{ width: `${(Number(r[s.key]) / max) * 100}%`, background: s.color }} /> : null))
                : <span className="h-full rounded-full" style={{ width: `${Math.max(1.5, (v / max) * 100)}%`, background: COLORS.ink }} />}
            </div>
          </div>
        );
      })}
      {rows.length > limit ? (
        <button type="button" onClick={() => setAll(!all)} className="text-[12px] underline" style={{ color: T.textSecondary }}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      ) : null}
    </div>
  );
}

// Share of a whole as one segmented strip + legend (devices, placements …).
export function ShareStrip({ parts = [] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <div className="text-[12.5px] py-3" style={{ color: T.textMuted }}>No data yet.</div>;
  return (
    <div className="space-y-2">
      <div className="h-[14px] rounded-full overflow-hidden flex" style={{ background: T.bgSurface }}>
        {parts.filter((p) => p.value).map((p) => <span key={p.label} title={`${p.label}: ${n(p.value)}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]" style={{ color: T.textSecondary }}>
        {parts.filter((p) => p.value).map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className="inline-block w-[9px] h-[9px] rounded-[3px]" style={{ background: p.color }} />
            {p.label} <b className="tabular-nums" style={{ color: T.textPrimary }}>{Math.round((p.value / total) * 100)}%</b>
          </span>
        ))}
      </div>
    </div>
  );
}

// Weekday × hour grid (local time): darker = more. heat[weekday 0=Sun][hour] = { views, clicks, people }.
const DAY_ROWS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const METRIC_WORD = { people: 'people', views: 'views', clicks: 'clicks' };
export function Heatmap({ heat = [], metric = 'people', color = '17,17,17' }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...heat.flat().map((c) => c?.[metric] || 0));
  let best = null;
  for (const [d] of DAY_ROWS) for (let h = 0; h < 24; h += 1) { const v = heat[d]?.[h]?.[metric] || 0; if (v && (!best || v > best.v)) best = { d, h, v }; }
  const dayName = Object.fromEntries(DAY_ROWS);
  const hh = (h) => `${String(h).padStart(2, '0')}:00`;
  const cur = hover || (best ? { d: best.d, h: best.h } : null);
  return (
    <div>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: '34px repeat(24, minmax(0, 1fr))' }} onMouseLeave={() => setHover(null)}>
        <span />
        {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-[9.5px] text-center tabular-nums" style={{ color: T.textMuted }}>{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>)}
        {DAY_ROWS.map(([d, label]) => (
          <div key={d} className="contents">
            <span className="text-[11px] self-center" style={{ color: T.textSecondary }}>{label}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const v = heat[d]?.[h]?.[metric] || 0;
              const a = v ? 0.1 + 0.9 * (v / max) : 0;
              const on = hover && hover.d === d && hover.h === h;
              return (
                <span key={h} onMouseEnter={() => setHover({ d, h })} className="h-[22px] rounded-[4px]"
                  style={{ background: v ? `rgba(${color},${a.toFixed(3)})` : '#F4EFE6', outline: on ? `2px solid ${T.primary}` : 'none' }} />
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 mt-3 text-[12px]" style={{ color: T.textBody }}>
        <span>
          {cur ? (() => { const c = heat[cur.d]?.[cur.h] || {}; return <><b>{hover ? '' : 'Busiest: '}{dayName[cur.d]} {hh(cur.h)}–{hh((cur.h + 1) % 24)}</b> · {n(c.people)} people · {n(c.views)} views · {n(c.clicks)} clicks</>; })() : 'No traffic yet.'}
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: T.textMuted }}>
          less {[0.1, 0.32, 0.55, 0.78, 1].map((a) => <span key={a} className="inline-block w-[14px] h-[10px] rounded-[3px]" style={{ background: `rgba(${color},${a})` }} />)} more {METRIC_WORD[metric]}
        </span>
      </div>
    </div>
  );
}
