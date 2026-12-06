// POST /api/push/campaigns/send { id, mode, sendAt?, emails? } — a saved team notification:
//   mode 'now'        send it now to its audience (again, if it was sent before)
//   mode 'test'       send it only to the phones of these accounts (emails, comma separated);
//                     the notification stays as it was (not counted as sent)
//   mode 'schedule'   send at sendAt (ISO) — the website's hourly run sends it at or after that time
//   mode 'unschedule' back to a draft
// Active country. Sending: lib/pushCampaigns.js sendCampaign + lib/pushSend.js (Expo).
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { dbFor } from '@/lib/db';
import { activeCountry } from '@/lib/adminCountry';
import { dbError } from '@/lib/automationDb';
import { sendCampaign } from '@/lib/pushCampaigns';
import { sendTokenPushes } from '@/lib/pushSend';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req) {
  if (!getSession()) return bad('No autorizado', 401);
  const db = dbFor(activeCountry());
  const b = await req.json().catch(() => ({}));
  if (!UUID.test(String(b.id))) return bad('bad id');
  const now = new Date();
  try {
    const [c] = await db.select('push_campaigns', `select=*&id=eq.${b.id}&limit=1`);
    if (!c) return bad('not found', 404);
    const send = (msgs) => sendTokenPushes(db, msgs);

    if (b.mode === 'test') {
      const emails = String(b.emails || '').split(/[,\s;]+/).map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)).slice(0, 10);
      if (!emails.length) return bad('Write the email of the account(s) to test on');
      const users = await db.select('users', `select=id,email&email=in.(${emails.map((e) => `"${e.replace(/"/g, '')}"`).join(',')})`);
      if (!users.length) return bad('No account with that email in this country');
      const r = await sendCampaign(db, send, c, { test: { userIds: new Set(users.map((u) => String(u.id))) }, now });
      return NextResponse.json({ ok: true, result: r, found: users.map((u) => u.email) });
    }
    if (b.mode === 'now') {
      // claim it so a double click (or the hourly run) can't send it twice at once
      const claimed = await db.update('push_campaigns', `id=eq.${c.id}&status=neq.sending`, { status: 'sending', updated_at: now.toISOString() });
      if (!claimed?.length) return bad('It is being sent right now', 409);
      try {
        const r = await sendCampaign(db, send, c, { now });
        return NextResponse.json({ ok: true, result: r });
      } catch (e) {
        await db.update('push_campaigns', `id=eq.${c.id}`, { status: 'failed', updated_at: new Date().toISOString() }).catch(() => {});
        throw e;
      }
    }
    if (b.mode === 'schedule') {
      const at = new Date(b.sendAt);
      if (Number.isNaN(at.getTime())) return bad('Pick a date and time');
      if (at.getTime() < now.getTime() - 60e3) return bad('That time has passed');
      if (c.status === 'sending') return bad('It is being sent right now', 409);
      await db.update('push_campaigns', `id=eq.${c.id}`, { status: 'scheduled', send_at: at.toISOString(), updated_at: now.toISOString() }, { returning: 'minimal' });
      return NextResponse.json({ ok: true, scheduled: at.toISOString() });
    }
    if (b.mode === 'unschedule') {
      await db.update('push_campaigns', `id=eq.${c.id}&status=eq.scheduled`, { status: c.sent_at ? 'sent' : 'draft', send_at: null, updated_at: now.toISOString() }, { returning: 'minimal' });
      return NextResponse.json({ ok: true });
    }
    return bad('unknown mode');
  } catch (e) { return dbError(e); }
}
