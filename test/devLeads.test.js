// New development leads page (owner 2026-12-06) — lib/devLeadsCore.js
import { describe, it, expect } from 'vitest';
import { buildLeadsView, leadsCsv, placeOf, utmText, firstVisitText, projectUrl } from '../lib/devLeadsCore.js';

const P = { id: 'p1', name: 'Aether', city: 'Asunción', slug: 'aether', city_slug: 'asuncion', developer_id: 'd1' };
const base = {
  projects: [P, { id: 'p2', name: 'Torre Sur', city: 'Luque', slug: 'torre-sur', city_slug: 'luque', developer_id: 'd1' }],
  developers: [{ id: 'd1', brand: 'Civis' }],
  users: [{ id: 'u1', email: 'ana@example.com', full_name: 'Ana' }],
  units: [{ id: 'unit1', unit_label: '3B' }],
  origin: 'https://casa-libre.com.py/',
  now: Date.parse('2026-12-06T12:00:00Z'),
};

describe('buildLeadsView', () => {
  const leads = [
    { id: 'L1', project_id: 'p1', developer_id: 'd1', property_id: 'unit1', kind: 'whatsapp', name: 'Ana', phone: '+595981000001', user_id: 'u1',
      city: 'Asunción', country: 'PY', device: 'iPhone', browser: 'Safari', utm: { source: 'instagram', medium: 'social' }, first_touch: { source: 'google', medium: 'cpc', campaign: 'brand' },
      created_at: '2026-12-05T10:00:00Z', whatsapp_opened_at: null },
    { id: 'L2', project_id: 'p2', developer_id: 'd1', kind: 'callback', name: 'Luis', phone: '+595981000002', created_at: '2026-11-01T10:00:00Z' },
  ];
  const clicks = [
    { id: 'C1', project_id: 'p1', developer_id: 'd1', lead_id: 'L1', kind: 'whatsapp', created_at: '2026-12-05T10:00:05Z', country: 'PY' },
    { id: 'C2', project_id: 'p1', developer_id: 'd1', kind: 'website', target_url: 'https://civis.com.py/?utm_source=casa-libre', created_at: '2026-12-04T10:00:00Z' },
    { id: 'C3', project_id: 'p2', developer_id: 'd1', kind: 'instagram', created_at: '2026-12-03T10:00:00Z' },
  ];
  const v = buildLeadsView({ ...base, leads, clicks });

  it('leads newest first, with project, developer, unit, account, place and WhatsApp from the linked click', () => {
    expect(v.leads.map((l) => l.id)).toEqual(['L1', 'L2']);
    const a = v.leads[0];
    expect(a.project).toEqual({ id: 'p1', name: 'Aether', city: 'Asunción', url: 'https://casa-libre.com.py/proyecto/p1' });
    expect(a.developer).toBe('Civis');
    expect(a.unit).toBe('3B');
    expect(a.user.email).toBe('ana@example.com');
    expect(a.place).toBe('Asunción, Paraguay');
    expect(a.whatsappOpenedAt).toBe('2026-12-05T10:00:05Z');
    expect(a.utmText).toBe('instagram / social');
    expect(a.firstVisit).toBe('google / cpc (brand)');
    expect(v.leads[1].kindLabel).toBe('Asked to be called');
    expect(v.leads[1].user).toBe(null);
  });

  it('clicks point back to their lead; totals and per-project counts add up', () => {
    expect(v.clicks.find((c) => c.id === 'C1').lead).toEqual({ id: 'L1', name: 'Ana', phone: '+595981000001' });
    expect(v.clicks.find((c) => c.id === 'C2').lead).toBe(null);
    expect(v.totals).toMatchObject({ leads: 2, leads7: 1, waOpened: 1, callbacks: 1, whatsapp: 1, website: 1, social: 1 });
    const p1 = v.byProject.find((p) => p.id === 'p1');
    expect(p1).toMatchObject({ leads: 1, leadsWa: 1, waOpened: 1, whatsapp: 1, website: 1, developer: 'Civis' });
    expect(v.byProject.find((p) => p.id === 'p2')).toMatchObject({ leads: 1, leadsCallback: 1, instagram: 1 });
  });

  it('a removed project still shows', () => {
    const r = buildLeadsView({ ...base, leads: [{ id: 'X', project_id: 'gone', kind: 'whatsapp', name: 'A', phone: '1', created_at: '2026-12-01T00:00:00Z' }] });
    expect(r.leads[0].project.name).toBe('Removed project');
  });
});

describe('helpers', () => {
  it('place, UTM, first visit, project URL', () => {
    expect(placeOf({ country: 'SV' })).toBe('El Salvador');
    expect(placeOf({})).toBe(null);
    expect(utmText({ source: 'facebook', medium: 'cpc', campaign: 'launch', content: 'v2' })).toBe('facebook / cpc / launch · content: v2');
    expect(utmText(null)).toBe(null);
    expect(firstVisitText({ medium: 'x' })).toBe(null);
    expect(projectUrl('https://x.com', { id: 'a b', slug: 'x', city_slug: 'c' })).toBe('https://x.com/proyecto/a%20b');
  });
  it('CSV quotes commas and quotes', () => {
    const csv = leadsCsv([{ created_at: '2026-12-01', name: 'Ana, "A"', phone: '1', kindLabel: 'Before WhatsApp', project: { name: 'P' } }]);
    expect(csv.split('\n')[1]).toContain('"Ana, ""A"""');
  });
});

describe('WhatsApp funnel: tapped → filled the form → opened WhatsApp (Roland 2026-12-02)', () => {
  const leads = [
    { id: 'A', project_id: 'p1', kind: 'whatsapp', name: 'Ana', phone: '1', created_at: '2026-12-05T10:00:10Z', whatsapp_opened_at: '2026-12-05T10:00:12Z' },
    { id: 'B', project_id: 'p1', kind: 'whatsapp', name: 'Bea', phone: '2', created_at: '2026-12-05T11:00:10Z', whatsapp_opened_at: null },
    { id: 'OLD', project_id: 'p1', kind: 'whatsapp', name: 'Old', phone: '3', created_at: '2026-11-01T10:00:00Z' },
  ];
  const clicks = [
    { id: 't1', project_id: 'p1', kind: 'whatsapp_tap', lead_id: 'A', created_at: '2026-12-05T10:00:00Z' },
    { id: 't2', project_id: 'p1', kind: 'whatsapp_tap', lead_id: 'B', created_at: '2026-12-05T11:00:00Z' },
    { id: 't3', project_id: 'p1', kind: 'whatsapp_tap', lead_id: 'NEVER-SENT', created_at: '2026-12-05T12:00:00Z' },
    { id: 't4', project_id: 'p2', kind: 'whatsapp_tap', lead_id: null, created_at: '2026-12-05T13:00:00Z' },
    { id: 'w1', project_id: 'p1', kind: 'whatsapp', lead_id: 'A', created_at: '2026-12-05T10:00:12Z' },
    { id: 'c1', project_id: 'p2', kind: 'callback_tap', lead_id: null, created_at: '2026-12-05T14:00:00Z' },
  ];
  const v = buildLeadsView({ ...base, leads, clicks });

  it('counts from the taps, so older leads without a tap do not skew it', () => {
    expect(v.funnel).toMatchObject({ tapped: 4, filled: 2, opened: 1, left: 2, filledPct: 50, openedPct: 25, callbackTapped: 1, callbackFilled: 0 });
  });
  it('a tap whose form was never sent shows as left; the lead knows when its tap happened', () => {
    expect(v.clicks.find((c) => c.id === 't3')).toMatchObject({ isTap: true, leftForm: true, kindLabel: 'Tapped WhatsApp' });
    expect(v.clicks.find((c) => c.id === 't1').leftForm).toBe(false);
    expect(v.leads.find((l) => l.id === 'A').tappedAt).toBe('2026-12-05T10:00:00Z');
    expect(v.leads.find((l) => l.id === 'OLD').tappedAt).toBe(null);
  });
  it('per project: taps, forms filled from taps, conversion', () => {
    expect(v.byProject.find((p) => p.id === 'p1')).toMatchObject({ whatsapp_tap: 3, tapsFilled: 2, tapToForm: 67 });
    expect(v.byProject.find((p) => p.id === 'p2')).toMatchObject({ whatsapp_tap: 1, tapsFilled: 0, tapToForm: 0, callback_tap: 1 });
  });
});

describe('team traffic (owner 2026-12-08: never show Pakistan)', () => {
  it('leaves Pakistan leads and clicks out of every count and table', async () => {
    const { buildLeadsView, notTeam } = await import('../lib/devLeadsCore.js');
    expect(notTeam({ country: 'PK' })).toBe(false);
    expect(notTeam({ country: 'pk' })).toBe(false);
    expect(notTeam({ country: 'PY' })).toBe(true);
    expect(notTeam({})).toBe(true);
    const v = buildLeadsView({
      leads: [{ id: 'L1', project_id: 'p1', created_at: '2026-12-08T10:00:00Z', country: 'PK' }],
      clicks: [{ id: 'C1', project_id: 'p1', kind: 'whatsapp', created_at: '2026-12-08T10:00:00Z', country: 'PK' },
               { id: 'C2', project_id: 'p1', kind: 'website', created_at: '2026-12-08T10:01:00Z', country: 'PY' }],
      projects: [{ id: 'p1', name: 'A', city: 'Asunción' }], now: Date.parse('2026-12-08T12:00:00Z'),
    });
    const { teamLeads, ...shown } = v;
    expect(JSON.stringify(shown)).not.toContain('C1');
    expect(JSON.stringify(shown)).not.toContain('L1');
    expect(JSON.stringify(shown)).toContain('C2');
    expect(v.totals.leads).toBe(0);
    expect(v.totals.teamTests).toBe(1);
    // listed only behind "Show team tests", marked as a team test (owner 2026-12-08)
    expect(teamLeads.map((l) => [l.id, l.team])).toEqual([['L1', true]]);
  });
  it('carries the optional email of a lead', async () => {
    const { buildLeadsView, leadsCsv } = await import('../lib/devLeadsCore.js');
    const v = buildLeadsView({ leads: [{ id: 'L2', project_id: 'p1', created_at: '2026-12-08T10:00:00Z', country: 'PY', name: 'Ana', phone: '+595981', email: 'ana@example.com' }], projects: [{ id: 'p1', name: 'A' }] });
    expect(v.leads[0].email).toBe('ana@example.com');
    expect(leadsCsv(v.leads)).toContain('ana@example.com');
  });
});
