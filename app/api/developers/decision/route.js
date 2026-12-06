// POST /api/developers/decision { kind: 'developer'|'project', id, action, note? }
//   developer: approve | changes (→ needs_changes) | reject | suspend | unsuspend (→ approved)
//   project:   approve (sets published_at the first time; from suspended = reactivate) | changes (→ draft + note) | reject | suspend
//   developer: delete (owner 2026-12-07) → lib/devpackData.js deleteDeveloper: the website cancels an
//              open plan first (502 cancel_failed = nothing changed), then status 'deleted', projects
//              paused, units off, website refreshed, the developer emailed.
//              → { ok, row, cancel, invoicesVoided, units, revalidate, email, whatsapp }
// → { ok, row, units: { active, inactive }, revalidate, email, whatsapp }
// The row's status, review_note, reviewed_by (admin email) and reviewed_at are set; the units of the
// affected projects get core.unitAdminStatus; the website is asked to revalidate; the developer gets
// an email + (template APPROVED in Relay) a WhatsApp.
import { devpackRoute } from '@/lib/devpackHttp';
import { decide, deleteDeveloper } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = devpackRoute(({ country, body, by }) => (body.kind === 'developer' && body.action === 'delete'
  ? deleteDeveloper(country, { id: body.id, note: body.note, by })
  : decide(country, { kind: body.kind, id: body.id, action: body.action, note: body.note, by })));
