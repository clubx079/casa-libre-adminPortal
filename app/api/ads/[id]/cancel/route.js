// POST /api/ads/<id>/cancel → { ok, ad } — the admin approved "Cancel this ad" on /ads/<id>.
// Takes it off every listing (website + app); its views / clicks are kept.
import { adsRoute } from '@/lib/adsHttp';
import { cancelAd } from '@/lib/adsData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = adsRoute(({ country, params, by }) => cancelAd(country, params.id, by));
