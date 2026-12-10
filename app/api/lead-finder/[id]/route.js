// One lead: GET -> the full record (every field + sources); PATCH { status?, note? } -> save the sales status/note.
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getLead, saveSales, isMissingTable } from '@/lib/leadFinder/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req, { params }) {
  if (!getSession()) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const lead = await getLead(decodeURIComponent(params.id));
    return lead ? NextResponse.json({ lead }) : NextResponse.json({ error: 'not found' }, { status: 404 });
  } catch (e) {
    if (isMissingTable(e)) return NextResponse.json({ pending: true }, { status: 404 });
    return NextResponse.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 });
  }
}

export async function PATCH(req, { params }) {
  const session = getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'body must be JSON' }, { status: 400 }); }
  try {
    const saved = await saveSales(decodeURIComponent(params.id), { status: body.status, note: body.note }, session.name || session.email || null);
    return NextResponse.json({ ok: true, saved });
  } catch (e) {
    return NextResponse.json({ error: String(e?.message || e).slice(0, 200) }, { status: e?.status || 500 });
  }
}
