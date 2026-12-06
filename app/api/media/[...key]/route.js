import { getObject } from '@/lib/b2';

export const runtime = 'nodejs';

// Public image proxy for a PRIVATE Backblaze bucket.
// GET /api/media/<key...>  -> streams the object's bytes.
// The bucket stays private; only objects whose key is known are served, and the
// B2 credentials never leave the server. Cached hard so repeat views are cheap.
const safeDecode = (p) => { try { return decodeURIComponent(p); } catch { return p; } };
const isMissing = (e) => e?.$metadata?.httpStatusCode === 404 || e?.name === 'NoSuchKey';

export async function GET(_req, { params }) {
  // Next.js has already decoded each path part once. Links are built for one more decode, but a
  // stored name that itself holds "%" (e.g. "website_images%2F...") only matches the part as
  // given (2026-12-06), so that reading is tried when the first finds nothing.
  const parts = params.key || [];
  const key = parts.map(safeDecode).join('/');
  const asGiven = parts.join('/');
  if (!key) return new Response('Not found', { status: 404 });

  try {
    let obj;
    try { obj = await getObject(key); } catch (e) {
      if (!isMissing(e) || asGiven === key) throw e;
      obj = await getObject(asGiven);
    }
    const web = obj.body?.transformToWebStream ? obj.body.transformToWebStream() : obj.body;
    const headers = {
      'Content-Type': obj.contentType,
      'Cache-Control': 'public, max-age=604800, immutable',
    };
    if (obj.contentLength != null) headers['Content-Length'] = String(obj.contentLength);
    if (obj.etag) headers['ETag'] = obj.etag;
    return new Response(web, { headers });
  } catch (e) {
    const status = isMissing(e) ? 404 : 502;
    return new Response('Image unavailable', { status });
  }
}

export async function HEAD(req, ctx) {
  const res = await GET(req, ctx);
  return new Response(null, { status: res.status, headers: res.headers });
}
