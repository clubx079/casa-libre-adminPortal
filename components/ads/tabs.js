'use client';
// Tabs across the Advertisers section (our paying advertising clients; routes stay /ads/…):
// Overview · Clients · Placements (each client's ad cards + settings) · Report automation. Each
// placement has its own page (/ads/<id>) with Analytics / Settings / Preview tabs of its own.
import Link from 'next/link';
import { T } from '@/components/automations/ui';

const TABS = [['overview', '/ads', 'Overview'], ['advertisers', '/ads/advertisers', 'Clients'], ['settings', '/ads/settings', 'Placements · Settings'], ['reports', '/ads/reports', 'Report automation']];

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

export function AdsTabs({ active }) {
  return <TabBar tabs={TABS} active={active} />;
}
