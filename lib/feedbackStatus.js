// Feedback status storage (country DB `automations` row 'feedback_status'); rules in feedbackStatusCore.js.
import 'server-only';
import { FEEDBACK_STATUS_ROW, statusMap, withStatus } from './feedbackStatusCore';

export async function readFeedbackStatus(db) {
  const [row] = await db.select('automations', `select=id,free_tiers&id=eq.${FEEDBACK_STATUS_ROW}&limit=1`).catch(() => []);
  return statusMap(row);
}

// mark one feedback item resolved / not resolved (+ what was done) → the new status map
export async function saveFeedbackStatus(db, id, change, by) {
  const cur = await readFeedbackStatus(db);
  const items = withStatus(cur, id, change, { by });
  const p = { enabled: false, free_tiers: [{ items }], updated_at: new Date().toISOString() };
  const [have] = await db.select('automations', `select=id&id=eq.${FEEDBACK_STATUS_ROW}&limit=1`).catch(() => []);
  if (have) await db.update('automations', `id=eq.${FEEDBACK_STATUS_ROW}`, p, { returning: 'minimal' });
  else await db.insert('automations', [{ id: FEEDBACK_STATUS_ROW, wait_days: 0, ...p }], { returning: 'minimal' });
  return statusMap({ free_tiers: [{ items }] });
}
