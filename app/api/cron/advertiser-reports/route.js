// Advertisers → Report automation on its own (owner 2026-12-10): ONLY the advertiser report emails —
// no follow-ups, no views advice, no Open issues (those stay on /api/cron/issues).
// AiroBase Cron "0 10 * * *" (07:00 Paraguay) with `Authorization: Bearer {{secrets.CRON_SECRET}}`.
// One call does every country (py, bo, uy, ve, sv); ?country=py does one. ?dry=1 → only list what is due.
// For every advertiser switched on, each report period that has ended and was not sent yet is emailed
// from info@ (lib/advertiserReports.js). Never twice for the same period, so running it more often
// (or together with /api/cron/issues) is safe.
import { NextResponse } from 'next/server';
import { runAdvertiserReports } from '@/lib/advertiserReports';
import { COUNTRY_NAMES } from '@/lib/adsAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const REPORT_COUNTRIES = Object.keys(COUNTRY_NAMES);

async function handle(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!process.env.CRON_SECRET || token !== process.env.CRON_SECRET) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const one = (sp.get('country') || '').toLowerCase();
  if (one && !REPORT_COUNTRIES.includes(one)) return NextResponse.json({ error: 'bad country' }, { status: 400 });
  const dryRun = sp.get('dry') === '1';
  const results = {};
  for (const country of one ? [one] : REPORT_COUNTRIES) {
    results[country] = await runAdvertiserReports(country, { dryRun }).catch((e) => ({ error: String(e?.message || e).slice(0, 200) }));
  }
  return NextResponse.json({ ok: true, dry: dryRun, results });
}

export const GET = handle;
export const POST = handle;
