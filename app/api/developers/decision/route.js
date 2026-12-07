// POST /api/developers/decision { kind: 'developer'|'project', id, action, note? }
//   developer: approve | changes (→ needs_changes) | reject | suspend | unsuspend (→ approved)
//   project:   approve (sets published_at the first time; from suspended = reactivate) | changes (→ draft + note) | reject | suspend
//   developer: approve_changes | decline_changes (migration 040, owner 2026-12-07): the company
//              details an approved developer edited → applied / dropped (note kept); status unchanged.
//   developer: delete (owner 2026-12-07) → lib/devpackData.js deleteDeveloper: the website cancels an
//              open plan first (502 cancel_failed = nothing changed), then status 'deleted', projects
//              paused, units off, website refreshed, the developer emailed.
//              → { ok, row, cancel, invoicesVoided, units, revalidate, email, whatsapp }
// → { ok, row, units: { active, inactive }, revalidate, email, whatsapp }
// The row's status, review_note, reviewed_by (admin email) and reviewed_at are set; the units of the
// affected projects get core.unitAdminStatus; the website is asked to revalidate; the developer gets
// an email + (template APPROVED in Relay) a WhatsApp.
import { devpackRoute } from '@/lib/devpackHttp';
import { decide, deleteDeveloper, decideChanges } from '@/lib/devpackData';
import { CHANGE_ACTIONS } from '@/lib/devpackAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = devpackRoute(({ country, body, by }) => {
  if (body.kind === 'developer' && body.action === 'delete') return deleteDeveloper(country, { id: body.id, note: body.note, by });
  if (body.kind === 'developer' && CHANGE_ACTIONS.includes(body.action)) return decideChanges(country, { id: body.id, action: body.action, note: body.note, by });
  return decide(country, { kind: body.kind, id: body.id, action: body.action, note: body.note, by });
});
