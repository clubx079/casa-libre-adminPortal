// Pure helpers for the Email templates + Automations pages (validation, stats, the
// per-country email frame). No I/O, so they're unit-tested in test/automationAdmin.test.js.
import { templateVars } from './emailTemplateRender.js';
import { PLAY_STORE_URL, APP_STORE_URL } from './appLinks.js';

export const AUTOMATION_ID = 'first_listing_free_home';
export const VIEWS_AUTOMATION_ID = 'listing_views_milestone';
export const DRAFTS_AUTOMATION_ID = 'draft_reminders';
export const DUPLICATES_AUTOMATION_ID = 'duplicate_listings';
// "Listing deleted → ask why": the website emails the owner right after they delete a listing
// (buyer lib/listingDeleted.js). Same settings as the duplicates card: on/off + one template.
export const DELETED_AUTOMATION_ID = 'listing_deleted';

// Same country facts the buyer portal renders emails with (lib/country.js there).
const COUNTRIES = {
  py: { tld: '.py', countryName: 'Paraguay', site: 'https://casa-libre.com.py', sender: 'casa-libre.com.py' },
  bo: { tld: '.bo', countryName: 'Bolivia', site: 'https://casa-libre.com.bo', sender: 'casa-libre.com.bo' },
  uy: { tld: '.uy', countryName: 'Uruguay', site: 'https://uy.casa-libre.com', sender: 'uy.casa-libre.com' },
  ve: { tld: '.ve', countryName: 'Venezuela', site: 'https://casa-libre.com.ve', sender: 'casa-libre.com.ve' },
  sv: { tld: '.sv', countryName: 'El Salvador', site: 'https://sv.casa-libre.com', sender: 'sv.casa-libre.com' },   // live since 2026-11-06 (Resend domain verified)
};
export const countryInfo = (code) => COUNTRIES[String(code || '').toLowerCase()] || COUNTRIES.py;

// The frame lib/emailTemplateRender.js draws: badges are data URIs in the preview and
// cid: images in a real/test send.
export function countryFrame(code, badges = {}) {
  const c = countryInfo(code);
  return { brand: 'Casa-Libre', tld: c.tld, countryName: c.countryName, downloadUrl: APP_STORE_URL, playUrl: PLAY_STORE_URL, ...badges };
}

const KNOWN = new Set(templateVars.map((v) => v.key));
const unknownVars = (s) => [...String(s || '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]).filter((k) => !KNOWN.has(k));
const trimOrNull = (s) => { const v = String(s ?? '').trim(); return v || null; };

export function validateTemplate(input = {}) {
  const value = {
    name: String(input.name ?? '').trim(),
    subject: String(input.subject ?? '').trim(),
    heading: String(input.heading ?? '').trim(),
    body: String(input.body ?? '').replace(/\r\n/g, '\n').trim(),
    button_label: trimOrNull(input.button_label),
    button_url: trimOrNull(input.button_url),
    is_active: input.is_active !== false,
  };
  const errors = {};
  if (!value.name) errors.name = 'Give the template a name.';
  if (!value.subject) errors.subject = 'The subject is required.';
  if (!value.body) errors.body = 'Write the email body.';
  if (value.name.length > 120) errors.name = 'Keep the name under 120 characters.';
  if (value.subject.length > 200) errors.subject = 'Keep the subject under 200 characters.';
  if (value.button_label && !value.button_url) errors.button_url = 'Add the button link (a variable like {{property_url}} or an https:// address).';
  if (value.button_url && !/^\{\{\s*[a-z_]+url\s*\}\}$/i.test(value.button_url) && !/^https?:\/\/\S+$/i.test(value.button_url)) errors.button_url = 'The button link must be a link variable (e.g. {{extend_url}}) or start with https://';
  if (value.button_url && !value.button_label) errors.button_label = 'Add the button text.';
  for (const f of ['subject', 'heading', 'body', 'button_label', 'button_url']) {
    const bad = unknownVars(value[f]);
    if (bad.length && !errors[f]) errors[f] = `Unknown variable: {{${bad[0]}}}`;
  }
  return { ok: Object.keys(errors).length === 0, value, errors };
}

const RANGES = { wait_days: [0, 60], free_days: [1, 365], remind_days_before: [1, 60], later_free_days: [1, 365], first_tier_count: [0, 100000] };

// input = fields being changed; current = the saved row; nowIso stamps enabled_at.
export function validateSettings(input = {}, current = {}, nowIso = new Date().toISOString()) {
  const value = {};
  const errors = {};
  for (const [k, [min, max]] of Object.entries(RANGES)) {
    if (input[k] === undefined) continue;
    const n = Number(input[k]);
    if (!Number.isInteger(n) || n < min || n > max) errors[k] = k === 'first_tier_count' ? `Between ${min} and ${max} sellers.` : `Between ${min} and ${max} days.`;
    else value[k] = n;
  }
  // Tier list (migration 010): [{ sellers, days }, …], 1–10 rows. The first row is mirrored
  // into first_tier_count/free_days so older code and the emails keep the right numbers.
  if (input.free_tiers !== undefined) {
    const list = input.free_tiers;
    if (!Array.isArray(list) || !list.length) errors.free_tiers = 'Add at least one tier.';
    else if (list.length > 10) errors.free_tiers = 'Up to 10 tiers.';
    else {
      const clean = list.map((t, i) => {
        const s = Number(t?.sellers), d = Number(t?.days);
        if (!Number.isInteger(s) || s < 1 || s > 100000) errors[`tier_${i}_sellers`] = 'Between 1 and 100000 sellers.';
        if (!Number.isInteger(d) || d < 1 || d > 365) errors[`tier_${i}_days`] = 'Between 1 and 365 days.';
        return { sellers: s, days: d };
      });
      if (!Object.keys(errors).some((k) => k.startsWith('tier_'))) {
        value.free_tiers = clean;
        value.first_tier_count = clean[0].sellers;
        value.free_days = clean[0].days;
      }
    }
  }
  const tierDays = (value.free_tiers ?? current.free_tiers ?? []).map((t) => Number(t.days)).filter(Number.isFinite);
  const free = value.free_days ?? current.free_days;
  const later = value.later_free_days ?? current.later_free_days;
  const remind = value.remind_days_before ?? current.remind_days_before;
  // The reminder has to fit inside the SHORTEST gift (e.g. day 6 of a 7-day gift).
  const shortest = Math.min(...[free, later, ...tierDays].filter((d) => d != null));
  if (Number.isFinite(shortest) && remind != null && remind >= shortest && !errors.remind_days_before) errors.remind_days_before = `The reminder must come before the free days end (less than ${shortest}).`;
  // "Selected offer" mode (spec 2026-12-05): milestones = [credit_days, every_hours, max_sends];
  // null = the old "after the first listing" mode. template_id = the confirmation email.
  if (input.milestones !== undefined) {
    const m = input.milestones;
    if (m === null) value.milestones = null;
    else if (!Array.isArray(m) || m.length !== 3) errors.milestones = 'Set the credit days, the follow-up hours and the number of emails.';
    else {
      const nums = m.map((x) => (x === '' || x === null ? NaN : Number(x)));
      SELECTED_FIELDS.forEach(([k, min, max, unit], i) => {
        if (!Number.isInteger(nums[i]) || nums[i] < min || nums[i] > max) errors[k] = `Between ${min} and ${max} ${unit}.`;
      });
      if (!SELECTED_FIELDS.some(([k]) => errors[k])) value.milestones = nums;
    }
  }
  for (const k of ['gift_template_id', 'reminder_template_id', 'template_id']) if (input[k] !== undefined) value[k] = input[k] || null;
  if (input.enabled !== undefined) {
    value.enabled = !!input.enabled;
    if (value.enabled && !current.enabled) value.enabled_at = nowIso;
  }
  return { ok: Object.keys(errors).length === 0, value, errors };
}

// milestones of the first-listing automation in "selected offer" mode, in order.
export const SELECTED_FIELDS = [['credit_days', 1, 365, 'days'], ['every_hours', 1, 720, 'hours'], ['max_sends', 1, 30, 'emails']];
export const SELECTED_DEFAULTS = [30, 48, 10];
// The row → { selected, creditDays, everyHours, maxSends } (defaults when the old mode is on).
export function selectedOffer(row) {
  const m = row?.milestones;
  const ok = Array.isArray(m) && m.length === 3 && m.every((x) => Number.isInteger(Number(x)));
  const [creditDays, everyHours, maxSends] = ok ? m.map(Number) : SELECTED_DEFAULTS;
  return { selected: ok, creditDays, everyHours, maxSends };
}

export function automationStats(runs = [], payments = []) {
  const s = { inFlow: 0, offered: 0, selected: 0, gifted: 0, creditOnly: 0, reminded: 0, converted: 0, done: 0, notClaimed: 0, skipped: 0, revenueUsd: 0 };
  const convertedAt = new Map();
  for (const r of runs) {
    // Gift offered, waiting for the seller's "Verificar mi publicación" click (buyer firstListing.js).
    // 'selected' = the same open offer from the sign-up ("selected offer") mode.
    if (r.status === 'skipped' && (r.skip_reason === 'offered' || r.skip_reason === 'selected')) {
      s.offered++;
      if (r.skip_reason === 'selected') s.selected++;
      continue;
    }
    if (r.status === 'skipped' && r.skip_reason === 'not_claimed') { s.notClaimed++; continue; }
    if (r.status === 'skipped') { s.skipped++; continue; }
    s.gifted++;
    // claimed in selected mode with no listing yet: only the free listing credit so far
    if (r.status === 'gifted' && !r.property_id) s.creditOnly++;
    if (r.status === 'gifted' || r.status === 'reminded') s.inFlow++;
    if (r.reminded_at || r.status === 'reminded') s.reminded++;
    if (r.status === 'converted') { s.converted++; convertedAt.set(String(r.property_id), r.gifted_at); }
    if (r.status === 'done') s.done++;
  }
  for (const p of payments) {
    const since = convertedAt.get(String(p.property_id));
    if (since && p.status === 'succeeded' && Date.parse(p.created_at) > Date.parse(since)) s.revenueUsd += Number(p.amount_usd) || 0;
  }
  s.revenueUsd = Math.round(s.revenueUsd * 100) / 100;
  return s;
}

// Which automation steps use a template (blocks deleting it; shown in the list).
export function templateUsage(templateId, automations = []) {
  const out = [];
  for (const a of automations) {
    if (a.id === VIEWS_AUTOMATION_ID) {
      if (String(a.template_id) === String(templateId)) out.push('Listing getting views → email');
      continue;
    }
    if (a.id === DRAFTS_AUTOMATION_ID) {
      if (String(a.template_id) === String(templateId)) out.push('Unfinished draft reminders → email');
      continue;
    }
    if (a.id === 'no_listing_nudge') {
      if (String(a.template_id) === String(templateId)) out.push('Signed up, no listing → welcome email');
      if (String(a.reminder_template_id) === String(templateId)) out.push('Signed up, no listing → second email');
      continue;
    }
    if (a.id === 'profile_photo_face') {
      if (String(a.template_id) === String(templateId)) out.push('Show your face → first email');
      if (String(a.reminder_template_id) === String(templateId)) out.push('Show your face → later emails');
      continue;
    }
    if (a.id === 'profile_personalization') {
      if (String(a.template_id) === String(templateId)) out.push('Personalize your profile → first email');
      if (String(a.reminder_template_id) === String(templateId)) out.push('Personalize your profile → later emails');
      continue;
    }
    if (a.id === 'profile_bonus') {
      if (String(a.template_id) === String(templateId)) out.push('Complete your profile bonus → first email');
      if (String(a.reminder_template_id) === String(templateId)) out.push('Complete your profile bonus → follow-up emails');
      if (String(a.gift_template_id) === String(templateId)) out.push('Complete your profile bonus → confirmation email');
      continue;
    }
    if (a.id === DELETED_AUTOMATION_ID) {
      if (String(a.template_id) === String(templateId)) out.push('Listing deleted → ask-why email');
      continue;
    }
    if (a.id === 'weekly_newsletter') {
      const rot = Array.isArray(a.free_tiers) && Array.isArray(a.free_tiers[0]?.rotation) ? a.free_tiers[0].rotation : [];
      if (rot.some((r) => String(r?.template_id) === String(templateId))) out.push('Weekly newsletter → rotation');
      continue;
    }
    if (a.id === 'referral_promo') {
      if (String(a.template_id) === String(templateId)) out.push('Promote the referral program → email');
      continue;
    }
    if (a.id === 'share_feature_promo') {
      if (String(a.template_id) === String(templateId)) out.push('Share feature announcement → email');
      continue;
    }
    if (a.id === 'paid_listings') {
      if (String(a.template_id) === String(templateId)) out.push('Paid listings → ends-soon email');
      if (String(a.reminder_template_id) === String(templateId)) out.push('Paid listings → ended email');
      if (String(a.gift_template_id) === String(templateId)) out.push('Paid listings → plan for agents email');
      continue;
    }
    if (a.id !== AUTOMATION_ID) continue;
    if (String(a.gift_template_id) === String(templateId)) out.push('First listing → gift email');
    if (String(a.reminder_template_id) === String(templateId)) out.push('First listing → ending-soon email');
    if (a.template_id && String(a.template_id) === String(templateId)) out.push('First listing → selected offer confirmation email');
  }
  return out;
}

// "25, 50, 100" | [25, '50'] → sorted unique numbers (NaN kept as NaN to be rejected).
export function parseMilestones(input) {
  const parts = Array.isArray(input) ? input : String(input ?? '').split(/[,\s]+/).filter(Boolean);
  const nums = parts.map((x) => (/^\d+$/.test(String(x).trim()) ? Number(String(x).trim()) : NaN));
  return [...new Set(nums)].sort((a, b) => a - b);
}

// Settings for the "listing getting views" automation.
export function validateViewsSettings(input = {}, current = {}, nowIso = new Date().toISOString()) {
  const value = {};
  const errors = {};
  if (input.milestones !== undefined) {
    const m = parseMilestones(input.milestones);
    if (!m.length) errors.milestones = 'Add at least one view number, e.g. 50.';
    else if (m.some((n) => !Number.isInteger(n) || n < 1 || n > 1000000)) errors.milestones = 'Use whole numbers between 1 and 1,000,000, separated by commas.';
    else if (m.length > 10) errors.milestones = 'Use at most 10 view numbers.';
    else value.milestones = m;
  }
  if (input.template_id !== undefined) value.template_id = input.template_id || null;
  if (input.enabled !== undefined) {
    value.enabled = !!input.enabled;
    if (value.enabled && !current.enabled) value.enabled_at = nowIso;
  }
  const next = { ...current, ...value };
  if (next.enabled && !errors.milestones && (!next.template_id || !(next.milestones || []).length)) {
    errors.enabled = 'Set the view numbers and pick a template before switching it on.';
  }
  return { ok: Object.keys(errors).length === 0, value, errors };
}

// ── "Unfinished draft reminders" (buyer portal lib/automations/draftReminders.js) ──
// automations.milestones = the reminder steps in HOURS since the draft was last changed,
// e.g. [24, 72, 168]. The page edits them as { value, unit: 'hours' | 'days' } rows.
export const DRAFT_STEPS = { max: 5, minHours: 1, maxHours: 60 * 24 };

// 72 → { value: 3, unit: 'days' }; 30 → { value: 30, unit: 'hours' }
export const stepFromHours = (h) => (Number(h) % 24 === 0 ? { value: Number(h) / 24, unit: 'days' } : { value: Number(h), unit: 'hours' });
export const stepsFromHours = (list) => (Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b).map(stepFromHours);

// "after 1 day · 3 days · 7 days" style label for one step.
export const stepLabel = (h) => { const s = stepFromHours(h); return `${s.value} ${s.unit === 'days' ? (s.value === 1 ? 'day' : 'days') : (s.value === 1 ? 'hour' : 'hours')}`; };

export function validateDraftSettings(input = {}, current = {}, nowIso = new Date().toISOString()) {
  const value = {};
  const errors = {};
  if (input.steps !== undefined) {
    const list = input.steps;
    if (!Array.isArray(list) || !list.length) errors.steps = 'Add at least one reminder.';
    else if (list.length > DRAFT_STEPS.max) errors.steps = `Up to ${DRAFT_STEPS.max} reminders.`;
    else {
      const hours = list.map((s, i) => {
        const v = Number(s?.value);
        const mult = s?.unit === 'days' ? 24 : s?.unit === 'hours' ? 1 : 0;
        if (!mult) errors[`step_${i}`] = 'Pick hours or days.';
        else if (!Number.isInteger(v) || v < 1) errors[`step_${i}`] = 'A whole number, 1 or more.';
        else if (v * mult > DRAFT_STEPS.maxHours) errors[`step_${i}`] = 'At most 60 days.';
        return v * mult;
      });
      if (!Object.keys(errors).some((k) => k.startsWith('step_'))) {
        if (new Set(hours).size !== hours.length) errors.steps = 'Two reminders at the same time — give each one a different wait.';
        else value.milestones = [...hours].sort((a, b) => a - b);
      }
    }
  }
  if (input.template_id !== undefined) value.template_id = input.template_id || null;
  if (input.enabled !== undefined) {
    value.enabled = !!input.enabled;
    if (value.enabled && !current.enabled) value.enabled_at = nowIso;
  }
  const next = { ...current, ...value };
  if (next.enabled && !errors.steps && !Object.keys(errors).some((k) => k.startsWith('step_')) && (!next.template_id || !(next.milestones || []).length)) {
    errors.enabled = 'Set at least one reminder and pick a template before switching it on.';
  }
  return { ok: Object.keys(errors).length === 0, value, errors };
}

// "Same property listed twice": just a template and the on/off switch.
export function validateDuplicateSettings(input = {}, current = {}, nowIso = new Date().toISOString()) {
  const value = {};
  const errors = {};
  if (input.template_id !== undefined) value.template_id = input.template_id || null;
  if (input.enabled !== undefined) {
    value.enabled = !!input.enabled;
    if (value.enabled && !current.enabled) value.enabled_at = nowIso;
  }
  const next = { ...current, ...value };
  if (next.enabled && !next.template_id) errors.enabled = 'Pick a template before switching it on.';
  return { ok: Object.keys(errors).length === 0, value, errors };
}

// Sent emails per step, from email_log dedupe keys draft:<draft id>:<step>.
export function draftStepCounts(logs = []) {
  const per = {};
  for (const l of logs) {
    const m = /^draft:[^:]+:(\d+)$/.exec(String(l?.dedupe_key || ''));
    if (m) per[m[1]] = (per[m[1]] || 0) + 1;
  }
  return per;
}
