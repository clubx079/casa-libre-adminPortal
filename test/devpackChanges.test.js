// An approved developer's edited company details wait for the team (owner 2026-12-07): the admin
// approves them (applied to the row) or declines them (with a note); the account stays approved.
import { describe, it, expect } from 'vitest';
import { CHANGE_FIELDS, checkChanges, changesPatch, changeRows, decisionMessage } from '../lib/devpackAdmin.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const DEV = { id: 'd1', status: 'approved', brand: 'Torre SA', legal_name: 'Torre S.A.', tax_id: '800-1', website: 'https://t.com', pending_changes: { brand: 'Torre Nueva', website: null, slug: 'hack', status: 'approved' }, changes_submitted_at: '2026-12-07T10:00:00Z' };

describe('developer changes', () => {
  it('only the company fields can be changed (same list as the website)', () => {
    expect(CHANGE_FIELDS).toEqual(['brand', 'legal_name', 'tax_id', 'founded_year', 'website', 'instagram', 'facebook', 'about']);
  });

  it('checkChanges: needs waiting changes on a live account', () => {
    expect(checkChanges(DEV).ok).toBe(true);
    expect(checkChanges({ ...DEV, pending_changes: null })).toEqual({ ok: false, error: 'no_changes' });
    expect(checkChanges({ ...DEV, pending_changes: {} })).toEqual({ ok: false, error: 'no_changes' });
    expect(checkChanges({ ...DEV, status: 'deleted' })).toEqual({ ok: false, error: 'developer_deleted' });
  });

  it('approve: the changes are applied (unknown keys ignored), the status stays', () => {
    const p = changesPatch(DEV, 'approve_changes', { by: 'a@x', now: NOW });
    expect(p).toEqual({
      brand: 'Torre Nueva', website: null,
      pending_changes: null, changes_submitted_at: null, changes_note: null,
      reviewed_by: 'a@x', reviewed_at: '2026-12-07T12:00:00.000Z', updated_at: '2026-12-07T12:00:00.000Z',
    });
    expect('status' in p).toBe(false);
    expect('slug' in p).toBe(false);
  });

  it('decline: nothing applied, the note is kept for the developer', () => {
    expect(changesPatch(DEV, 'decline_changes', { note: ' RUC wrong ', by: 'a@x', now: NOW })).toEqual({
      pending_changes: null, changes_submitted_at: null, changes_note: 'RUC wrong',
      reviewed_by: 'a@x', reviewed_at: '2026-12-07T12:00:00.000Z', updated_at: '2026-12-07T12:00:00.000Z',
    });
  });

  it('changeRows: current → proposed for the drawer', () => {
    expect(changeRows(DEV)).toEqual([{ field: 'brand', from: 'Torre SA', to: 'Torre Nueva' }, { field: 'website', from: 'https://t.com', to: null }]);
    expect(changeRows({ ...DEV, pending_changes: null })).toEqual([]);
  });

  it('emails: approved / declined, in Spanish, the note shown', () => {
    const ok = decisionMessage('developer', 'approve_changes', { name: 'Ana Paz', brand: 'Torre Nueva', panelUrl: 'https://x/cuenta/desarrollador' });
    expect(ok.tpl.subject).toMatch(/Torre Nueva/);
    expect(ok.tpl.body).toMatch(/aprobamos/i);
    expect(ok.whatsapp).toBe(null);
    const no = decisionMessage('developer', 'decline_changes', { name: 'Ana', brand: 'Torre SA', note: 'RUC wrong', panelUrl: 'https://x' });
    expect(no.tpl.body).toMatch(/RUC wrong/);
    expect(no.tpl.body).toMatch(/siguen publicados/);
    expect(no.whatsapp).toBe(null);
  });
});
