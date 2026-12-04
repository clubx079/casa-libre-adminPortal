// Notifications written by the team (lib/pushCampaigns.js, table push_campaigns, migration 035).
// GET    → the saved ones (newest first) + how many phones each audience reaches right now
// POST   { id?, name, title, body, screen, property?, audience, channel } → save (new or edit).
//        screen 'property' + property = a listing link / slug / id → opens that listing.
// DELETE ?id= → remove a saved one (not while it is being sent).
// Sending: /api/push/campaigns/send. Active country.
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { dbFor } from '@/lib/db';
import { activeCountry } from '@/lib/adminCountry';
import { dbError } from '@/lib/automationDb';
import { AUDIENCES, SCREENS, CHANNELS, cleanCampaign, audienceTokens } from '@/lib/pushCampaigns';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function payload(db) {
  const [campaigns, aud] = await Promise.all([
    db.select('push_campaigns', 'select=*&order=created_at.desc&limit=200'),
    audienceTokens(db, 'all').catch(() => ({ counts: {} })),
  ]);
  return { campaigns, counts: aud.counts, audiences: AUDIENCES, screens: SCREENS, channels: CHANNELS, country: activeCountry() };
}

// A listing link (…/propiedad/<slug>), slug or id → '/property/<id>' (null if not found)
async function propertyUrl(db, ref) {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const m = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  const slug = raw.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
  const q = m ? `id=eq.${m[0]}` : `slug=eq.${encodeURIComponent(slug)}`;
  const [p] = await db.select('properties', `select=id&${q}&limit=1`).catch(() => []);
  return p ? `/property/${p.id}` : null;
}

export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  try { return NextResponse.json(await payload(dbFor(activeCountry()))); } catch (e) { return dbError(e); }
}

export async function POST(req) {
  const s = getSession();
  if (!s) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const db = dbFor(activeCountry());
  const b = await req.json().catch(() => ({}));
  try {
    let url = b.screen;
    if (b.screen === 'property') {
      url = await propertyUrl(db, b.property);
      if (!url) return NextResponse.json({ error: 'invalid', errors: { property: 'Listing not found in this country' } }, { status: 400 });
    }
    const v = cleanCampaign({ ...b, url });
    if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
    const now = new Date().toISOString();
    if (b.id) {
      if (!UUID.test(String(b.id))) return NextResponse.json({ error: 'bad id' }, { status: 400 });
      const [cur] = await db.select('push_campaigns', `select=status&id=eq.${b.id}&limit=1`);
      if (!cur) return NextResponse.json({ error: 'not found' }, { status: 404 });
      if (cur.status === 'sending') return NextResponse.json({ error: 'It is being sent right now' }, { status: 409 });
      await db.update('push_campaigns', `id=eq.${b.id}`, { ...v.row, updated_at: now }, { returning: 'minimal' });
      return NextResponse.json({ ...(await payload(db)), saved: b.id });
    }
    const [row] = await db.insert('push_campaigns', [{ ...v.row, status: 'draft', created_by: s.email || null }]);
    return NextResponse.json({ ...(await payload(db)), saved: row?.id || null });
  } catch (e) { return dbError(e); }
}

export async function DELETE(req) {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const id = new URL(req.url).searchParams.get('id');
  if (!UUID.test(String(id))) return NextResponse.json({ error: 'bad id' }, { status: 400 });
  const db = dbFor(activeCountry());
  try {
    await db.remove('push_campaigns', `id=eq.${id}&status=neq.sending`);
    return NextResponse.json(await payload(db));
  } catch (e) { return dbError(e); }
}
