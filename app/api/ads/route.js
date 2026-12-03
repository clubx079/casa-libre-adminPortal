// GET  /api/ads  → { country, ads, areas }   (Ads → Settings)
// POST /api/ads  { …ad form } → { ok, ad } | 400 { error: 'invalid', errors: [field…] }
import { adsRoute } from '@/lib/adsHttp';
import { listAds, listAreas, createAd } from '@/lib/adsData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = adsRoute(async ({ country }) => {
  const [ads, areas] = await Promise.all([listAds(country), listAreas(country).catch(() => [])]);
  return { country, ads, areas };
});
export const POST = adsRoute(({ country, body, by }) => createAd(country, body, by));
