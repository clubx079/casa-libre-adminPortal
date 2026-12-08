// GET /api/ads/reports/download?slug=&format=pdf|csv&window=<from>..<to>&lang=&sections=a,b&milestones=7,14,30&loop=1&every=30&launch=YYYY-MM-DD
// → the advertiser report file (latest finished period when no window is given). Unsaved form
// choices can be passed so the download matches the screen.
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { activeCountry } from '@/lib/adminCountry';
import { isMissingTable } from '@/lib/automationDb';
import { AdError } from '@/lib/adsData';
import { downloadReport } from '@/lib/advertiserReports';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req) {
  if (!getSession()) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const posted = {};
  if (sp.get('lang')) posted.lang = sp.get('lang');
  if (sp.get('sections')) posted.sections = sp.get('sections').split(',');
  if (sp.get('milestones')) posted.milestones = sp.get('milestones');
  if (sp.has('loop')) posted.loop = sp.get('loop') === '1';
  if (sp.get('every')) posted.loopEvery = sp.get('every');
  if (sp.has('launch')) posted.launchOn = sp.get('launch') || null;
  try {
    const f = await downloadReport(activeCountry(), String(sp.get('slug') || '').slice(0, 80), {
      format: sp.get('format') === 'csv' ? 'csv' : 'pdf', windowKey: sp.get('window') || null, posted: Object.keys(posted).length ? posted : null,
    });
    return new NextResponse(f.bytes, {
      headers: {
        'Content-Type': f.mimeType === 'text/csv' ? 'text/csv; charset=utf-8' : f.mimeType,
        'Content-Disposition': `attachment; filename="${f.name}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    if (e instanceof AdError) return NextResponse.json({ error: e.code }, { status: e.status });
    if (isMissingTable(e)) return NextResponse.json({ error: 'migration_pending' }, { status: 409 });
    return NextResponse.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 });
  }
}
