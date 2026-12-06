'use client';
// Small shared pieces for the Ads screens (/ads, /ads/settings): data hook, API call, toast,
// table, form field, stat tile. Own copy (from components/developers/ui.js) so Ads ships on its own.
import { useCallback, useEffect, useRef, useState } from 'react';
import { T, CARD } from '@/components/automations/ui';
import { BUYER_ORIGIN } from '@/lib/buyerSite';

// GET an /api/ads* URL → { data, error, loading, reload }. data.pending = migration 031 missing.
export function useAdsData(url) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const r = await fetch(url, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setState({ data: j, error: null, loading: false });
    } catch (e) {
      setState({ data: null, error: String(e.message || e), loading: false });
    }
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

// POST / PUT / PATCH JSON → the parsed answer; throws Error(code) (with .data) on an HTTP error.
export async function adsCall(url, method, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error || `HTTP ${r.status}`);
    e.data = j;
    throw e;
  }
  return j;
}

// toast: const [toast, show] = useToast(); … show('Approved'); … <Toast toast={toast} />
export function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const show = useCallback((text, tone = 'ok') => {
    setToast({ text, tone, id: Date.now() });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 2800);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [toast, show];
}

export function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div role="status" className="fixed bottom-5 right-5 z-[200] max-w-[360px] text-[13px] font-medium px-4 py-3 rounded-[12px] shadow-lg"
      style={toast.tone === 'error' ? { background: T.danger, color: '#fff' } : { background: T.primary, color: '#fff' }}>
      {toast.text}
    </div>
  );
}

// A table in its own scrolling box (never makes the page scroll sideways).
export function TableBox({ head, minWidth = 900, children, empty }) {
  return (
    <div className="bg-white overflow-hidden" style={CARD}>
      <div className="overflow-x-auto cl-scroll">
        <table className="w-full" style={{ minWidth }}>
          <thead style={{ background: T.bgSurface, borderBottom: `1px solid ${T.borderLight}` }}>
            <tr>
              {head.map((h, i) => (
                <th key={i} className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-left whitespace-nowrap" style={{ color: T.textSecondary }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {children}
            {empty ? <tr><td colSpan={head.length} className="px-6 py-10 text-center text-[13px]" style={{ color: T.textMuted }}>{empty}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Field({ label, help, children }) {
  return (
    <label className="block">
      <span className="block text-[12.5px] font-semibold mb-1" style={{ color: T.textPrimary }}>{label}</span>
      {children}
      {help ? <span className="block text-[11.5px] mt-1" style={{ color: T.textSecondary }}>{help}</span> : null}
    </label>
  );
}

export function Stat({ label, value, hint }) {
  return (
    <div className="rounded-[14px] p-4" style={CARD}>
      <div className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{label}</div>
      <div className="text-[22px] font-bold tracking-head mt-1" style={{ color: T.textPrimary }}>{value}</div>
      {hint ? <div className="text-[11.5px] mt-0.5" style={{ color: T.textSecondary }}>{hint}</div> : null}
    </div>
  );
}

// An ad's logo: "/casa-limpia/logo.svg" lives on the country's website.
export const absLogo = (country, u) => (u && u.startsWith('/') ? `${BUYER_ORIGIN[country] || BUYER_ORIGIN.py}${u}` : u);

export function Logo({ src, size = 'md' }) {
  if (!src) return null;
  const box = size === 'sm' ? 'w-[52px] h-[36px]' : 'w-[64px] h-[44px]';
  return (
    <span className={`inline-flex items-center justify-center ${box} shrink-0 rounded-[10px] bg-white p-1.5`} style={{ border: `1px solid ${T.borderLight}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="max-w-full max-h-full object-contain" />
    </span>
  );
}
