// PATCH  /api/ads/<id> { …ad form } or { status } → { ok, ad }
// DELETE /api/ads/<id> → { ok }   (its views/clicks go with it)
import { adsRoute } from '@/lib/adsHttp';
import { updateAd, deleteAd } from '@/lib/adsData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const PATCH = adsRoute(({ country, params, body, by }) => updateAd(country, params.id, body, by));
export const DELETE = adsRoute(({ country, params }) => deleteAd(country, params.id));
