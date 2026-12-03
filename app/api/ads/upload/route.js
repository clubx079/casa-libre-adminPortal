// POST /api/ads/upload (multipart: file) → { ok, url } — an ad image or logo, stored in B2 under ads/.
import { adsRoute } from '@/lib/adsHttp';
import { AdError } from '@/lib/adsData';
import * as b2 from '@/lib/b2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/gif': 'gif' };
const MAX = 3 * 1024 * 1024;

export const POST = adsRoute(async ({ req, country }) => {
  const fd = await req.formData().catch(() => null);
  const file = fd?.get('file');
  if (!file || typeof file === 'string') throw new AdError('no_file');
  const ext = TYPES[file.type];
  if (!ext) throw new AdError('bad_type', 400, { allowed: Object.keys(TYPES) });
  if (file.size > MAX) throw new AdError('too_big', 400, { maxBytes: MAX });
  const bytes = Buffer.from(await file.arrayBuffer());
  const base = String(file.name || 'image').replace(/\.[a-z0-9]+$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';
  const key = `ads/${country}/${Date.now().toString(36)}-${base}.${ext}`;
  try {
    const up = await b2.put(key, bytes, file.type);
    return { ok: true, url: up.url };
  } catch (e) {
    throw new AdError('upload_failed', 502, { detail: String(e?.message || e).slice(0, 160) });
  }
});
