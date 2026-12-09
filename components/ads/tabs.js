'use client';
// The Advertisers section's pages (Overview · Clients · Placements · Report automation) are sidebar
// links only (owner 2026-12-09: no tab bar, same as Notifications). TabBar stays for a placement's
// own page (/ads/<id>: Analytics / Settings / Preview).
import Link from 'next/link';
import { T } from '@/components/automations/ui';

export function TabBar({ tabs, active, onPick }) {
  return (
    <div className="flex gap-1 overflow-x-auto cl-scroll" style={{ borderBottom: `1px solid ${T.borderLight}` }}>
      {tabs.map(([key, href, label]) => {
        const on = key === active;
        const cls = 'px-4 py-2.5 text-[13px] font-semibold whitespace-nowrap -mb-px';
        const style = on ? { color: T.textPrimary, borderBottom: `2px solid ${T.primary}` } : { color: T.textSecondary, borderBottom: '2px solid transparent' };
        return href
          ? <Link key={key} href={href} className={cls} style={style}>{label}</Link>
          : <button key={key} type="button" onClick={() => onPick(key)} className={cls} style={style}>{label}</button>;
      })}
    </div>
  );
}
