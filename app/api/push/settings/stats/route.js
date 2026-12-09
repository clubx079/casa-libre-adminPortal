// GET /api/push/settings/stats → per automatic notification kind of the active country: sent (all
// time + last 30 days), opened (tapped) and the click rate base. Loaded separately from the settings
// so the switches and texts show at once (lib/pushData.js pushKindStats).
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { activeCountry } from '@/lib/adminCountry';
import { pushKindStats } from '@/lib/pushData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  try { return NextResponse.json(await pushKindStats(activeCountry())); } catch (e) {
    return NextResponse.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 });
  }
}
