import { describe, it, expect } from 'vitest';
import { summarizeAsks, afterText, askStep } from '../lib/pushAskStats.js';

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
  it('the list: newest first, team left out (owner 2026-12-06), after when', () => {
    expect(d.recent.map((r) => r.moment)).toEqual(['search', 'zoom']);
    expect(d.recent.some((r) => r.team)).toBe(false);
    expect(d.recent[1].afterMs).toBe(Date.parse('2026-12-09T10:00:10Z') - Date.parse('2026-12-06T10:00:00Z'));
    expect(afterText(d.recent[1].afterMs)).toBe('after 3 days');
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

it('every step in plain English — app OFF, Keep them on, phone settings (owner 2026-12-06)', () => {
  const s = (o, extra = {}) => askStep({ outcome: o, ...extra });
  expect(s('app_off').title).toBe('Turned notifications OFF in the app');
  expect(s('app_off').tone).toBe('bad');
  expect(s('kept_on').title).toBe('Chose "Keep them on"');
  expect(s('off_asked').title).toBe('Tapped the switch OFF — saw "Turn off notifications?"');
  expect(s('os_off').title).toBe('Turned notifications OFF in the phone settings');
  expect(s('os_on').tone).toBe('good');
  expect(s('shown', { plan: 'settings', moment: 'save' }).title).toBe('Saw the card "Your notifications are blocked"');
  expect(s('shown', { moment: 'save' }).detail).toBe('After saving a listing');
  expect(s('allowed', { moment: 'search', plan: 'first' }).detail).toBe('Card → said yes to the phone · After a search');
  expect(s('allowed', { moment: 'switch', plan: 'settings' }).detail).toBe('Account tab switch → phone settings');
  expect(s('denied', { moment: 'save', plan: 'settings' }).title).toBe('Went to phone settings but left them off');
  expect(s('later', { moment: 'zoom' }).detail).toBe('Card comes back in 3 days · After zooming the map 3 times');
});

it('totals: off in the app + the full step log', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const at = (h) => new Date(now - h * 3600e3).toISOString();
  const ev = [
    { id: 1, created_at: at(5), outcome: 'off_asked', moment: 'switch', install_id: 'a', platform: 'ios' },
    { id: 2, created_at: at(5), outcome: 'kept_on', moment: 'switch', install_id: 'a', platform: 'ios' },
    { id: 3, created_at: at(4), outcome: 'off_asked', moment: 'switch', install_id: 'b', platform: 'android' },
    { id: 4, created_at: at(3.9), outcome: 'app_off', moment: 'switch', install_id: 'b', platform: 'android', user_id: 'u1' },
  ];
  const d = summarizeAsks(ev, { now });
  expect(d.totals.offAsked).toBe(2);
  expect(d.totals.keptOn).toBe(1);
  expect(d.totals.appOff).toBe(1);
  expect(d.log.length).toBe(4);
  expect(d.log[0].title).toBe('Turned notifications OFF in the app');
  expect(d.log[0].user_id).toBe('u1');
  expect(d.log[0].phone).toBe('b');
});

describe('why they turned notifications off (owner 2026-12-06)', () => {
  it('reason label + their words from the Feedback row of the same moment', async () => {
    const { askStep, withOffWords, offWords } = await import('../lib/pushAskStats.js');
    const at = '2026-12-06T12:00:00.123Z';
    const ev = [{ id: 1, outcome: 'off_reason', plan: 'too_many', created_at: '2026-12-06T12:00:00.123+00:00' }, { id: 2, outcome: 'app_off', created_at: at }];
    const fb = [{ source: 'notifications_off', created_at: at, message: 'Turned off notifications — Too many notifications. una por día' }];
    const out = withOffWords(ev, fb);
    expect(out[0].text).toBe('una por día');
    expect(out[1].text).toBeUndefined();
    expect(askStep(out[0])).toMatchObject({ title: 'Said why they turned off: Too many notifications', detail: 'They typed “una por día”' });
    expect(askStep({ outcome: 'off_reason', plan: null, text: '' }).detail).toBe('Nothing typed');
    expect(offWords('Turned off notifications. muchas')).toBe('muchas');
  });
});

describe('team phones (owner 2026-12-06)', () => {
  it('a team phone used as a guest is not counted or listed', () => {
    const ev = [
      { id: 1, install_id: 'team1', outcome: 'allowed', moment: 'save', platform: 'ios', created_at: '2026-12-06T10:00:00Z' },
      { id: 2, install_id: 'p1', outcome: 'allowed', moment: 'search', platform: 'ios', created_at: '2026-12-06T11:00:00Z' },
    ];
    const d = summarizeAsks(ev, { days: 0, now: Date.parse('2026-12-07T00:00:00Z'), isTeamInstall: (i) => i === 'team1' });
    expect(d.totals.allowedPhones).toBe(1);
    expect(d.recent.map((r) => r.moment)).toEqual(['search']);
    expect(d.log.map((r) => r.outcome)).toEqual(['allowed']);
  });
});
