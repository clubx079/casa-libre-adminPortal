// Image screening on ingest (audit #28) — FREE checks only.
//
// Owner rule 2026-12-04/05: Casa Libre scrapers use NO paid API. The Google Cloud Vision
// step (labels + text → "branded"/"non-property") and the LaMa watermark cleaning it fed
// are gone from the scrape pipeline for EVERY source. What is left costs nothing:
//
//   1. URL pattern pre-filter — no network (logos/icons/social/maps/placeholders)
//   2. Size pre-filter        — HEAD content-length (drop tiny icons/spacers)
//
// Photos are kept exactly as the source serves them; lib/scrape.js then stamps the
// Casa Libre logo on every kept photo before it is stored.
import 'server-only';

const MIN_FILE_SIZE_BYTES = 8000; // 8 KB — icons/spacers are smaller
const TIMEOUT_MS = 8000;
const CONCURRENCY = 5;

// ─── 1. URL pre-filter ────────────────────────────────────────────────────────
const SKIP_PATTERNS = [
  /favicon/i, /logo/i, /\bicon\b/i, /avatar/i, /badge/i, /button/i, /arrow/i,
  /spinner/i, /placeholder/i, /coming.?soon/i, /no.?photo/i, /no.?image/i,
  /\.gif(\?|$)/i, /\.svg(\?|$)/i,
  // "WhatsApp-Image-2024-…jpg" / "WhatsApp Image …" is a real photo sent by WhatsApp, not the icon
  // (RE/MAX SV lost every photo of some listings to this, 2026-12-05).
  /social/i, /share/i, /twitter/i, /facebook/i, /linkedin/i, /instagram/i, /whatsapp(?![\s_+-]*(%20)?(image|img|foto|photo|video))/i,
  /mapbox/i, /maps\.googleapis/i, /staticmap/i, /\bmap\b/i, // static map images (a URL filter, not a call)
  /watermark/i, /marca.?agua/i,
  /[/_-]\d{1,2}x\d{1,2}[./_-]/i, // tiny dimension hints like -16x16-
];
export const passUrlFilter = (url) => !!url && url.startsWith('http') && !SKIP_PATTERNS.some((p) => p.test(url));

// ─── 2. Size pre-filter (content-length only) ─────────────────────────────────
async function passSize(url) {
  try {
    const head = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
    if (head?.ok) {
      const len = parseInt(head.headers.get('content-length') || '0', 10);
      if (len > 0 && len < MIN_FILE_SIZE_BYTES) return false; // definitely an icon
    }
    return true; // pass on unknown size
  } catch { return true; }
}

async function batched(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    const res = await Promise.allSettled(items.slice(i, i + CONCURRENCY).map(fn));
    res.forEach((r) => out.push(r.status === 'fulfilled' ? r.value : null));
  }
  return out;
}

// Public: given image URLs, return
//   { kept:     [...urls]         — property photos to store (stamped by lib/scrape.js)
//     branded:  []                — always empty now (no paid Vision / no cleaning); kept for callers
//     rejected: [{url, reason}]   — url_pattern | too_small }
// The 4th argument ({ vision }) is accepted for old callers and ignored — there is no paid step.
export async function screenPropertyImages(urls /* , source, country, opts */) {
  const list = (urls || []).filter(Boolean);
  if (!list.length) return { kept: [], branded: [], rejected: [] };

  const rejected = [];
  const urlKept = [];
  for (const u of list) (passUrlFilter(u) ? urlKept.push(u) : rejected.push({ url: u, reason: 'url_pattern' }));

  const sizeResults = await batched(urlKept, async (u) => ({ url: u, ok: await passSize(u) }));
  const kept = [];
  sizeResults.forEach((r, i) => {
    if (!r) { kept.push(urlKept[i]); return; }  // errored slot → keep (lenient)
    if (r.ok) kept.push(r.url); else rejected.push({ url: r.url, reason: 'too_small' });
  });
  return { kept, branded: [], rejected };
}
