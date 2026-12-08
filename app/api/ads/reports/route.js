// Advertisers → Report automation (/ads/reports). GET → every advertiser of the active country with
// its report settings, schedule (which periods are sent / due / upcoming) and the send history.
// PUT { slug, settings } → save one advertiser's settings (automations row 'advertiser_reports').
import { adsRoute } from '@/lib/adsHttp';
import { reportsPage, saveReportSettings } from '@/lib/advertiserReports';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = adsRoute(async ({ country }) => reportsPage(country));

export const PUT = adsRoute(async ({ country, body, by }) => saveReportSettings(country, String(body.slug || '').slice(0, 80), body.settings || {}, by));
