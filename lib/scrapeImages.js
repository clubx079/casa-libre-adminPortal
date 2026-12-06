// Store ONE scraped photo — always with the Casa Libre logo on it.
//
// Owner rule 2026-12-05: every photo a Casa Libre scraper keeps is stamped with our logo
// (the same mascot stamp the website puts on user uploads: lib/watermark.js here,
// lib/stampLogo.js on the buyer site — same assets/mascot.png, scale 0.72, opacity 0.22,
// webp). Photos are NOT cleaned (no watermark removal, no paid API).
//
// The photo is downloaded from the source, stamped in memory and only the stamped copy is
// written to B2 (key `<source>/<external_id>/<file>-wm.<ext>`), so an unstamped scraped
// photo is never stored or shown. A stamped copy already in B2 (an earlier run) is reused.
// A photo that cannot be downloaded or stamped is dropped (returns null + why).
import 'server-only';
import * as b2 from './b2';
import { stampWatermark } from './watermark';

export const stampedKey = (key) => { const d = key.lastIndexOf('.'); const s = key.lastIndexOf('/'); return d > s + 1 ? `${key.slice(0, d)}-wm${key.slice(d)}` : `${key}-wm`; };
export const isStampedKey = (key) => /-wm(\.[^./]+)?$/.test(String(key || ''));

// Returns { ok: true, key, url, bytes, contentType, reused } | { ok: false, reason: 'download' | 'stamp' | 'upload' }.
export async function storeStampedImage(sourceUrl, baseKey, { timeoutMs = 45000 } = {}) {
  const key = isStampedKey(baseKey) ? baseKey : stampedKey(baseKey);
  if (await b2.exists(key)) return { ok: true, key, url: b2.storageUrl(key), bytes: null, contentType: 'image/webp', reused: true };

  let buf;
  try {
    const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*' } });
    if (!res.ok) return { ok: false, reason: 'download' };
    buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) return { ok: false, reason: 'download' };
  } catch { return { ok: false, reason: 'download' }; }

  let out;
  try { out = await stampWatermark(buf, {}); } // approved defaults (mascot 0.72 / 0.22)
  catch { return { ok: false, reason: 'stamp' }; }

  try {
    const up = await b2.put(key, out, 'image/webp');
    return { ok: true, ...up, reused: false };
  } catch { return { ok: false, reason: 'upload' }; }
}
