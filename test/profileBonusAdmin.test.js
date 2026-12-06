import { describe, it, expect } from 'vitest';
import {
  PROFILE_BONUS_ID, PROFILE_BONUS_DEFAULTS, profileBonusConfig, validateProfileBonusSettings, saveProfileBonus, profileBonusStats, creditText,
} from '../lib/profileBonusAdmin.js';
import { templateUsage } from '../lib/automationAdmin.js';
import { automationSlots, AUTOMATION_LABELS } from '../lib/whatsappAdmin.js';
import { CATALOG } from '../lib/messageCampaigns.js';

const NOW = '2026-12-05T12:00:00.000Z';
const TPL = { templateId: 't1', reminderTemplateId: 't2', giftTemplateId: 't3' };

function fakeDb(seed = {}) {
  const t = { automations: [], email_templates: [], ...JSON.parse(JSON.stringify(seed)) };
  const where = (q) => [...String(q).matchAll(/(\w+)=eq\.([^&]+)/g)].map((m) => [m[1], decodeURIComponent(m[2])]);
  return {
    t,
    select: async (table, q) => (t[table] || []).filter((r) => where(q).every(([k, v]) => String(r[k]) === v)),
    insert: async (table, rows) => { (t[table] ||= []).push(...rows); return rows; },
    update: async (table, q, patch) => { for (const r of t[table].filter((x) => where(q).every(([k, v]) => String(x[k]) === v))) Object.assign(r, patch); return []; },
  };
}

describe('Complete your profile bonus — config', () => {
  it('defaults: off, 1 day after sign-up, every 48 h, 10 emails, credit until month end', () => {
    expect(PROFILE_BONUS_ID).toBe('profile_bonus');
    expect(PROFILE_BONUS_DEFAULTS).toEqual({ waitDays: 1, everyHours: 48, maxSends: 10, creditDays: 0 });
    expect(profileBonusConfig(null)).toEqual({
      enabled: false, enabledAt: null, waitDays: 1, everyHours: 48, maxSends: 10, creditDays: 0, templateId: '', reminderTemplateId: '', giftTemplateId: '',
    });
  });
  it('reads milestones as [every_hours, max_sends, credit_days] and the three templates', () => {
    const c = profileBonusConfig({ enabled: true, enabled_at: NOW, wait_days: 3, milestones: [24, 5, 30], template_id: 'a', reminder_template_id: 'b', gift_template_id: 'c' });
    expect(c).toMatchObject({ enabled: true, enabledAt: NOW, waitDays: 3, everyHours: 24, maxSends: 5, creditDays: 30, templateId: 'a', reminderTemplateId: 'b', giftTemplateId: 'c' });
  });
  it('falls back to the defaults for missing or out-of-range values', () => {
    expect(profileBonusConfig({ wait_days: 99, milestones: [0, 50, -1] })).toMatchObject({ waitDays: 1, everyHours: 48, maxSends: 10, creditDays: 0 });
    expect(profileBonusConfig({ milestones: [24] })).toMatchObject({ everyHours: 24, maxSends: 10, creditDays: 0 });
    expect(profileBonusConfig({ wait_days: 0 }).waitDays).toBe(0);
  });
  it('creditText', () => {
    expect(creditText(0)).toBe('until the end of this month');
    expect(creditText(1)).toBe('for 1 day');
    expect(creditText(30)).toBe('for 30 days');
  });
});

describe('Complete your profile bonus — validation', () => {
  it('writes the row columns', () => {
    const v = validateProfileBonusSettings({ waitDays: 2, everyHours: 72, maxSends: 6, creditDays: 15, ...TPL }, null, NOW);
    expect(v.ok).toBe(true);
    expect(v.value).toEqual({ wait_days: 2, milestones: [72, 6, 15], template_id: 't1', reminder_template_id: 't2', gift_template_id: 't3', enabled: false });
  });
  it('keeps the saved values for fields not sent; numbers as strings are fine', () => {
    const cur = { enabled: false, wait_days: 4, milestones: [24, 3, 7], template_id: 'x' };
    const v = validateProfileBonusSettings({ maxSends: '8' }, cur, NOW);
    expect(v.ok).toBe(true);
    expect(v.value).toMatchObject({ wait_days: 4, milestones: [24, 8, 7], template_id: 'x', reminder_template_id: null });
  });
  it('rejects out-of-range numbers, per field', () => {
    const v = validateProfileBonusSettings({ waitDays: 61, everyHours: 0, maxSends: 31, creditDays: 366 }, null, NOW);
    expect(v.ok).toBe(false);
    expect(Object.keys(v.errors).sort()).toEqual(['creditDays', 'everyHours', 'maxSends', 'waitDays']);
    expect(validateProfileBonusSettings({ everyHours: 1.5 }).errors.everyHours).toMatch(/1 and 720/);
    expect(validateProfileBonusSettings({ maxSends: '' }).errors.maxSends).toMatch(/1 and 30/);
    expect(validateProfileBonusSettings({ waitDays: 0, everyHours: 720, maxSends: 30, creditDays: 0 }).ok).toBe(true);
    expect(validateProfileBonusSettings({ everyHours: 1, maxSends: 1, creditDays: 365, waitDays: 60 }).ok).toBe(true);
  });
  it('switching on stamps enabled_at once and needs the emails', () => {
    const on = validateProfileBonusSettings({ enabled: true, ...TPL }, null, NOW);
    expect(on.ok).toBe(true);
    expect(on.value).toMatchObject({ enabled: true, enabled_at: NOW });
    const again = validateProfileBonusSettings({ maxSends: 4 }, { enabled: true, enabled_at: 'old', template_id: 't1', reminder_template_id: 't2', gift_template_id: 't3' }, NOW);
    expect(again.ok).toBe(true);
    expect(again.value.enabled).toBe(true);
    expect(again.value.enabled_at).toBeUndefined();
    const missing = validateProfileBonusSettings({ enabled: true }, null, NOW);
    expect(missing.ok).toBe(false);
    expect(missing.errors).toMatchObject({ templateId: expect.any(String), giftTemplateId: expect.any(String), reminderTemplateId: expect.any(String), enabled: expect.any(String) });
  });
  it('one email only: no follow-up template needed', () => {
    const v = validateProfileBonusSettings({ enabled: true, maxSends: 1, templateId: 't1', giftTemplateId: 't3' }, null, NOW);
    expect(v.ok).toBe(true);
  });
  it('switching off needs nothing', () => {
    const v = validateProfileBonusSettings({ enabled: false }, { enabled: true }, NOW);
    expect(v.ok).toBe(true);
    expect(v.value.enabled).toBe(false);
  });
});

describe('Complete your profile bonus — save', () => {
  it('creates the row when missing, without creating templates', async () => {
    const db = fakeDb();
    const r = await saveProfileBonus(db, { waitDays: 1, ...TPL }, NOW);
    expect(r.ok).toBe(true);
    expect(r.created).toBe(true);
    expect(db.t.automations).toEqual([{ id: 'profile_bonus', wait_days: 1, milestones: [48, 10, 0], template_id: 't1', reminder_template_id: 't2', gift_template_id: 't3', enabled: false, updated_at: NOW }]);
    expect(db.t.email_templates).toEqual([]);
  });
  it('updates the existing row', async () => {
    const db = fakeDb({ automations: [{ id: 'profile_bonus', enabled: false, wait_days: 1, milestones: [48, 10, 0], template_id: 't1', reminder_template_id: 't2', gift_template_id: 't3' }] });
    const r = await saveProfileBonus(db, { enabled: true, creditDays: 30 }, NOW);
    expect(r.ok).toBe(true);
    expect(r.created).toBe(false);
    expect(db.t.automations[0]).toMatchObject({ enabled: true, enabled_at: NOW, milestones: [48, 10, 30], updated_at: NOW });
  });
  it('writes nothing when invalid', async () => {
    const db = fakeDb();
    const r = await saveProfileBonus(db, { enabled: true }, NOW);
    expect(r.ok).toBe(false);
    expect(db.t.automations).toEqual([]);
  });
});

describe('Complete your profile bonus — stats and labels', () => {
  it('counts open / claimed / not claimed runs and the emails', () => {
    const runs = [
      { status: 'skipped', skip_reason: 'offered' }, { status: 'skipped', skip_reason: 'offered' },
      { status: 'gifted' }, { status: 'skipped', skip_reason: 'not_claimed' }, { status: 'skipped', skip_reason: 'internal' },
    ];
    const logs = [{ dedupe_key: 'pbonus:u1:1' }, { dedupe_key: 'pbonus:u1:2' }, { dedupe_key: 'pbonus:u2:1' }, { dedupe_key: 'pbonus-ok:u1' }, { dedupe_key: 'other:u1:1' }, { dedupe_key: null }];
    expect(profileBonusStats(runs, logs)).toEqual({ open: 2, claimed: 1, notClaimed: 1, sent: 3, perStep: { 1: 2, 2: 1 }, confirmations: 1 });
    expect(profileBonusStats()).toEqual({ open: 0, claimed: 0, notClaimed: 0, sent: 0, perStep: {}, confirmations: 0 });
  });
  it('shows where its templates are used, its WhatsApp slots and its campaign label', () => {
    const row = { id: 'profile_bonus', template_id: 't1', reminder_template_id: 't2', gift_template_id: 't3' };
    expect(templateUsage('t3', [row])).toEqual(['Complete your profile bonus → confirmation email']);
    expect(automationSlots(row, []).map((s) => s.slot)).toEqual(['template_id', 'reminder_template_id', 'gift_template_id']);
    expect(AUTOMATION_LABELS.profile_bonus).toMatch(/free listing/);
    expect(CATALOG.profile_bonus.group).toBe('profile');
  });
});
