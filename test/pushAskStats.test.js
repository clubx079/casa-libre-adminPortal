import { describe, it, expect } from 'vitest';
import { summarizeAsks, afterText } from '../lib/pushAskStats.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ev = (id, outcome, moment, at, extra = {}) => ({ id, outcome, moment, created_at: at, platform: 'ios', install_id: 'i1', ...extra });
const EVENTS = [
  ev('1', 'shown', 'login', '2026-12-06T10:00:00Z'),
  ev('2', 'later', 'login', '2026-12-06T10:00:05Z'),
  ev('3', 'shown', 'zoom', '2026-12-09T10:00:00Z'),
  ev('4', 'allowed', 'zoom', '2026-12-09T10:00:10Z', { times: 2 }),
  ev('5', 'shown', 'search', '2026-12-09T11:00:00Z', { install_id: 'i2', platform: 'android' }),
  ev('6', 'allowed', 'search', '2026-12-09T11:00:03Z', { install_id: 'i2', platform: 'android', user_id: 'u1' }),
  ev('7', 'shown', 'pan', '2026-12-09T12:00:00Z', { install_id: 'i3' }),
  ev('8', 'denied', 'pan', '2026-12-09T12:00:04Z', { install_id: 'i3' }),
  ev('9', 'shown', 'save', '2026-12-09T13:00:00Z', { install_id: 'team', user_id: 'tm' }),
  ev('10', 'allowed', 'save', '2026-12-09T13:00:02Z', { install_id: 'team', user_id: 'tm' }),
  ev('11', 'allowed', 'zoom', '2026-12-09T14:00:00Z'),   // same phone again → counted once
  ev('12', 'allowed', 'login', '2026-10-01T10:00:00Z', { install_id: 'old' }),   // out of range
];

describe('Allow notifications stats', () => {
  const d = summarizeAsks(EVENTS, { days: 30, now: NOW, isTeamUser: (id) => id === 'tm' });
  it('counts phones that allowed (once each), without the team', () => {
    expect(d.totals.allowedPhones).toBe(2);
    expect(d.totals.ios).toBe(1);
    expect(d.totals.android).toBe(1);
    expect(d.totals.signedIn).toBe(1);
    expect(d.totals.shownPhones).toBe(3);
    expect(d.totals.later).toBe(1);
    expect(d.totals.denied).toBe(1);
    expect(d.totals.rate).toBeCloseTo(2 / 3);
  });
  it('by moment', () => {
    const m = Object.fromEntries(d.byMoment.map((r) => [r.moment, r]));
    expect(m.zoom).toMatchObject({ shown: 1, allowed: 1, rate: 1, label: 'After zooming the map 3 times' });
    expect(m.search.allowed).toBe(1);
    expect(m.pan).toMatchObject({ shown: 1, allowed: 0, denied: 1 });
    expect(m.login).toMatchObject({ shown: 1, allowed: 0, later: 1 });
    expect(m.save).toBeUndefined();   // team only
  });
  it('the list: newest first, team marked, after when', () => {
    expect(d.recent.map((r) => r.moment)).toEqual(['save', 'search', 'zoom']);
    expect(d.recent[0].team).toBe(true);
    expect(d.recent[2].afterMs).toBe(Date.parse('2026-12-09T10:00:10Z') - Date.parse('2026-12-06T10:00:00Z'));
    expect(afterText(d.recent[2].afterMs)).toBe('after 3 days');
    expect(afterText(3000)).toBe('right away');
    expect(d.byDay).toEqual([{ day: '2026-12-09', allowed: 2 }]);
  });
});

describe('turned off / on in the phone settings', () => {
  it('counts phones', () => {
    const d = summarizeAsks([
      { id: 'a', outcome: 'os_off', moment: 'settings', created_at: '2026-12-09T10:00:00Z', install_id: 'p1' },
      { id: 'b', outcome: 'os_off', moment: 'settings', created_at: '2026-12-09T11:00:00Z', install_id: 'p1' },
      { id: 'c', outcome: 'os_on', moment: 'settings', created_at: '2026-12-09T12:00:00Z', install_id: 'p1' },
      { id: 'd', outcome: 'os_off', moment: 'settings', created_at: '2026-12-09T12:00:00Z', install_id: 'p2' },
    ], { days: 30, now: Date.parse('2026-12-10T12:00:00Z') });
    expect(d.totals.osOff).toBe(2);
    expect(d.totals.osOn).toBe(1);
    expect(d.byMoment.find((r) => r.moment === 'settings')).toBeUndefined();   // not a card moment row (no shown/allowed)
  });
});
