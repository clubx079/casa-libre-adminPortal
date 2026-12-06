'use client';
// One notification's text on the admin's Notifications page: English by default, with a
// "See original" button for the exact words the person got (Spanish / Portuguese / English).
import { useState } from 'react';

export default function PushMessage({ title, body, titleEn, bodyEn }) {
  const [orig, setOrig] = useState(false);
  const hasEn = (titleEn && titleEn !== title) || (bodyEn && bodyEn !== body);
  const showOrig = orig || !hasEn;
  const t = showOrig ? title : titleEn || title;
  const b = showOrig ? body : bodyEn || body;
  return (
    <div>
      <p className="font-medium text-ink">{t}</p>
      <p className="text-[12px] text-ink/55">{b}</p>
      {hasEn ? (
        <button type="button" onClick={() => setOrig((v) => !v)} aria-pressed={orig}
          className="mt-1 text-[11.5px] font-medium text-ink/55 underline decoration-ink/20 underline-offset-2 hover:text-ink">
          {orig ? 'See English' : 'See original'}
        </button>
      ) : null}
    </div>
  );
}
