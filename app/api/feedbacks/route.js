import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { dbFor } from '@/lib/db';
import { activeCountry } from '@/lib/adminCountry';
import { isTestDomain } from '@/lib/internalTraffic';
import { readFeedbackStatus, saveFeedbackStatus } from '@/lib/feedbackStatus';
import { attachStatus } from '@/lib/feedbackStatusCore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/feedbacks -> user feedback (rating + message), newest first, each with its status
// (Resolved / Not resolved + what was done, lib/feedbackStatus.js). Test accounts
// (@airosofts.com, @ableman.co) are left out; the site no longer saves theirs either.
export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const db = dbFor(activeCountry());
  try {
    const [rows, status] = await Promise.all([db.select('feedback', 'select=*&order=created_at.desc&limit=1000'), readFeedbackStatus(db)]);
    return NextResponse.json({ rows: attachStatus(rows.filter((r) => !isTestDomain(r.email)), status) });
  } catch (e) {
    const msg = String(e?.message || e);
    // Table not registered yet (migration/schema-cache pending) → render empty
    // instead of a 500 that breaks the page.
    if (/does not exist|PGRST205|schema cache|not find the table/i.test(msg)) return NextResponse.json({ rows: [], pending: true });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// PATCH /api/feedbacks { id, resolved: boolean, note?: "what was done" } -> that item's new status
export async function PATCH(req) {
  const session = getSession();
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '').trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: 'id' }, { status: 400 });
  try {
    const map = await saveFeedbackStatus(dbFor(activeCountry()), id, { resolved: b.resolved === true, note: b.note }, null);   // who resolved it is not kept or shown
    return NextResponse.json({ ok: true, status: map.get(id) || null });
  } catch (e) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
