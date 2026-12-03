// GET /api/ads/stats?days=7|30|90|0 → Ads → Performance (totals, per ad, per day, per area, per placement)
import { adsRoute } from '@/lib/adsHttp';
import { adStats } from '@/lib/adsData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = adsRoute(async ({ country, req }) => {
  const d = Number(new URL(req.url).searchParams.get('days'));
  const days = [7, 30, 90, 0].includes(d) ? d : 30;
  return { country, days, ...(await adStats(country, days)) };
});
