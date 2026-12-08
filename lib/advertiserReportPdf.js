// Advertiser report → PDF (pdf-lib, pure JS; test/advertiserReports.test.js). A4, Casa-Libre header,
// advertiser + period, the summary numbers as tiles, then the chosen tables (new page when full),
// a short "how it is counted" note and page numbers. Totals only — see lib/advertiserReportsCore.js.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { LABELS, reportTables, fmtDay, fmtInt, fmtPct } from './advertiserReportsCore.js';

const W = 595.28; const H = 841.89; const M = 42;
const INK = rgb(0.067, 0.067, 0.067); const MUTED = rgb(0.42, 0.42, 0.42); const LINE = rgb(0.86, 0.84, 0.8);
const SOFT = rgb(0.965, 0.955, 0.94); const ACCENT = rgb(0.957, 0.447, 0.188);

// The standard fonts only draw WinAnsi characters: keep Latin-1 + the usual typographic marks.
const WIN_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
export const pdfSafe = (s) => String(s ?? '').normalize('NFC').replace(/[\r\n\t]+/g, ' ')
  .replace(/[→←]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, (c) => (WIN_EXTRA.includes(c) ? c : ''));

function fit(font, text, size, width) {
  let s = pdfSafe(text);
  if (font.widthOfTextAtSize(s, size) <= width) return s;
  while (s.length > 1 && font.widthOfTextAtSize(`${s}…`, size) > width) s = s.slice(0, -1);
  return `${s}…`;
}

export async function reportPdf(report, sections) {
  const L = LABELS[report.lang] || LABELS.es;
  const lang = report.lang || 'es';
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(`Casa-Libre - ${L.title} - ${report.advertiser} - ${report.period}`));
  doc.setAuthor('Casa-Libre'); doc.setCreator('Casa-Libre'); doc.setProducer('Casa-Libre');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page; let y;
  const text = (s, x, yy, { size = 10, f = font, color = INK } = {}) => page.drawText(pdfSafe(s), { x, y: yy, size, font: f, color });

  const newPage = (first = false) => {
    page = doc.addPage([W, H]);
    if (first) {
      page.drawRectangle({ x: 0, y: H - 92, width: W, height: 92, color: INK });
      text('Casa-Libre', M, H - 50, { size: 24, f: bold, color: rgb(1, 1, 1) });
      text(L.title, M, H - 72, { size: 11, color: rgb(0.85, 0.85, 0.85) });
      page.drawRectangle({ x: 0, y: H - 96, width: W, height: 4, color: ACCENT });
      y = H - 130;
    } else {
      text('Casa-Libre', M, H - 36, { size: 11, f: bold });
      text(fit(font, `${report.advertiser} · ${report.period}`, 9, W - 2 * M - 70), M + 70, H - 36, { size: 9, color: MUTED });
      page.drawLine({ start: { x: M, y: H - 44 }, end: { x: W - M, y: H - 44 }, thickness: 0.6, color: LINE });
      y = H - 70;
    }
  };
  const need = (h) => { if (y - h < M + 24) newPage(); };

  newPage(true);
  text(fit(bold, report.advertiser, 20, W - 2 * M), M, y, { size: 20, f: bold }); y -= 22;
  const dates = `${fmtDay(report.from, lang)} ${L.to} ${fmtDay(report.to, lang)}`;
  text(`${L.period}: ${report.period}  ·  ${dates}${report.countryName ? `  ·  ${report.countryName}` : ''}`, M, y, { size: 10.5, color: MUTED }); y -= 14;
  text(`${L.generated}: ${fmtDay(String(report.generatedAt || '').slice(0, 10), lang)}`, M, y, { size: 8.5, color: MUTED }); y -= 26;

  const tables = reportTables(report, sections);
  const t = report.totals;
  if (tables.some((tb) => tb.key === 'summary')) {
    const tiles = [[L.views, fmtInt(t.views, lang)], [L.people, fmtInt(t.people, lang)], [L.wa, fmtInt(t.wa, lang)], [L.site, fmtInt(t.site, lang)], [L.ctr, fmtPct(t.ctr, lang)]];
    const gap = 8; const tw = (W - 2 * M - gap * (tiles.length - 1)) / tiles.length; const th = 58;
    tiles.forEach(([label, value], i) => {
      const x = M + i * (tw + gap);
      page.drawRectangle({ x, y: y - th, width: tw, height: th, color: SOFT, borderColor: LINE, borderWidth: 0.6 });
      text(fit(font, label, 7.8, tw - 14), x + 7, y - 16, { size: 7.8, color: MUTED });
      text(fit(bold, value, 17, tw - 14), x + 7, y - 42, { size: 17, f: bold });
    });
    y -= th + 26;
  }

  for (const tb of tables) {
    if (tb.key === 'summary') continue;
    const cols = tb.head.length;
    const first = cols >= 6 ? 0.34 : cols === 5 ? 0.3 : 0.4;
    const widths = [first, ...Array(cols - 1).fill((1 - first) / (cols - 1))].map((f) => f * (W - 2 * M));
    if (tb.key === 'areas' || tb.key === 'listings') { widths[0] = (W - 2 * M) * 0.26; widths[1] = (W - 2 * M) * 0.22; const rest = (W - 2 * M - widths[0] - widths[1]) / (cols - 2); for (let i = 2; i < cols; i += 1) widths[i] = rest; }
    const rowH = 15;
    const numFrom = ['devices', 'sources'].includes(tb.key) ? 1 : cols - 4;   // numbers right-aligned
    const head = () => {
      page.drawRectangle({ x: M, y: y - rowH + 4, width: W - 2 * M, height: rowH, color: SOFT });
      let x = M;
      tb.head.forEach((h, i) => { const s = fit(bold, h, 7.8, widths[i] - 8); const right = i >= numFrom && i > 0; text(s, right ? x + widths[i] - 4 - bold.widthOfTextAtSize(s, 7.8) : x + 4, y - rowH + 8.5, { size: 7.8, f: bold, color: MUTED }); x += widths[i]; });
      y -= rowH;
    };
    need(40 + rowH * Math.min(12, tb.rows.length || 1));   // short tables stay on one page
    text(tb.title, M, y, { size: 12.5, f: bold }); y -= 18;
    head();
    if (!tb.rows.length) { text(L.noData, M + 4, y - rowH + 8, { size: 8.8, color: MUTED }); y -= rowH; }
    for (const r of tb.rows) {
      if (y - rowH < M + 24) { newPage(); text(`${tb.title} (cont.)`, M, y, { size: 11, f: bold }); y -= 18; head(); }
      let x = M;
      r.forEach((cell, i) => {
        const s = fit(font, cell, 8.8, widths[i] - 8);
        const right = i >= numFrom && i > 0;
        text(s, right ? x + widths[i] - 4 - font.widthOfTextAtSize(s, 8.8) : x + 4, y - rowH + 8, { size: 8.8 });
        x += widths[i];
      });
      page.drawLine({ start: { x: M, y: y - rowH + 3 }, end: { x: W - M, y: y - rowH + 3 }, thickness: 0.4, color: LINE });
      y -= rowH;
    }
    y -= 20;
  }

  // the note, wrapped
  const words = pdfSafe(L.note).split(' '); const lines = []; let cur = '';
  for (const w of words) { const n = cur ? `${cur} ${w}` : w; if (font.widthOfTextAtSize(n, 8) > W - 2 * M) { lines.push(cur); cur = w; } else cur = n; }
  if (cur) lines.push(cur);
  need(lines.length * 11 + 8);
  for (const l of lines) { text(l, M, y, { size: 8, color: MUTED }); y -= 11; }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const s = `${i + 1} / ${pages.length}`;
    p.drawText(s, { x: W - M - font.widthOfTextAtSize(s, 8), y: 24, size: 8, font, color: MUTED });
    p.drawText('Casa-Libre', { x: M, y: 24, size: 8, font: bold, color: MUTED });
  });
  return doc.save();
}
