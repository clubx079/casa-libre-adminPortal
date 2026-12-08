// POST /api/ads/reports/send { slug, settings? } → "Send test now": builds the report for the latest
// finished period (or the first period so far) with the form as it is on screen, and emails it ONLY
// to ADVERTISER_REPORTS_REDIRECT_TO (else omar@airosofts.com) — never to the advertiser. Logged in
// the history; the period is not marked as sent.
import { adsRoute } from '@/lib/adsHttp';
import { sendTestReport } from '@/lib/advertiserReports';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export const POST = adsRoute(async ({ country, body, by }) => sendTestReport(country, String(body.slug || '').slice(0, 80), { posted: body.settings || null, by }));
