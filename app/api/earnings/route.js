// GET /api/earnings — every paid product of the active country (the one picked in the admin's
// country switcher) in one ledger: the automatic `payments` rows (featured listings, paid
// listings — our own record, no Stripe calls) + the manual revenue_items (partner ads, developer
// packages, Pro subscriptions, … — admin migration 018). The page filters and adds up
// (lib/earnings.js). Before 018 runs: the automatic rows only and manualReady: false.
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { activeCountry } from '@/lib/adminCountry';
import { loadLedger } from '@/lib/revenueItems';
import { canEditRevenue } from '@/lib/earnings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = getSession();
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  try {
    const out = await loadLedger(activeCountry());
    return NextResponse.json({ ...out, canEdit: canEditRevenue(session), at: new Date().toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
