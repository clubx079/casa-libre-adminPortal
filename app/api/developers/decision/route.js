// POST /api/developers/decision { kind: 'developer'|'project', id, action, note? }
//   developer: approve | changes (→ needs_changes) | reject | suspend | unsuspend (→ approved)
//   project:   approve (sets published_at the first time) | changes (→ draft + note) | reject | suspend
// → { ok, row, units: { active, inactive }, revalidate, email, whatsapp }
// The row's status, review_note, reviewed_by (admin email) and reviewed_at are set; the units of the
// affected projects get core.unitAdminStatus; the website is asked to revalidate; the developer gets
// an email + (template APPROVED in Relay) a WhatsApp.
import { devpackRoute } from '@/lib/devpackHttp';
import { decide } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = devpackRoute(({ country, body, by }) => decide(country, {
  kind: body.kind, id: body.id, action: body.action, note: body.note, by,
}));
