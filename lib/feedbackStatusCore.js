// Feedback → "Resolved / Not resolved" (pure part; storage in lib/feedbackStatus.js).
// Each feedback item can be marked resolved with what was done, by whom and when, so the team and
// the AI reports (Admin Manager) stop treating handled complaints as open. Saved in the country DB's
// `automations` table as the row 'feedback_status' (free_tiers[0] = { items: { <feedback id>: status } })
// — the same no-new-table pattern as Open issues. Test: test/feedbackStatus.test.js
export const FEEDBACK_STATUS_ROW = 'feedback_status';
const clean = (s, max) => { const t = String(s ?? '').trim(); return t ? t.slice(0, max) : null; };

// one status → { resolved, note, by, at } (or null when there's nothing to keep)
export function normalizeStatus(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const resolved = raw.resolved === true;
  const note = clean(raw.note, 1000);
  if (!resolved && !note) return null;
  return { resolved, note, by: clean(raw.by, 120), at: clean(raw.at, 40) };
}

// the stored row → Map(feedback id → status)
export function statusMap(row) {
  const items = row && Array.isArray(row.free_tiers) && row.free_tiers[0] && typeof row.free_tiers[0] === 'object' ? row.free_tiers[0].items : null;
  const m = new Map();
  if (items && typeof items === 'object') for (const [id, v] of Object.entries(items)) { const s = normalizeStatus(v); if (s) m.set(String(id), s); }
  return m;
}

// apply one change → the new items object to store
export function withStatus(map, id, { resolved, note }, { by = null, at = new Date().toISOString() } = {}) {
  const next = new Map(map);
  const s = normalizeStatus({ resolved: resolved === true, note, by, at });
  if (s) next.set(String(id), s); else next.delete(String(id));
  return Object.fromEntries(next);
}

// feedback rows + their status (status: null = not resolved and no note)
export const attachStatus = (rows = [], map = new Map()) => rows.map((r) => ({ ...r, status: map.get(String(r.id)) || null }));
export const isResolved = (r, map) => !!(map?.get(String(r?.id))?.resolved);
