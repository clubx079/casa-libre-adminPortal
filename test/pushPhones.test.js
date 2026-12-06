import { describe, it, expect } from 'vitest';
import { buildPhones, nextCard } from '../lib/pushPhones.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const at = (d) => `2026-12-${String(d).padStart(2, '0')}T10:00:00Z`;
const ev = (id, install, outcome, d, extra = {}) => ({ id, install_id: install, outcome, created_at: at(d), platform: 'ios', ...extra });

describe('every phone and its notification status now (owner 2026-12-06)', () => {
  const pings = [
    { install_id: 'a', platform: 'ios', app_version: '1.4.0', user_id: 'u1', first_at: at(1), last_at: at(9) },
    { install_id: 'b', platform: 'android', app_version: '1.4.0', first_at: at(2), last_at: at(8) },
    { install_id: 'c', platform: 'ios', first_at: at(3), last_at: at(7) },
    { install_id: 'd', platform: 'android', first_at: at(3), last_at: at(7) },
    { install_id: 'pk', platform: 'android', first_at: at(3), last_at: at(9), team: true },
  ];
  const tokens = [
    { id: 't1', install_id: 'a', user_id: 'u1', platform: 'ios', enabled: true, created_at: at(1), last_seen_at: at(9) },
    { id: 't2', install_id: 'b', platform: 'android', enabled: false, created_at: at(2), last_seen_at: at(6) },
    { id: 't3', install_id: null, user_id: 'u9', platform: 'android', enabled: false, last_error: 'DeviceNotRegistered', created_at: at(1), last_seen_at: at(2) },
    // one old phone that re-registered 3 times (no install id) → ONE phone, ON
    { id: 'o1', install_id: null, user_id: 'u5', platform: 'android', device_name: 'OnePlus8Pro', enabled: false, last_error: 'DeviceNotRegistered', created_at: at(1), last_seen_at: at(1) },
    { id: 'o2', install_id: null, user_id: 'u5', platform: 'android', device_name: 'OnePlus8Pro', enabled: true, created_at: at(2), last_seen_at: at(2) },
    { id: 'o3', install_id: null, user_id: 'u5', platform: 'android', device_name: 'OnePlus8Pro', enabled: true, created_at: at(3), last_seen_at: at(3) },
    // an old token of Ana's iPhone (before install ids) → joins her install 'a'
    { id: 'old-a', install_id: null, user_id: 'u1', platform: 'ios', enabled: true, created_at: at(1), last_seen_at: at(1) },
  ];
  const events = [
    // a: tried to turn off, kept them on
    ev(1, 'a', 'off_asked', 5, { moment: 'switch' }), ev(2, 'a', 'kept_on', 5, { moment: 'switch' }),
    // b: turned off in the app
    ev(3, 'b', 'off_asked', 6, { moment: 'switch', platform: 'android' }), ev(4, 'b', 'app_off', 6, { moment: 'switch', platform: 'android' }),
    // c: saw the card after a search, Not now on the 9th
    ev(5, 'c', 'shown', 9, { moment: 'search' }), ev(6, 'c', 'later', 9, { moment: 'search' }),
    // d: turned off in phone settings
    ev(7, 'd', 'os_off', 7, { moment: 'settings', platform: 'android' }),
  ];
  const d = buildPhones({ pings, tokens, events, now: NOW, nameOf: (id) => (id === 'u1' ? { name: 'Ana' } : null) });
  const p = (k) => d.phones.find((x) => x.key === k);

  it('status per phone', () => {
    expect(p('a').status).toBe('on');
    expect(p('a').name).toBe('Ana');
    expect(p('b').status).toBe('off_app');
    expect(p('c').status).toBe('not_yet');
    expect(p('d').status).toBe('off_settings');
    expect(p('dev:u9|android|').status).toBe('gone');
    expect(d.phones.filter((x) => x.key.startsWith('dev:u5')).length).toBe(1);
    expect(p('dev:u5|android|OnePlus8Pro').status).toBe('on');
    expect(d.phones.some((x) => x.key.startsWith('dev:u1'))).toBe(false);
  });
  it('live totals leave out team phones and deleted apps', () => {
    expect(d.totals.phones).toBe(5);
    expect(d.totals.ios).toBe(2);
    expect(d.totals.android).toBe(3);
    expect(d.totals.on).toBe(2);
    // every phone in exactly one state now
    expect(d.totals.on + d.totals.notYet + d.totals.turnedOff).toBe(d.totals.phones);
    expect(d.totals.notYet).toBe(1);
    expect(d.totals.turnedOff).toBe(2);
    expect(d.totals.offApp).toBe(1);
    expect(d.totals.offSettings).toBe(1);
    expect(d.totals.keptOn).toBe(1);
    expect(d.totals.gone).toBe(1);
    expect(d.totals.team).toBe(1);
  });
  it('the story: tried to turn off and kept them on', () => {
    expect(p('a').summary.some((l) => /Tried to turn them off 1× — chose “Keep them on” 1×, “Turn off” 0× \(last: kept them on\)/.test(l.text))).toBe(true);
    expect(p('b').summary.some((l) => /Last turned OFF: in the app/.test(l.text))).toBe(true);
    expect(p('b').steps[0].title).toBe('Turned notifications OFF in the app');
  });
  it('next card', () => {
    expect(p('a').next.text).toBe('Not shown — notifications are on');
    expect(p('c').next.when).toBe('2026-12-12T10:00:00.000Z');   // Not now → 3 days
    expect(p('d').next.kind).toMatch(/blocked/);
    expect(p('b').next.kind).toMatch(/back on at once/);
  });
  it('card seen without Not now → once a day', () => {
    const n = nextCard('not_yet', [ev(1, 'x', 'shown', 10)], Date.parse('2026-12-10T12:00:00Z'));
    expect(n.when).toBe('2026-12-11T10:00:00.000Z');
  });
});

describe('iPhone quiet notifications (owner 2026-12-06)', () => {
  const NOW2 = Date.parse('2026-12-10T12:00:00Z');
  const tok = { id: 'q1', install_id: 'q', platform: 'ios', enabled: true, created_at: '2026-12-09T10:00:00Z', last_seen_at: '2026-12-09T10:00:00Z' };
  it('quiet_on → Quiet only, counted in NOT allowed yet (owner: actually off), card asks for full alerts', () => {
    const d = buildPhones({ tokens: [tok], events: [{ id: 1, install_id: 'q', outcome: 'quiet_on', plan: 'quiet', created_at: '2026-12-09T10:00:00Z', platform: 'ios' }], now: NOW2 });
    expect(d.phones[0].status).toBe('on_quiet');
    expect(d.totals.on).toBe(0);
    expect(d.totals.notYet).toBe(1);
    expect(d.totals.onQuiet).toBe(1);
    expect(d.phones[0].next.kind).toMatch(/full alerts/);
  });
  it('then full alerts → plain ON', () => {
    const d = buildPhones({ tokens: [tok], events: [
      { id: 1, install_id: 'q', outcome: 'quiet_on', plan: 'quiet', created_at: '2026-12-09T10:00:00Z', platform: 'ios' },
      { id: 2, install_id: 'q', outcome: 'allowed', moment: 'save', plan: 'quiet', created_at: '2026-12-09T11:00:00Z', platform: 'ios' },
    ], now: NOW2 });
    expect(d.phones[0].status).toBe('on');
    expect(d.totals.onQuiet).toBe(0);
    expect(d.phones[0].steps[0].detail).toBe('Card → full alerts (were quiet) · After saving a listing');
  });
});

describe('one phone recorded as two installs at the first launch (owner 2026-12-06: Mónica twice)', () => {
  const T = (m) => new Date(Date.parse('2026-12-05T23:00:00Z') + m * 60e3).toISOString();
  const tok = (id, install, m, extra = {}) => ({ id, install_id: install, user_id: 'u1', platform: 'android', app_version: '1.4.0', enabled: true, created_at: T(m), last_seen_at: T(m), ...extra });
  const nameOf = () => ({ name: 'Mónica García' });

  it('the ping-only install and the linked install become one phone (ON)', () => {
    const d = buildPhones({
      pings: [{ install_id: 'A', platform: 'android', app_version: '1.4.0', user_id: 'u1', first_at: T(0), last_at: T(14) }],
      tokens: [tok(1, 'B', 1, { last_seen_at: T(14) })], nameOf, now: NOW,
    });
    expect(d.phones).toHaveLength(1);
    expect(d.phones[0].status).toBe('on');
    expect(d.phones[0].installs).toEqual(['A', 'B']);
    expect(d.totals.on).toBe(1);
    expect(d.totals.notYet).toBe(0);
  });

  it('the split id kept on later launches (its pings start after the other stopped) still joins', () => {
    const d = buildPhones({
      pings: [
        { install_id: 'A', platform: 'android', app_version: '1.4.0', first_at: T(0), last_at: T(5) },
        { install_id: 'B', platform: 'android', app_version: '1.4.0', first_at: T(600), last_at: T(900) },
      ],
      tokens: [tok(1, 'B', 2, { user_id: null })], now: NOW,
    });
    expect(d.phones).toHaveLength(1);
  });

  it('two real phones stay two: each pinged before doing anything', () => {
    const d = buildPhones({
      pings: [
        { install_id: 'A', platform: 'android', app_version: '1.4.0', first_at: T(0), last_at: T(14) },
        { install_id: 'B', platform: 'android', app_version: '1.4.0', first_at: T(1), last_at: T(14) },
      ],
      tokens: [tok(1, 'B', 2, { user_id: null })], now: NOW,
    });
    expect(d.phones).toHaveLength(2);
  });

  it('never joins when two installs could fit, or a different account / phone system', () => {
    const two = buildPhones({
      pings: [
        { install_id: 'A', platform: 'android', app_version: '1.4.0', first_at: T(0), last_at: T(3) },
        { install_id: 'C', platform: 'android', app_version: '1.4.0', first_at: T(1), last_at: T(3) },
      ],
      tokens: [tok(1, 'B', 2, { user_id: null })], now: NOW,
    });
    expect(two.phones).toHaveLength(3);
    const other = buildPhones({
      pings: [{ install_id: 'A', platform: 'ios', app_version: '1.4.0', user_id: 'u2', first_at: T(0), last_at: T(3) }],
      tokens: [tok(1, 'B', 2)], now: NOW,
    });
    expect(other.phones).toHaveLength(2);
  });
});
