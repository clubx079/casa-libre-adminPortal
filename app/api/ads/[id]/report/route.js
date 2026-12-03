// GET /api/ads/<id>/report?days=7|30|90|0&source=all|web|app → one ad's analytics (its page: /ads/<id>, Analytics tab).
import { adsRoute } from '@/lib/adsHttp';
import { adReport } from '@/lib/adsData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = adsRoute(async ({ country, req, params }) => {
  const d = Number(new URL(req.url).searchParams.get('days'));
  const days = [7, 30, 90, 0].includes(d) ? d : 30;
  const source = new URL(req.url).searchParams.get('source') || 'all';   // all | web | app
  return { ...(await adReport(country, { adId: String(params.id || ''), source }, days)), country, range: days };
});
