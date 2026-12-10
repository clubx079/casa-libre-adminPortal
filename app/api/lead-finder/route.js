// Lead Finder list: GET /api/lead-finder -> { leads (list columns), runs } from the CONTROL DB.
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { listLeads, isMissingTable } from '@/lib/leadFinder/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try { return NextResponse.json(await listLeads()); }
  catch (e) {
    if (isMissingTable(e)) return NextResponse.json({ pending: true, leads: [], runs: [] });
    return NextResponse.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 });
  }
}
