'use client';
// A notification drawn the way the phone shows it: iPhone (Lock Screen banner) or Android
// (notification shade), with the Casa Libre app icon (public/push/app-icon.png, from the app's
// assets/icon.png). Used for the real examples on Notifications → Settings.
const ICON = '/push/app-icon.png';

export function ago(iso) {
  const ms = Date.now() - (Date.parse(iso) || 0);
  const m = Math.round(ms / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d ago` : `${Math.round(d / 7)}w ago`;
}

export function IosNotification({ title, body, at }) {
  return (
    <div className="rounded-[20px] px-3 py-2.5 flex gap-2.5 items-start shadow-[0_6px_24px_rgba(0,0,0,.25)]"
      style={{ background: 'rgba(245,245,247,.82)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)', fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={ICON} alt="" width={38} height={38} className="w-[38px] h-[38px] rounded-[9px] shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[14px] font-semibold text-[#111] leading-tight truncate">{title || 'Casa Libre'}</p>
          <span className="text-[12px] text-[#6e6e73] shrink-0">{at ? ago(at) : 'now'}</span>
        </div>
        <p className="text-[13.5px] text-[#1d1d1f] leading-snug mt-0.5 line-clamp-4 whitespace-pre-wrap">{body}</p>
      </div>
    </div>
  );
}

export function AndroidNotification({ title, body, at }) {
  return (
    <div className="rounded-[24px] px-4 py-3 shadow-[0_6px_24px_rgba(0,0,0,.25)]"
      style={{ background: '#F3EDF7', fontFamily: 'Roboto, "Google Sans", Arial, sans-serif' }}>
      <div className="flex items-center gap-1.5 text-[11.5px] text-[#49454F]">
        <span className="w-[18px] h-[18px] rounded-full grid place-items-center" style={{ background: '#111' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ICON} alt="" width={14} height={14} className="w-[14px] h-[14px] rounded-full invert" />
        </span>
        <span className="font-medium">Casa Libre</span>
        <span>·</span>
        <span>{at ? ago(at) : 'now'}</span>
      </div>
      <div className="flex gap-3 mt-1.5">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-[#1D1B20] leading-tight">{title || 'Casa Libre'}</p>
          <p className="text-[13.5px] text-[#49454F] leading-snug mt-0.5 line-clamp-4 whitespace-pre-wrap">{body}</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={ICON} alt="" width={40} height={40} className="w-10 h-10 rounded-full shrink-0" />
      </div>
    </div>
  );
}
