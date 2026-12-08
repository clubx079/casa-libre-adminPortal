'use client';
// Admin → Leads → Businesses (owner 2026-12-08): home-service businesses we found (electricians, plumbers,
// HVAC, maintenance, cleaning, property managers, rental / Airbnb management) — prospects for the
// Advertisers product. Totals by contact (phone / WhatsApp / email / both), a type filter, a contact
// filter, search and CSV. Rows: potential_leads with category 'business:<type>' (lib/businessLeads.js).
import { useMemo, useState } from 'react';
import { Search, Download, ExternalLink, Target } from 'lucide-react';
import {
  BUSINESS_TYPES, BUSINESS_TYPE_LABEL, BUSINESS_CONTACT_FILTERS, businessCounts, businessDetails, filterBusinesses, businessCsv, waLink,
} from '@/lib/businessLeads';

const T = {
  textPrimary: '#111111', textBody: '#3A3A37', textSecondary: '#6B6862', textMuted: '#9C978C',
  borderLight: '#E7E1D6', bgSurface: '#FAF7F1', success: '#0F6E56', successSurface: '#E4F1E9', info: '#2A5B8A',
};
const CARD = { border: `1px solid ${T.borderLight}`, borderRadius: '14px' };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const pageOf = (u) => String(u || '').replace(/#biz-.*$/, '');

function Stat({ value, label, sub }) {
  return (
    <div className="bg-white px-4 py-3" style={CARD}>
      <div className="text-[22px] font-bold tabular-nums" style={{ color: T.textPrimary }}>{value.toLocaleString('en-US')}</div>
      <div className="text-[12px] font-medium" style={{ color: T.textBody }}>{label}</div>
      {sub ? <div className="text-[11px] mt-0.5" style={{ color: T.textMuted }}>{sub}</div> : null}
    </div>
  );
}

export default function BusinessLeads({ rows = [], country = '', loading = false }) {
  const [type, setType] = useState('all');
  const [contact, setContact] = useState('all');
  const [q, setQ] = useState('');
  const counts = useMemo(() => businessCounts(rows), [rows]);
  const shown = useMemo(() => filterBusinesses(rows, { q, type, contact }), [rows, q, type, contact]);
  const pct = (n) => (counts.total ? `${Math.round((100 * n) / counts.total)}%` : '');

  const exportCsv = () => {
    const blob = new Blob([businessCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `businesses-${[country || 'all', type !== 'all' ? type : '', contact !== 'all' ? contact : ''].filter(Boolean).join('-')}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="space-y-4" data-testid="business-leads">
      <p className="text-[13px]" style={{ color: T.textSecondary }}>
        Home-service businesses we found (public directories and their own pages) — prospects for advertising on Casa-Libre. Nobody here has been contacted.
      </p>

      {/* totals */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Stat value={counts.total} label="Businesses" />
        <Stat value={counts.any} label="Phone or email" sub={pct(counts.any)} />
        <Stat value={counts.phone} label="With phone" sub={`${counts.whatsapp.toLocaleString('en-US')} with WhatsApp`} />
        <Stat value={counts.email} label="With email" sub={pct(counts.email)} />
        <Stat value={counts.both} label="Phone + email" sub={`${counts.phoneOnly.toLocaleString('en-US')} phone only · ${counts.emailOnly.toLocaleString('en-US')} email only`} />
        <Stat value={counts.none} label="No contact" />
      </div>

      {/* type filter */}
      <div className="flex flex-wrap items-center gap-1.5" data-testid="business-types">
        {[['all', 'All types', counts.total], ...BUSINESS_TYPES.map(([k, l]) => [k, l, counts.byType[k] || 0])].map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => setType(k)} className="px-3 py-1.5 rounded-full text-[12.5px] font-medium"
            style={type === k ? { background: T.textPrimary, color: '#fff', border: `1px solid ${T.textPrimary}` } : { background: '#fff', color: T.textBody, border: `1px solid ${T.borderLight}` }}>
            {label} <span className="font-mono text-[11px] opacity-70">{n}</span>
          </button>
        ))}
      </div>

      {/* search + contact filter + export */}
      <div className="flex flex-col lg:flex-row gap-2">
        <label className="flex-1 flex items-center gap-2 px-3 py-2 bg-white rounded-full" style={{ border: `1px solid ${T.borderLight}` }}>
          <Search className="w-4 h-4" style={{ color: T.textMuted }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, city, phone, email, website…" className="flex-1 bg-transparent outline-none text-[13px]" />
        </label>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-white rounded-full" style={{ border: `1px solid ${T.borderLight}` }}>
          {BUSINESS_CONTACT_FILTERS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setContact(k)} className="px-3 py-1 rounded-full text-[12.5px] font-medium"
              style={contact === k ? { background: T.textPrimary, color: '#fff' } : { color: T.textBody }}>{label}</button>
          ))}
        </div>
        <button type="button" onClick={exportCsv} disabled={!shown.length}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-[12.5px] font-semibold disabled:opacity-40"
          style={{ border: `1px solid ${T.textPrimary}`, color: T.textPrimary, background: '#fff' }}>
          <Download className="w-3.5 h-3.5" />Export CSV ({shown.length})
        </button>
      </div>

      <div className="bg-white overflow-hidden" style={CARD}>
        <div className="cl-scroll" style={{ maxHeight: 640, overflow: 'auto' }}>
          <table className="w-full min-w-[1100px]">
            <thead className="sticky top-0 z-10" style={{ background: T.bgSurface, borderBottom: `1px solid ${T.borderLight}` }}>
              <tr>
                {['Business', 'Services', 'Phone / WhatsApp', 'Email', 'City', 'Website / social', 'Source'].map((h) => (
                  <th key={h} className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-left" style={{ color: T.textSecondary, background: T.bgSurface }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="px-6 py-12 text-center text-sm" style={{ color: T.textMuted }}>Loading…</td></tr>
              ) : shown.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <Target className="w-10 h-10 mx-auto mb-3" style={{ color: T.borderLight }} />
                    <p className="text-sm font-medium" style={{ color: T.textSecondary }}>{rows.length ? 'No businesses match these filters' : `No businesses in the ${country.toUpperCase() || 'current'} database yet`}</p>
                  </td>
                </tr>
              ) : shown.map((r) => {
                const d = businessDetails(r);
                const phones = [...new Set([r.whatsapp, r.phone].filter(Boolean))];
                const links = [['Website', d.website], ['Instagram', d.instagram], ['Facebook', d.facebook]].filter(([, u]) => u);
                return (
                  <tr key={r.id} className="border-b align-top hover:bg-[#FAF7F1]" style={{ borderColor: T.borderLight }} data-testid="business-row">
                    <td className="px-4 py-3 max-w-[240px]">
                      <p className="text-[13px] font-medium truncate" style={{ color: T.textPrimary }} title={r.name}>{r.name}</p>
                      {d.contactPerson ? <p className="text-[11px] truncate" style={{ color: T.textMuted }}>Contact: {d.contactPerson}</p> : null}
                      {d.about ? <p className="text-[11px] line-clamp-2" style={{ color: T.textMuted }} title={d.about}>{d.about}</p> : null}
                    </td>
                    <td className="px-4 py-3 text-xs max-w-[180px]" style={{ color: T.textBody }}>{d.services.map((t) => BUSINESS_TYPE_LABEL[t] || t).join(', ')}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      {phones.length ? (
                        <div className="space-y-0.5">
                          {phones.map((p) => (
                            <div key={p} className="flex items-center gap-1.5">
                              <a href={`tel:${p.replace(/\s/g, '')}`} className="hover:underline" style={{ color: T.textBody }}>{p}</a>
                              {p === r.whatsapp && waLink(p) ? <a href={waLink(p)} target="_blank" rel="noreferrer" title="Open in WhatsApp" className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: T.successSurface, color: T.success }}>WA</a> : null}
                            </div>
                          ))}
                          {d.otherPhones ? <div className="text-[11px]" style={{ color: T.textMuted }} title={d.otherPhones}>+ {d.otherPhones}</div> : null}
                        </div>
                      ) : <span style={{ color: T.textMuted }}>—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs max-w-[220px] truncate">
                      {r.email ? <a href={`mailto:${r.email}`} className="hover:underline" style={{ color: T.textBody }} title={r.email}>{r.email}</a> : <span style={{ color: T.textMuted }}>—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs max-w-[160px]" style={{ color: T.textBody }} title={d.address || ''}>{r.location || '—'}</td>
                    <td className="px-4 py-3 text-xs">
                      {links.length ? links.map(([k, u]) => (
                        <a key={k} href={/^https?:/i.test(u) ? u : `https://${u}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:underline" style={{ color: T.info }}>{k}<ExternalLink className="w-3 h-3" /></a>
                      )) : <span style={{ color: T.textMuted }}>—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <a href={pageOf(r.source_url)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: T.info }} title={pageOf(r.source_url)}>
                        {hostOf(pageOf(r.source_url))}<ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
