import { describe, it, expect } from 'vitest';
import { statusMap, withStatus, attachStatus, isResolved, normalizeStatus, FEEDBACK_STATUS_ROW } from '../lib/feedbackStatusCore.js';
import { isStorageRow } from '../lib/openIssuesDays.js';

describe('feedback status (Resolved / Not resolved)', () => {
  it('marks an item resolved with what was done, by whom and when', () => {
    const items = withStatus(new Map(), 'fb1', { resolved: true, note: 'Called her, listing restored' }, { by: 'omar@x.com', at: '2026-12-01T10:00:00Z' });
    const m = statusMap({ free_tiers: [{ items }] });
    expect(m.get('fb1')).toEqual({ resolved: true, note: 'Called her, listing restored', by: 'omar@x.com', at: '2026-12-01T10:00:00Z' });
    expect(isResolved({ id: 'fb1' }, m)).toBe(true);
    expect(isResolved({ id: 'other' }, m)).toBe(false);
  });
  it('un-resolving keeps the note (still open); clearing both removes the entry', () => {
    let m = statusMap({ free_tiers: [{ items: withStatus(new Map(), 'fb1', { resolved: true, note: 'x' }, { by: 'a' }) }] });
    m = statusMap({ free_tiers: [{ items: withStatus(m, 'fb1', { resolved: false, note: 'waiting for her reply' }, { by: 'a' }) }] });
    expect(m.get('fb1').resolved).toBe(false);
    expect(m.get('fb1').note).toBe('waiting for her reply');
    m = statusMap({ free_tiers: [{ items: withStatus(m, 'fb1', { resolved: false, note: '' }, { by: 'a' }) }] });
    expect(m.has('fb1')).toBe(false);
  });
  it('attaches the status to the feedback rows; unknown rows are not resolved', () => {
    const m = statusMap({ free_tiers: [{ items: { a: { resolved: true, note: 'done' } } }] });
    const rows = attachStatus([{ id: 'a' }, { id: 'b' }], m);
    expect(rows[0].status.resolved).toBe(true);
    expect(rows[1].status).toBe(null);
  });
  it('ignores junk and caps long notes', () => {
    expect(statusMap(null).size).toBe(0);
    expect(statusMap({ free_tiers: [{ items: { a: 'x', b: null } }] }).size).toBe(0);
    expect(normalizeStatus({ resolved: true, note: 'y'.repeat(2000) }).note.length).toBe(1000);
  });
  it('the storage row is not shown as an automation in the reports', () => {
    expect(isStorageRow(FEEDBACK_STATUS_ROW)).toBe(true);
  });
});
