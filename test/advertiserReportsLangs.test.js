// Advertisers → Report automation: the "Spanish + English" language option (owner 2026-12-10) —
// email + CSV in Spanish, plus a Spanish AND an English PDF with the same numbers.
import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { PDFDocument } from 'pdf-lib';
import { normalizeSettings, buildReport, reportLangs, mainLang, templateVars, LANGS } from '../lib/advertiserReportsCore';
import { reportFiles } from '../lib/advertiserReports';

const W = { fromDay: 0, toDay: 7, from: '2026-12-03', to: '2026-12-09', endsOn: '2026-12-10', key: '2026-12-03..2026-12-09' };
const SUMMARY = { totals: { views: 657, people: 281, wa: 105, site: 8, waPeople: 90, sitePeople: 7, signedIn: 3 }, dayparts: [] };
const rep = (lang) => buildReport({ advertiser: 'CasaLimpia', countryName: 'Paraguay', site: 'https://casa-libre.com.py', launch: '2026-12-03', window: W, summary: SUMMARY, sources: {}, lang, generatedAt: '2026-12-10T10:00:00Z' });

describe('report languages', () => {
  it("accepts 'both' and keeps Spanish as the default", () => {
    expect(LANGS).toEqual(['es', 'en', 'both']);
    expect(normalizeSettings({ lang: 'both' }).lang).toBe('both');
    expect(normalizeSettings({ lang: 'fr' }).lang).toBe('es');
    expect(normalizeSettings({}).lang).toBe('es');
  });
  it('both = Spanish first, then English; the main language is Spanish', () => {
    expect(reportLangs('both')).toEqual(['es', 'en']);
    expect(reportLangs('en')).toEqual(['en']);
    expect(reportLangs('es')).toEqual(['es']);
    expect(reportLangs(undefined)).toEqual(['es']);
    expect(mainLang('both')).toBe('es');
    expect(mainLang('en')).toBe('en');
  });
  it('the email numbers come from the Spanish report', () => {
    const v = templateVars(rep(mainLang('both')));
    expect(v).toMatchObject({ views: '657', people: '281', whatsapp: '105', website: '8', ctr: '17,2%', period: 'Día 0–7' });
  });
});

describe('reportFiles with both languages', () => {
  it('PDF + CSV → Spanish PDF, English PDF and one Spanish CSV, no clashing names', async () => {
    const files = await reportFiles([rep('es'), rep('en')], { format: 'both', lang: 'both' });
    expect(files.map((f) => f.name)).toEqual([
      'casa-libre-casalimpia-2026-12-03_2026-12-09-es.pdf',
      'casa-libre-casalimpia-2026-12-03_2026-12-09-en.pdf',
      'casa-libre-casalimpia-2026-12-03_2026-12-09.csv',
    ]);
    const [es, en] = await Promise.all(files.slice(0, 2).map((f) => PDFDocument.load(f.bytes)));
    expect(es.getTitle()).toContain('Del 3 dic 2026 al 9 dic 2026');
    expect(en.getTitle()).toContain('From 3 Dec 2026 to 9 Dec 2026');
    const csv = files[2].bytes.toString('utf8');
    expect(csv).toContain('Vistas,657');
    expect(csv).not.toContain('Views,');
  });
  it('PDF only → the two PDFs; CSV only → just the Spanish CSV', async () => {
    const pdfs = await reportFiles([rep('es'), rep('en')], { format: 'pdf', lang: 'both' });
    expect(pdfs.map((f) => f.name.slice(-6))).toEqual(['es.pdf', 'en.pdf']);
    const csv = await reportFiles([rep('es'), rep('en')], { format: 'csv', lang: 'both' });
    expect(csv.map((f) => f.name)).toEqual(['casa-libre-casalimpia-2026-12-03_2026-12-09.csv']);
  });
  it('one language keeps the old file names', async () => {
    const files = await reportFiles(rep('es'), { format: 'both', lang: 'es' });
    expect(files.map((f) => f.name)).toEqual(['casa-libre-casalimpia-2026-12-03_2026-12-09.pdf', 'casa-libre-casalimpia-2026-12-03_2026-12-09.csv']);
  });
});
