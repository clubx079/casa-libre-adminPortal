'use client';
// "Cancel this ad" — the admin's approval step on /ads/<id>. Same look as the admin's own dialogs
// (components/Dialog.js): a disclaimer of exactly what happens, an "I approve" tick the admin has
// to give, then the red button. Nothing changes until it is pressed.
import { useEffect, useState } from 'react';
import { T, CARD } from '@/components/automations/ui';

export default function CancelAdDialog({ open, ad, reach, busy, onClose, onConfirm }) {
  const [ok, setOk] = useState(false);
  useEffect(() => { if (open) setOk(false); }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);
  if (!open || !ad) return null;
  const where = reach != null ? `${reach.toLocaleString('en-US')} listing${reach === 1 ? '' : 's'}` : 'every listing';
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="cancel-ad-title"
      style={{ background: 'rgba(17,17,17,0.45)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)' }} onClick={() => !busy && onClose()}>
      <div className="w-full max-w-lg bg-white p-6" style={{ ...CARD, boxShadow: '0 24px 60px rgba(17,17,17,0.28)' }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="shrink-0 w-10 h-10 rounded-full grid place-items-center text-[18px] font-bold" style={{ background: T.dangerSurface, color: T.danger }} aria-hidden>!</span>
          <div>
            <h3 id="cancel-ad-title" className="text-[16px] font-bold tracking-head" style={{ color: T.textPrimary }}>Cancel “{ad.name}”?</h3>
            <p className="text-[13px] mt-1" style={{ color: T.textSecondary }}>{ad.advertiser} · “{ad.title}”</p>
          </div>
        </div>

        <div className="mt-4 rounded-[12px] p-4 text-[12.5px] leading-relaxed space-y-1.5" style={{ background: T.dangerSurface, color: T.textBody }}>
          <div className="font-semibold" style={{ color: T.danger }}>Disclaimer — what happens</div>
          <div>• The placement is <b>taken down from {where}</b> it is on — website (desktop + phones) and the mobile app — within about a minute.</div>
          <div>• People stop seeing its WhatsApp and website buttons; links already opened are not affected.</div>
          <div>• Its views, clicks, visitors and reports are <b>kept</b>; this page stays available.</div>
          <div>• It can be switched back on later (Reactivate) — it is not deleted.</div>
          <div>• Make sure the advertiser&apos;s agreement allows it (end of contract, unpaid, or their request) before you approve.</div>
        </div>

        <label className="mt-4 flex items-start gap-2.5 text-[13px] cursor-pointer" style={{ color: T.textPrimary }}>
          <input type="checkbox" className="mt-0.5" checked={ok} onChange={(e) => setOk(e.target.checked)} disabled={busy} data-testid="cancel-ad-approve" />
          <span>I&apos;m an admin and I approve cancelling this placement.</span>
        </label>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="text-[13px] font-medium px-4 py-2 rounded-full border transition-colors"
            style={{ borderColor: T.borderLight, background: T.bgWhite, color: T.textBody }}>Keep the placement</button>
          <button type="button" onClick={onConfirm} disabled={!ok || busy} className="text-[13px] font-semibold px-4 py-2 rounded-full transition-colors disabled:opacity-40"
            style={{ background: T.danger, color: '#FFFFFF' }} data-testid="cancel-ad-confirm">{busy ? 'Cancelling…' : 'Approve & cancel placement'}</button>
        </div>
      </div>
    </div>
  );
}
