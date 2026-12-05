import { describe, it, expect } from 'vitest';
import { summarizePush, kindLabel, PUSH_RANGES, tokenHash, matchOpens } from '../lib/pushStats.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const ago = (d) => new Date(NOW - d * 86400000).toISOString();

const rows = {
  tokens: [
    { token: 'A1', user_id: 'u1', platform: 'android', enabled: true, last_seen_at: ago(1) },
    { token: 'I1', user_id: 'u2', platform: 'ios', enabled: true, last_seen_at: ago(3) },
    { token: 'I2', user_id: 'u3', platform: 'ios', enabled: true, last_seen_at: ago(40) },   // never notified
    { token: 'X1', user_id: 'u4', platform: 'android', enabled: false, last_seen_at: ago(60) }, // removed
  ],
  users: [
    { id: 'u1', full_name: 'Daniel', email: 'd@gmail.com' },
    { id: 'u2', full_name: ' ', email: 'e@gmail.com' },
    { id: 'u3', full_name: 'Roland', email: 'roland@ableman.co' },
  ],
  prefs: [{ user_id: 'u1', listings: true, saved: false, news: true }],
  logs: [
    { user_id: 'u1', token: 'A1', kind: 'contact', status: 'ok', title: 'T', body: 'B', created_at: ago(1) },
    { user_id: 'u1', token: 'A1', kind: 'contact', status: 'ok', title: 'T', body: 'B', created_at: ago(5) },
    { user_id: 'u1', token: 'A1', kind: 'share_feature', status: 'ok', title: 'S', body: 'B', created_at: ago(7.5) },
    { user_id: 'u2', token: 'I1', kind: 'promo', status: 'ok', title: 'P', body: 'B', created_at: ago(2) },
    { user_id: 'u2', token: 'I1', kind: 'views', status: 'error', error: 'DeviceNotRegistered', created_at: ago(2) },
    { user_id: 'u1', token: 'A1', kind: 'drafts', status: 'ok', title: 'D', body: 'B', created_at: ago(45) },
  ],
};

describe('summarizePush', () => {
  it('counts sends, people and phones inside the period', () => {
    const s = summarizePush(rows, { days: 7, now: NOW });
    expect(s.totals).toEqual({ sent: 3, failed: 1, people: 2, ios: 1, android: 2, opened: 0, trackedSent: 0 });
    expect(s.tracking).toEqual({ since: null, opens: 0 });
  });

  it('all time (days 0) includes every row', () => {
    const s = summarizePush(rows, { days: 0, now: NOW });
    expect(s.totals.sent).toBe(5);
    expect(PUSH_RANGES).toContain(0);
  });

  it('phones: registered now, never notified, removed, switched off', () => {
    const { phones } = summarizePush(rows, { days: 30, now: NOW });
    expect(phones).toMatchObject({ registered: 3, ios: 2, android: 1, people: 3, neverNotified: 1, removed: 1 });
    expect(phones.off).toEqual({ listings: 0, saved: 1, news: 0 });
  });

  it('lists every known kind (not test) with its counts', () => {
    const { kinds } = summarizePush(rows, { days: 30, now: NOW });
    const by = Object.fromEntries(kinds.map((k) => [k.kind, k]));
    expect(Object.keys(by).sort()).toEqual(['buyer_comeback', 'buyer_home_of_day', 'buyer_market_fact', 'buyer_new_in_area', 'buyer_price_drop', 'buyer_saved_gone', 'buyer_similar', 'campaign', 'contact', 'drafts', 'promo', 'share_feature', 'views', 'welcome']);
    expect(by.contact).toMatchObject({ sent: 2, people: 1, android: 2, ios: 0, last: ago(1) });
    expect(by.views).toMatchObject({ sent: 0, failed: 1 });
    expect(by.drafts.sent).toBe(0);   // 45 days ago, outside 30
  });

  it('people: per-person counts, kinds, platform, team flag, name fallback', () => {
    const { people } = summarizePush(rows, { days: 30, now: NOW, isTeam: (e) => e === 'e@gmail.com' });
    expect(people[0]).toMatchObject({ id: 'u1', name: 'Daniel', sent: 3, platforms: ['android'], team: false, last: ago(1) });
    expect(people[0].kinds).toEqual([{ kind: 'contact', label: 'Someone is interested', n: 2 }, { kind: 'share_feature', label: 'New: Share button', n: 1 }]);
    expect(people[1]).toMatchObject({ id: 'u2', name: 'e@gmail.com', sent: 1, failed: 1, team: true, platforms: ['ios'] });
  });

  it('recent: newest first with platform and result', () => {
    const { recent } = summarizePush(rows, { days: 30, now: NOW });
    expect(recent.map((r) => r.kind)).toEqual(['contact', 'promo', 'views', 'contact', 'share_feature']);
    expect(recent[2]).toMatchObject({ status: 'error', error: 'DeviceNotRegistered', platform: 'ios' });
  });

  it('unknown kinds keep their raw name', () => {
    expect(kindLabel('price_drop')).toBe('price_drop');
    const s = summarizePush({ ...rows, logs: [{ user_id: 'u1', token: 'A1', kind: 'price_drop', status: 'ok', created_at: ago(1) }] }, { days: 7, now: NOW });
    expect(s.kinds.find((k) => k.kind === 'price_drop')).toMatchObject({ sent: 1, label: 'price_drop' });
  });

  it('clicks: matched to the same phone + kind sent before the tap, once each', () => {
    const A1 = tokenHash('A1');
    const opens = [
      { token_hash: A1, kind: 'contact', at: ago(0.9), received_at: ago(1) },   // → contact of 1 day ago
      { token_hash: A1, kind: 'contact', at: ago(0.8), received_at: ago(1) },   // same one again → next best (5 days ago)
      { token_hash: A1, kind: 'promo', at: ago(0.5) },                          // no promo on that phone → ignored
      { token_hash: tokenHash('I1'), kind: 'promo', at: ago(3) },               // before the promo was sent → ignored
    ];
    const s = summarizePush({ ...rows, opens }, { days: 30, now: NOW });
    expect(s.totals.opened).toBe(2);
    expect(s.tracking).toEqual({ since: ago(3), opens: 4 });
    expect(s.totals.trackedSent).toBe(2);   // sent from 1 day before the first tap: the 2 days-ago promo + 1 day-ago contact
    expect(s.kinds.find((k) => k.kind === 'contact')).toMatchObject({ opened: 2 });
    expect(s.people[0].opened).toBe(2);
    expect(s.recent[0]).toMatchObject({ kind: 'contact', openedAt: ago(0.9), tracked: true });
  });

  it('tokenHash matches the app (FNV-1a 32)', () => {
    expect(tokenHash('a')).toBe('e40c292c');
    expect(tokenHash('')).toBe(null);
    expect(matchOpens([], [{ token_hash: 'x', kind: 'contact', at: ago(1) }]).size).toBe(0);
  });
});

describe('summarizePush — guest phones (no account)', () => {
  it('counts guest phones apart and each guest phone as one person reached', () => {
    const now = new Date('2026-12-07T15:00:00Z');
    const at = new Date(now.getTime() - 3600e3).toISOString();
    const d = summarizePush({
      tokens: [{ user_id: null, token: 'g1', platform: 'ios', enabled: true }, { user_id: null, token: 'g2', platform: 'android', enabled: true }, { user_id: 'u1', token: 'a1', platform: 'android', enabled: true }],
      logs: [{ user_id: null, token: 'g1', kind: 'buyer_home_of_day', status: 'ok', created_at: at }, { user_id: null, token: 'g2', kind: 'buyer_home_of_day', status: 'ok', created_at: at }],
      prefs: [],
    }, { days: 7, now: now.getTime() });
    expect(d.phones.guests).toBe(2);
    expect(d.phones.people).toBe(1);
    expect(d.totals.people).toBe(2);
  });
});

describe('summarizePush — guest phone that later got an account', () => {
  it('counts guest → account, and how many of those created a NEW account', () => {
    const now = Date.parse('2026-12-07T15:00:00Z');
    const d = summarizePush({
      tokens: [
        { user_id: 'u1', token: 'a', platform: 'ios', enabled: true, guest_at: '2026-12-01T10:00:00Z', linked_at: '2026-12-03T10:00:00Z' },
        { user_id: 'u2', token: 'b', platform: 'android', enabled: true, guest_at: '2026-12-01T10:00:00Z', linked_at: '2026-12-02T10:00:00Z' },
        { user_id: 'u3', token: 'c', platform: 'android', enabled: true },
        { user_id: null, token: 'd', platform: 'android', enabled: true, guest_at: '2026-12-05T10:00:00Z' },
      ],
      users: [{ id: 'u1', created_at: '2026-12-03T09:59:00Z' }, { id: 'u2', created_at: '2025-05-01T00:00:00Z' }, { id: 'u3', created_at: '2025-01-01T00:00:00Z' }],
      logs: [], prefs: [],
    }, { days: 7, now });
    expect(d.phones.fromGuest).toBe(2);
    expect(d.phones.fromGuestNewAccounts).toBe(1);
    expect(d.phones.guests).toBe(1);
  });
});
