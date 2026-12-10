// CSV export: GET /api/lead-finder/export?grade=AB&q=&ads=&owner=&status=&state=&run=  (same filters as the
// page), or POST { ids: [...] } to export exactly the rows on screen. Columns = the engine's leads.csv
// (Aerophone-ready first columns) + the sales status/note.
import { getSession } from '@/lib/auth';
import { exportLeads } from '@/lib/leadFinder/store';
import { filterLeads, sortLeads, leadsToCsv } from '@/lib/leadFinder/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function csvResponse(rows, name) {
  const date = new Date().toISOString().slice(0, 10);
  return new Response(leadsToCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="lender-leads-${name}-${date}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(req) {
  if (!getSession()) return new Response('unauthorized', { status: 401 });
  const sp = new URL(req.url).searchParams;
  const f = Object.fromEntries(['grade', 'q', 'ads', 'owner', 'status', 'state', 'run'].map((k) => [k, sp.get(k) || undefined]));
  try {
    const rows = sortLeads(filterLeads(await exportLeads(), f));
    return csvResponse(rows, (f.grade || 'AB').toLowerCase());
  } catch (e) { return new Response(String(e?.message || e).slice(0, 200), { status: 500 }); }
}

export async function POST(req) {
  if (!getSession()) return new Response('unauthorized', { status: 401 });
  let body;
  try { body = await req.json(); } catch { return new Response('body must be JSON', { status: 400 }); }
  const ids = Array.isArray(body?.ids) ? body.ids.map(String).slice(0, 5000) : [];
  if (!ids.length) return new Response('no ids', { status: 400 });
  try {
    const order = new Map(ids.map((id, i) => [id, i]));
    const rows = (await exportLeads(ids)).sort((a, b) => order.get(a.id) - order.get(b.id));
    return csvResponse(rows, 'selection');
  } catch (e) { return new Response(String(e?.message || e).slice(0, 200), { status: 500 }); }
}
