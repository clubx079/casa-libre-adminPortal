// GET /api/push/settings → every automatic app notification of the active country with its
//     saved settings (on/off, texts, hours, limits) merged over the built-in defaults.
// PUT { kind, enabled?, title?, body?, config? } → save one (push_settings, migration 035).
//     title/body '' → back to the built-in text. The website reads them on its next run.
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { dbFor } from '@/lib/db';
import { activeCountry } from '@/lib/adminCountry';
import { dbError } from '@/lib/automationDb';
import { PUSH_DEFAULTS, mergeSettings, cleanSettingsPatch } from '@/lib/pushCatalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function payload(db) {
  const rows = await db.select('push_settings', 'select=kind,enabled,title,body,config,updated_at,updated_by');
  const saved = Object.fromEntries(rows.map((r) => [r.kind, { updated_at: r.updated_at, updated_by: r.updated_by }]));
  return { settings: mergeSettings(rows), defaults: PUSH_DEFAULTS, saved, country: activeCountry() };
}

export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  try { return NextResponse.json(await payload(dbFor(activeCountry()))); } catch (e) { return dbError(e); }
}

export async function PUT(req) {
  const s = getSession();
  if (!s) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const db = dbFor(activeCountry());
  const b = await req.json().catch(() => ({}));
  const v = cleanSettingsPatch(String(b.kind || ''), b);
  if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
  try {
    // keep what was saved before for the fields not sent (config is merged)
    const [old] = await db.select('push_settings', `select=config&kind=eq.${encodeURIComponent(v.row.kind)}&limit=1`);
    const row = { ...v.row, updated_at: new Date().toISOString(), updated_by: s.email || null };
    if (v.row.config) row.config = { ...(old?.config || {}), ...v.row.config };
    await db.insert('push_settings', [row], { upsert: true, onConflict: 'kind', returning: 'minimal' });
    return NextResponse.json(await payload(db));
  } catch (e) { return dbError(e); }
}
