import { describe, it, expect } from 'vitest';
import { filterLeads, sortLeads, leadKpis, leadsToCsv, validStatus, statusInfo } from '../lib/leadFinder/view';
import { pageKeyForPath, canOpenPath, ROLE_PRESETS, API_PAGES } from '../lib/adminPages';

const L = (o) => ({ id: o.company.toLowerCase().replace(/\W+/g, ''), lends_in: [], ...o });
const rows = [
  L({ company: 'Tusker Capital', grade: 'A', points: 83, owner_name: 'Alan Lane', owner_confirmed: true, phone: '(512) 813-9944', state: 'TX', google_ads: 'no', loans: 15, last_loan: '2026-11-04' }),
  L({ company: 'Westport Capital', grade: 'A', points: 67, owner_name: 'Jon West', owner_confirmed: false, phone: '(214) 833-0285', state: 'TX', google_ads: 'no', loans: 95 }),
  L({ company: 'Crosby Capital', grade: 'B', points: 72, owner_name: 'Yonel Devico', phone: '1', state: 'FL', google_ads: 'no', sales_status: 'called' }),
  L({ company: 'Jet Lending', grade: 'C', points: -22, state: 'TX', google_ads: 'yes' }),
  L({ company: 'Catalyst Funding', grade: 'C', points: 10, blocked: 'not_lender', state: 'FL', lends_in: ['FL'] }),
];

describe('filterLeads', () => {
  it('A+B by default, blocked hidden', () => expect(filterLeads(rows).map((l) => l.company)).toEqual(['Tusker Capital', 'Westport Capital', 'Crosby Capital']));
  it('blocked filter shows only blocked', () => expect(filterLeads(rows, { grade: 'blocked' }).map((l) => l.company)).toEqual(['Catalyst Funding']));
  it('owner confirmed, ads, status, state, search', () => {
    expect(filterLeads(rows, { owner: 'confirmed' }).map((l) => l.company)).toEqual(['Tusker Capital']);
    expect(filterLeads(rows, { grade: 'ALL', ads: 'yes' }).map((l) => l.company)).toEqual(['Jet Lending']);
    expect(filterLeads(rows, { status: 'called' }).map((l) => l.company)).toEqual(['Crosby Capital']);
    expect(filterLeads(rows, { status: 'new' }).length).toBe(2);
    expect(filterLeads(rows, { state: 'FL' }).map((l) => l.company)).toEqual(['Crosby Capital']);
    expect(filterLeads(rows, { q: 'alan' }).map((l) => l.company)).toEqual(['Tusker Capital']);
  });
});

describe('sortLeads + kpis', () => {
  it('default order: grade then points', () => expect(sortLeads(rows.filter((l) => !l.blocked)).map((l) => l.company)).toEqual(['Tusker Capital', 'Westport Capital', 'Crosby Capital', 'Jet Lending']));
  it('by loans, most first', () => expect(sortLeads(rows, 'loans')[0].company).toBe('Westport Capital'));
  it('kpis leave blocked out of grade counts', () => {
    expect(leadKpis(rows)).toMatchObject({ total: 4, A: 2, B: 1, C: 1, blocked: 1, ab: 3, abWithOwner: 3, abOwnerConfirmed: 1, worked: 1 });
  });
});

describe('leadsToCsv', () => {
  it('engine columns first, then sales columns; quotes and formula guard', () => {
    const csv = leadsToCsv([
      { ...rows[0], csv: { 'First Name': 'Alan', 'Last Name': 'Lane', Phone: '+1 512 813 9944', Email: '', Company: 'Tusker, Capital', Title: 'CEO', Points: -22, Note: '=HYPERLINK("x")' }, sales_status: 'interested', sales_note: 'call back' },
    ]);
    const [head, line] = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(head).toBe('First Name,Last Name,Phone,Email,Company,Title,Points,Note,Sales Status,Sales Note,Sales Updated');
    expect(line).toContain('+1 512 813 9944');
    expect(line).toContain('"Tusker, Capital"');
    expect(line).toContain(',-22,');
    expect(line).toContain(`"'=HYPERLINK(""x"")"`);
    expect(line).toContain('Interested,call back');
  });
  it('falls back to summary columns without engine rows', () => {
    const csv = leadsToCsv([rows[0]]).replace(/^\uFEFF/, '');
    expect(csv.split('\r\n')[0].startsWith('First Name,Last Name,Phone,Email,Company,Title')).toBe(true);
    expect(csv).toContain('Alan,Lane,(512) 813-9944');
  });
});

describe('statuses + access', () => {
  it('status values', () => { expect(validStatus('meeting')).toBe(true); expect(validStatus('x')).toBe(false); expect(statusInfo(null).value).toBe('new'); });
  it('page key, API owner and the sales role', () => {
    expect(pageKeyForPath('/lead-finder')).toBe('lead-finder');
    expect(pageKeyForPath('/leads')).toBe('leads');
    expect(API_PAGES['lead-finder']).toEqual(['lead-finder']);
    expect(ROLE_PRESETS.sales.pages).toContain('lead-finder');
    expect(canOpenPath({ role: 'admin', access: { preset: 'sales' } }, '/lead-finder')).toBe(true);
    expect(canOpenPath({ role: 'admin', access: { preset: 'marketing' } }, '/api/lead-finder/export')).toBe(false);
  });
});
