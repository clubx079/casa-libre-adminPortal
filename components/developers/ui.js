'use client';
// Small shared pieces for the Developer packages screens (/developers…). Builds on the admin
// tokens in components/automations/ui.js so these pages look like the rest of the admin.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { T, CARD, Banner, Pill } from '@/components/automations/ui';
import { COUNTRY_NAMES } from '@/lib/devpackAdmin';

// GET a /api/developers* URL → { data, error, loading, reload }. data.pending = migration 028 missing.
export function useDevData(url) {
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
export async function devCall(url, method, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error || `HTTP ${r.status}`);
    e.data = j;
    throw e;
  }
  return j;
}

export function PendingSetup({ country }) {
  return (
    <Banner tone="warning">
      <b>Developer packages are not set up in {COUNTRY_NAMES[country] || 'this country'} yet.</b> Apply{' '}
      <span className="font-mono">migrations/028_developer_packages.sql</span> (buyer portal repo) to this country&apos;s database, then reload.
    </Banner>
  );
}

// Migration 039 (developer accounts v2) not run in this country DB yet.
export function Pending039({ country, what = 'Deleting accounts, paused projects, plan changes and the approval email list' }) {
  return (
    <Banner tone="warning">
      <b>{what} need migration 039 in {COUNTRY_NAMES[country] || 'this country'}.</b> Run{' '}
      <span className="font-mono">migrations/039_developer_accounts_v2.sql</span> (buyer portal repo) on this country&apos;s database, then reload.
    </Banner>
  );
}

// One line for the toast after an action: where the developer's email went.
export function emailLine(em) {
  if (!em) return '';
  if (em.status === 'sent') return `Email sent to ${em.to}${em.redirected ? ` (test redirect, meant for ${em.intendedFor})` : ''}.`;
  if (em.status === 'no_email') return 'No email sent: the developer has no email address.';
  return `Email NOT sent${em.to ? ` to ${em.to}` : ''}: ${em.error || em.status}.`;
}

// The warning pop-up before "Delete account" (owner 2026-12-07: say exactly what happens).
// dev: { brand, contact_email, userEmail, subscription }
export function deletePrompt(dev) {
  const sub = dev?.subscription;
  const open = sub && ['incomplete', 'active', 'past_due', 'canceling'].includes(sub.status);
  const to = dev?.contact_email || dev?.userEmail;
  const lines = [
    `Every project and unit of ${dev?.brand || 'this developer'} comes off the site and the app at once (projects are paused, never erased).`,
    open
      ? `Their ${sub.planName || 'paid'} plan is cancelled now, with no automatic refund.${sub.payment_method === 'bank' ? ' Open bank invoices are voided.' : ' The website cancels it in Stripe first; if that fails, nothing is changed.'}`
      : 'They have no open paid plan.',
    'Payment history is kept (invoices and Earnings).',
    `The developer gets an email${to ? ` at ${to}` : ''} saying the account was deleted.`,
    'The person can sign up again later as a new developer (the FUNDADOR coupon stays used for their tax ID).',
  ];
  return {
    title: `Delete ${dev?.brand || 'this developer'}?`,
    message: lines.map((l) => `• ${l}`).join('\n'),
    placeholder: 'Note for the email (optional)', confirmLabel: 'Delete account', tone: 'danger', maxLength: 600,
  };
}

// API error code → a sentence for the toast.
const ERRORS = {
  migration_039: "Run migration 039 on this country's database first.",
  cancel_failed: 'The website could not cancel the card plan, so nothing was changed',
  already_deleted: 'This account is already deleted.',
  developer_deleted: 'The developer account is deleted.',
  changed_meanwhile: 'Someone changed it meanwhile; reload and try again.',
  unknown_plan: 'The invoice names a plan that does not exist in this country.',
};
export function errorText(e) {
  const code = e?.message || '';
  const base = ERRORS[code] || code;
  const extra = e?.data?.detail ? ` (${e.data.detail})` : e?.data?.current ? ` (status is now ${e.data.current})` : '';
  return `${base}${extra}`;
}

// What happened after a decision / payment: email, WhatsApp, units, website refresh.
const RESULT_TONE = { sent: 'success', ok: 'success', failed: 'danger', template_missing: 'warning', no_number: 'warning', no_email: 'warning', not_applicable: 'neutral', website: 'success', admin: 'success', none: 'neutral' };
export function ResultPanel({ result, onClose }) {
  if (!result) return null;
  const rows = [];
  const em = result.email;
  if (em) rows.push(['Email', em.status, em.status === 'sent' ? `to ${em.to}${em.redirected ? ` (test redirect — meant for ${em.intendedFor})` : ''}` : em.error || '']);
  const c = result.cancel;
  if (c) {
    const detail = c.via === 'website' ? `cancelled on the website (Stripe)${c.site?.subscriptionId ? ` · ${c.site.subscriptionId}` : ''} · no refund`
      : c.via === 'admin' ? `bank-transfer plan closed here${c.site?.error ? ` (website said: ${c.site.error})` : ''} · no refund` : 'no open plan';
    rows.push(['Plan', c.via, `${detail}${c.subscriptions ? ` · ${c.subscriptions} subscription${c.subscriptions === 1 ? '' : 's'} set canceled` : ''}`]);
  }
  if (result.invoicesVoided) rows.push(['Open invoices', 'ok', `${result.invoicesVoided} voided (paid invoices kept)`]);
  if (result.upgrade) rows.push(['Plan change', 'ok', `${result.upgrade.from} → ${result.upgrade.toName || result.upgrade.to}${result.unpaused?.length ? ` · back on the site: ${result.unpaused.map((p) => p.name).join(', ')}` : ''}${result.stillPaused ? ` · ${result.stillPaused} still paused (over the limit)` : ''}`]);
  const wa = result.whatsapp;
  if (wa) rows.push(['WhatsApp', wa.status, [wa.template, wa.mode ? `${wa.mode} mode` : null, wa.redirected ? 'sent to the test number' : null, wa.error].filter(Boolean).join(' · ')]);
  if (result.units) rows.push(result.units.error ? ['Units', 'failed', result.units.error] : ['Units', 'ok', `${result.units.active || 0} set active · ${result.units.inactive || 0} set inactive (sold units untouched)`]);
  const rv = result.revalidate;
  if (rv) rows.push(['Website refresh', rv.ok ? 'ok' : 'failed', rv.ok ? rv.url : `${rv.error || ''} — ${rv.url || ''}`]);
  return (
    <div className="rounded-[14px] p-4 space-y-2" style={{ ...CARD, background: T.bgSurface }} role="status">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13.5px] font-bold" style={{ color: T.textPrimary }}>{result.title}</div>
        <button type="button" onClick={onClose} aria-label="Close" className="w-7 h-7 rounded-full hover:bg-ink/5 text-[16px]" style={{ color: T.textSecondary }}>×</button>
      </div>
      {rows.map(([k, status, detail]) => (
        <div key={k} className="flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="w-[120px] shrink-0" style={{ color: T.textMuted }}>{k}</span>
          <Pill tone={RESULT_TONE[status] || 'neutral'}>{String(status).replace(/_/g, ' ')}</Pill>
          <span className="min-w-0 break-all" style={{ color: T.textBody }}>{detail}</span>
        </div>
      ))}
    </div>
  );
}

// Links between the three Developer pages.
const NAV = [['/developers', 'Approvals'], ['/developers/leads', 'New development leads'], ['/developers/accounts', 'Developer accounts'], ['/developers/plans', 'Plans, prices & coupons']];
export function DevNav() {
  const path = usePathname();
  return (
    <div className="flex items-center gap-5 border-b overflow-x-auto" style={{ borderColor: T.borderLight }}>
      {NAV.map(([href, label]) => {
        const on = path === href;
        return (
          <Link key={href} href={href} className="pb-2.5 -mb-px text-[13.5px] font-semibold border-b-2 whitespace-nowrap transition-colors"
            style={on ? { borderColor: T.textPrimary, color: T.textPrimary } : { borderColor: 'transparent', color: T.textSecondary }}>
            {label}
          </Link>
        );
      })}
    </div>
  );
}

export function CountryTag({ cc }) {
  return (
    <span title={COUNTRY_NAMES[cc] || cc} className="font-mono text-[10px] uppercase tracking-label px-1.5 py-0.5 rounded"
      style={{ background: T.bgSurface, color: T.textBody, border: `1px solid ${T.borderLight}` }}>{cc}</span>
  );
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

// Right-side panel. Full width on a phone.
export function Drawer({ open, title, sub, onClose, children, footer, width = 560 }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[110]">
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} />
      <aside className="absolute right-0 top-0 h-full w-full bg-white flex flex-col shadow-xl" style={{ maxWidth: width }}>
        <div className="px-5 py-4 border-b flex items-start justify-between gap-3" style={{ borderColor: T.borderLight }}>
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold truncate" style={{ color: T.textPrimary }}>{title}</h2>
            {sub ? <div className="text-[12.5px] mt-0.5" style={{ color: T.textSecondary }}>{sub}</div> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-[18px] hover:bg-ink/5" style={{ color: T.textSecondary }}>×</button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 cl-scroll">{children}</div>
        {footer ? <div className="px-5 py-3 border-t flex flex-wrap gap-2 justify-end" style={{ borderColor: T.borderLight }}>{footer}</div> : null}
      </aside>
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

// Label / value rows inside a drawer section.
export function InfoList({ rows }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,150px)_1fr] gap-x-3 gap-y-1.5 text-[13px]">
      {rows.filter(Boolean).map(([k, v]) => (
        <div key={k} className="contents">
          <dt style={{ color: T.textMuted }}>{k}</dt>
          <dd className="min-w-0 break-words" style={{ color: T.textBody }}>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({ title, aside, children }) {
  return (
    <section>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-[11px] font-mono uppercase tracking-label" style={{ color: T.textMuted }}>{title}</h3>
        {aside}
      </div>
      {children}
    </section>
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

export const actBtn = 'inline-flex items-center justify-center text-[12px] font-medium px-2.5 py-1 rounded-full border transition-colors hover:bg-ink/5 whitespace-nowrap disabled:opacity-40';
