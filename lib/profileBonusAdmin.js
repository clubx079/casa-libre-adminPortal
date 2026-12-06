// "Complete your profile → +1 free listing" — admin side (spec 2026-12-05
// selected-offer-and-profile-bonus; the website sends it hourly from /api/cron/automations).
// The settings are the `automations` row 'profile_bonus' (no table of its own):
//   enabled / enabled_at · wait_days = days after sign-up before the first email (default 1,
//   0–60) · milestones = [every_hours, max_sends, credit_days], default [48, 10, 0]
//   (credit_days 0 = the credit runs until the end of the current month, local time) ·
//   template_id → the first email · reminder_template_id → the follow-ups ·
//   gift_template_id → the confirmation once they complete it.
// Complete = photo or logo + first and last name + title or company + confirmed WhatsApp.
// The open offer is an automation_runs row (status skipped, skip_reason offered); claimed =
// status gifted; no claim after max_sends = skip_reason not_claimed. Emails: email_log
// dedupe keys pbonus:<user id>:<n> and the confirmation pbonus-ok:<user id>.
// No default templates are created here: they (and the row) are seeded per DB by a script;
// a save creates the row if it is missing. Pure + a db-shaped save — test/profileBonusAdmin.test.js.

export const PROFILE_BONUS_ID = 'profile_bonus';
export const PROFILE_BONUS_DEFAULTS = { waitDays: 1, everyHours: 48, maxSends: 10, creditDays: 0 };
// card field → [min, max, error text]
const RANGES = {
  waitDays: [0, 60, 'Between 0 and 60 days.'],
  everyHours: [1, 720, 'Between 1 and 720 hours.'],
  maxSends: [1, 30, 'Between 1 and 30 emails.'],
  creditDays: [0, 365, 'Between 0 (until the end of the month) and 365 days.'],
};
const inRange = (k, v) => Number.isInteger(v) && v >= RANGES[k][0] && v <= RANGES[k][1];
const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
const pick = (k, v) => (inRange(k, num(v)) ? num(v) : PROFILE_BONUS_DEFAULTS[k]);

// The row → the card's fields (defaults for anything missing or out of range).
export function profileBonusConfig(row) {
  const m = Array.isArray(row?.milestones) ? row.milestones : [];
  return {
    enabled: row?.enabled === true,
    enabledAt: row?.enabled_at || null,
    waitDays: pick('waitDays', row?.wait_days),
    everyHours: pick('everyHours', m[0]),
    maxSends: pick('maxSends', m[1]),
    creditDays: pick('creditDays', m[2]),
    templateId: row?.template_id || '',
    reminderTemplateId: row?.reminder_template_id || '',
    giftTemplateId: row?.gift_template_id || '',
  };
}

// "until the end of this month" | "for 30 days"
export const creditText = (d) => (Number(d) === 0 ? 'until the end of this month' : `for ${d} ${Number(d) === 1 ? 'day' : 'days'}`);

// input uses the card's names: { waitDays, everyHours, maxSends, creditDays, templateId,
// reminderTemplateId, giftTemplateId, enabled } — only the ones given change.
export function validateProfileBonusSettings(input = {}, currentRow = null, nowIso = new Date().toISOString()) {
  const cur = profileBonusConfig(currentRow);
  const errors = {};
  const next = { ...cur };
  for (const k of Object.keys(RANGES)) {
    if (input[k] === undefined) continue;
    const n = num(input[k]);
    if (!inRange(k, n)) errors[k] = RANGES[k][2];
    else next[k] = n;
  }
  for (const k of ['templateId', 'reminderTemplateId', 'giftTemplateId']) if (input[k] !== undefined) next[k] = input[k] || '';
  const value = {
    wait_days: next.waitDays,
    milestones: [next.everyHours, next.maxSends, next.creditDays],
    template_id: next.templateId || null,
    reminder_template_id: next.reminderTemplateId || null,
    gift_template_id: next.giftTemplateId || null,
  };
  const enabled = input.enabled !== undefined ? !!input.enabled : cur.enabled;
  value.enabled = enabled;
  if (enabled && !cur.enabled) value.enabled_at = nowIso;
  if (enabled) {
    if (!value.template_id) errors.templateId = 'Pick the first email.';
    if (!value.gift_template_id) errors.giftTemplateId = 'Pick the confirmation email.';
    if (next.maxSends > 1 && !value.reminder_template_id) errors.reminderTemplateId = 'Pick the follow-up email (or send only 1 email).';
    if (errors.templateId || errors.giftTemplateId || errors.reminderTemplateId) errors.enabled = 'Pick the emails before switching it on.';
  }
  return { ok: Object.keys(errors).length === 0, value, errors };
}

// Save the card (the API route's PUT). Creates the row if it is missing (no templates).
// db = lib/db-shaped (select / insert / update).
export async function saveProfileBonus(db, input = {}, nowIso = new Date().toISOString()) {
  const [cur] = await db.select('automations', `select=*&id=eq.${PROFILE_BONUS_ID}&limit=1`);
  const v = validateProfileBonusSettings(input, cur || null, nowIso);
  if (!v.ok) return v;
  if (cur) await db.update('automations', `id=eq.${PROFILE_BONUS_ID}`, { ...v.value, updated_at: nowIso }, { returning: 'minimal' });
  else await db.insert('automations', [{ id: PROFILE_BONUS_ID, ...v.value, updated_at: nowIso }], { returning: 'minimal' });
  return { ...v, created: !cur };
}

// runs = automation_runs of profile_bonus ({ status, skip_reason }); logs = its sent email_log
// rows ({ dedupe_key }). → open offers, claimed, not claimed, emails sent (+ per email number),
// confirmations.
export function profileBonusStats(runs = [], logs = []) {
  const s = { open: 0, claimed: 0, notClaimed: 0, sent: 0, perStep: {}, confirmations: 0 };
  for (const r of runs) {
    if (r.status === 'gifted') s.claimed++;
    else if (r.status === 'skipped' && r.skip_reason === 'offered') s.open++;
    else if (r.status === 'skipped' && r.skip_reason === 'not_claimed') s.notClaimed++;
  }
  for (const l of logs) {
    const key = String(l?.dedupe_key || '');
    const m = /^pbonus:[^:]+:(\d+)$/.exec(key);
    if (m) { s.sent++; s.perStep[m[1]] = (s.perStep[m[1]] || 0) + 1; }
    else if (/^pbonus-ok:[^:]+$/.test(key)) s.confirmations++;
  }
  return s;
}
