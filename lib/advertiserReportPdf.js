// Advertiser report → PDF in the Casa-Libre look (pdf-lib + fontkit; test/advertiserReports.test.js).
// One A4 page on the cream paper of the admin dashboard: the Casa-Libre logo, the country website +
// info@casa-libre.com, the report period written out ("From 1 Dec 2026 to 7 Dec 2026") with a
// timeline, then the same three blocks as the advertiser dashboard: the four totals, Website vs
// mobile app, Part of the day. Space Grotesk + IBM Plex Mono, the dashboard colours. Totals only.
import { PDFDocument, PDFString, rgb, setCharacterSpacing } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { LABELS, SECTION_KEYS, fmtDay, fmtInt, fmtPct, splitPct, topDaypart } from './advertiserReportsCore.js';
import { LOGO_PNG, SPACE_GROTESK_400, SPACE_GROTESK_700, PLEX_MONO_400 } from './reportBrand/assets.js';

const W = 595.28; const H = 841.89; const M = 36;
const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = {
  paper: hex('#F7F3EC'), card: hex('#FFFFFF'), line: hex('#E7E1D6'),
  ink: hex('#111111'), body: hex('#3A3A37'), secondary: hex('#6B6862'), muted: hex('#9C978C'),
  web: hex('#2A78D6'), app: hex('#111111'), wa: hex('#1FA855'), site: hex('#2A78D6'), views: hex('#C9BFAE'), track: hex('#F1ECE3'),
};
const FOOTER_SPACE = 80;   // bottom area kept for the note + footer line

// Text goes through the embedded brand fonts; only control characters are dropped.
export const pdfSafe = (s) => String(s ?? '').normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F]/g, '');

const b64 = (s) => Uint8Array.from(Buffer.from(s, 'base64'));

export async function reportPdf(report, sections = SECTION_KEYS) {
  const L = LABELS[report.lang] || LABELS.es;
  const lang = report.lang || 'es';
  const want = new Set(sections && sections.length ? sections : SECTION_KEYS);
  const I = (v) => fmtInt(v, lang); const P = (v) => fmtPct(v, lang); const D = (d) => fmtDay(d, lang);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(pdfSafe(`Casa-Libre - ${L.title} - ${report.advertiser} - ${L.fromTo(D(report.from), D(report.to))}`));
  doc.setAuthor('Casa-Libre'); doc.setCreator('Casa-Libre'); doc.setProducer('Casa-Libre'); doc.setLanguage(lang === 'en' ? 'en' : 'es');
  const reg = await doc.embedFont(b64(SPACE_GROTESK_400), { subset: true });
  const bold = await doc.embedFont(b64(SPACE_GROTESK_700), { subset: true });
  const mono = await doc.embedFont(b64(PLEX_MONO_400), { subset: true });
  const logo = await doc.embedPng(b64(LOGO_PNG));

  let page; let top;   // `top` = distance from the top edge (grows downward, like the screen)
  const Y = (t) => H - t;
  // IBM Plex Mono's space glyph breaks fontkit, so mono text is drawn word by word on the fixed
  // advance of a monospaced font (never measuring or drawing ' ' with it).
  const monoAdv = (size) => mono.widthOfTextAtSize('0', size);
  const width = (f, s, size, spacing = 0) => {
    const v = pdfSafe(s);
    return (f === mono ? v.length * monoAdv(size) : f.widthOfTextAtSize(v, size)) + spacing * v.length;
  };
  const text = (s, x, t, { size = 10, f = reg, color = C.ink, spacing = 0 } = {}) => {
    const v = pdfSafe(s);
    if (spacing) page.pushOperators(setCharacterSpacing(spacing));
    if (f === mono) {
      const step = monoAdv(size) + spacing; let i = 0;
      for (const word of v.split(' ')) { if (word) page.drawText(word, { x: x + i * step, y: Y(t), size, font: f, color }); i += word.length + 1; }
    } else page.drawText(v, { x, y: Y(t), size, font: f, color });
    if (spacing) page.pushOperators(setCharacterSpacing(0));
  };
  const textRight = (s, xRight, t, o = {}) => text(s, xRight - width(o.f || reg, s, o.size || 10, o.spacing || 0), t, o);
  const label = (s, x, t, size = 6.6, color = C.muted) => text(String(s).toUpperCase(), x, t, { size, f: mono, color, spacing: 0.5 });
  const fit = (f, s, size, w, spacing = 0) => { let v = pdfSafe(s); if (width(f, v, size, spacing) <= w) return v; while (v.length > 1 && width(f, `${v}…`, size, spacing) > w) v = v.slice(0, -1); return `${v}…`; };
  const round = (x, t, w, h, r, { fill = C.card, border = C.line, bw = 0.7 } = {}) => {
    const rr = Math.min(r, w / 2, h / 2);
    const path = `M ${rr} 0 H ${w - rr} A ${rr} ${rr} 0 0 1 ${w} ${rr} V ${h - rr} A ${rr} ${rr} 0 0 1 ${w - rr} ${h} H ${rr} A ${rr} ${rr} 0 0 1 0 ${h - rr} V ${rr} A ${rr} ${rr} 0 0 1 ${rr} 0 Z`;
    page.drawSvgPath(path, { x, y: Y(t), color: fill || undefined, borderColor: border || undefined, borderWidth: border ? bw : 0 });
  };
  const rect = (x, t, w, h, color) => { if (w > 0.01) page.drawRectangle({ x, y: Y(t + h), width: w, height: h, color }); };
  const swatch = (x, t, color) => round(x, t, 7, 7, 2, { fill: color, border: null });
  const link = (url, x, t, w, h) => {
    const ref = doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [x, Y(t + h), x + w, Y(t)], Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    }));
    page.node.addAnnot(ref);
  };
  const wrap = (s, f, size, w) => {
    const out = []; let cur = '';
    for (const word of pdfSafe(s).split(' ')) { const n = cur ? `${cur} ${word}` : word; if (width(f, n, size) > w && cur) { out.push(cur); cur = word; } else cur = n; }
    if (cur) out.push(cur);
    return out;
  };

  const site = String(report.site || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const contact = report.contact || 'info@casa-libre.com';

  const newPage = () => {
    page = doc.addPage([W, H]);
    page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: C.paper });
    // header: logo left · report kind, website, email right
    const lw = 124; const lh = lw * (logo.height / logo.width);
    page.drawImage(logo, { x: M, y: Y(M + lh), width: lw, height: lh });
    if (site) link(`https://${site}`, M, M, lw, lh);
    const xr = W - M;
    textRight(String(L.title).toUpperCase(), xr, M + 8, { size: 7.2, f: mono, color: C.muted, spacing: 0.9 });
    if (site) { textRight(site, xr, M + 21, { size: 9.5, f: bold }); link(`https://${site}`, xr - width(bold, site, 9.5), M + 13, width(bold, site, 9.5), 11); }
    textRight(contact, xr, M + 33, { size: 9.5, color: C.body }); link(`mailto:${contact}`, xr - width(reg, contact, 9.5), M + 25, width(reg, contact, 9.5), 11);
    top = M + Math.max(lh, 38) + 12;
    page.drawLine({ start: { x: M, y: Y(top) }, end: { x: W - M, y: Y(top) }, thickness: 0.7, color: C.line });
    top += 16;
  };
  const need = (h) => { if (top + h > H - FOOTER_SPACE) newPage(); };

  newPage();

  // advertiser + the report period, written out, with a timeline
  text(fit(bold, report.advertiser, 24, W - 2 * M), M, top + 17, { size: 24, f: bold });
  top += 28;
  {
    const h = 64; const x = M; const w = W - 2 * M;
    round(x, top, w, h, 12);
    label(L.reportPeriod, x + 16, top + 17);
    text(L.fromTo(D(report.from), D(report.to)), x + 16, top + 37, { size: 16, f: bold });
    const bits = [
      `${report.period}${report.partial ? '' : ` ${L.sinceLaunch}`}`,
      L.dayN(report.days),
      report.launch ? `${L.launch}: ${D(report.launch)}` : null,
      report.countryName || null,
    ].filter(Boolean).join('  ·  ');
    text(fit(reg, bits, 8.4, w - 236), x + 16, top + 53, { size: 8.4, color: C.secondary });
    // first day ●━━━━━● last day
    const tx = x + w - 196; const tw = 172; const ty = top + 30;
    rect(tx, ty - 1.5, tw, 3, C.ink);
    for (const [cx, d] of [[tx, report.from], [tx + tw, report.to]]) {
      page.drawCircle({ x: cx, y: Y(ty), size: 4.6, color: C.ink });
      page.drawCircle({ x: cx, y: Y(ty), size: 2, color: C.card });
      const s = D(d); text(s, cx - width(mono, s, 7.2) / 2, ty + 16, { size: 7.2, f: mono, color: C.body });
    }
    const dn = L.dayN(report.days); text(dn, tx + tw / 2 - width(reg, dn, 7.6) / 2, ty - 8, { size: 7.6, color: C.secondary });
    top += h + 10;
  }

  // the four totals
  if (want.has('summary')) {
    const t = report.totals;
    const tiles = [
      [L.views, I(t.views), L.viewsHint], [L.people, I(t.people), L.peopleHint],
      [L.wa, I(t.wa), L.waHint(I(t.waPeople))], [L.site, I(t.site), L.siteHint(I(t.sitePeople))],
    ];
    const gap = 9; const tw = (W - 2 * M - gap * 3) / 4; const th = 74;
    need(th + 10);
    tiles.forEach(([l, v, hint], i) => {
      const x = M + i * (tw + gap);
      round(x, top, tw, th, 12);
      label(fit(mono, l.toUpperCase(), 6.2, tw - 22, 0.5), x + 12, top + 17, 6.2);
      text(v, x + 12, top + 43, { size: 21, f: bold });
      wrap(hint, reg, 7.4, tw - 22).slice(0, 2).forEach((ln, k) => text(ln, x + 12, top + 56 + k * 9.5, { size: 7.4, color: C.secondary }));
    });
    top += th + 10;
  }

  // Website vs mobile app
  if (want.has('sources')) {
    const S = report.sources;
    const x = M; const w = W - 2 * M;
    const gap = 10; const cw = (w - 32 - gap) / 2;
    const rateLines = Object.fromEntries(['web', 'app'].map((k) => [k, wrap(L.rateLine(S[k].views ? P(S[k].ctr) : '-', I(S[k].waPeople), I(S[k].sitePeople)), reg, 7.2, cw - 24).slice(0, 2)]));
    const ch = 126 + 9.5 * Math.max(rateLines.web.length, rateLines.app.length);
    const e = S.email || {};
    const emailBits = [e.site ? (lang === 'en' ? `${I(e.site)} website ${e.site === 1 ? 'visit' : 'visits'}` : `${I(e.site)} ${e.site === 1 ? 'visita' : 'visitas'} al sitio`) : null,
      e.wa ? (lang === 'en' ? `${I(e.wa)} WhatsApp ${e.wa === 1 ? 'chat' : 'chats'}` : `${I(e.wa)} ${e.wa === 1 ? 'chat' : 'chats'} de WhatsApp`) : null].filter(Boolean);
    const emailLine = emailBits.length ? (lang === 'en'
      ? `Also ${emailBits.join(' and ')} from your link in Casa-Libre email campaigns (included in the totals).`
      : `Además, ${emailBits.join(' y ')} desde su enlace en los emails de Casa-Libre (incluidos en los totales).`) : '';
    const h = 58 + ch + 16 + 28 + (emailLine ? 14 : 0) + 8;
    need(h + 12);
    round(x, top, w, h, 14);
    text(L.sources, x + 16, top + 20, { size: 12, f: bold });
    text(fit(reg, L.sourcesSub, 8, w - 32), x + 16, top + 33, { size: 8, color: C.muted });
    let lx = x + 16; const ly = top + 39;
    for (const [col, s2] of [[C.web, L.webLong], [C.app, L.appLong]]) { swatch(lx, ly, col); text(s2, lx + 11, ly + 6.5, { size: 7.8, color: C.body }); lx += 22 + width(reg, s2, 7.8); }
    const ct = top + 58;
    const rows = [['views', L.views], ['people', L.people], ['wa', L.wa], ['site', L.siteShort], ['clicks', L.clicks], ['signedIn', L.signedIn]];
    ['web', 'app'].forEach((k, i) => {
      const o = S[k]; const cx = x + 16 + i * (cw + gap);
      round(cx, ct, cw, ch, 10);
      swatch(cx + 12, ct + 11, k === 'web' ? C.web : C.app);
      text(L[k], cx + 24, ct + 18, { size: 11, f: bold });
      const colW = (cw - 24) / 2;
      rows.forEach(([key, l], j) => {
        const gx = cx + 12 + (j % 2) * colW; const gt = ct + 36 + Math.floor(j / 2) * 29;
        label(fit(mono, l.toUpperCase(), 6, colW - 6, 0.5), gx, gt, 6);
        const v = I(o[key]); text(v, gx, gt + 14, { size: 13, f: bold });
        const pc = splitPct(report, key, k);
        if (pc !== null) text(`${pc}%`, gx + width(bold, v, 13) + 3, gt + 14, { size: 7.4, color: C.muted });
      });
      rateLines[k].forEach((ln, n) => text(ln, cx + 12, ct + 125 + n * 9.5, { size: 7.2, color: C.secondary }));
    });
    // share strips: Views / WhatsApp chats / Website visits
    const st = ct + ch + 16; const sw = (w - 32 - 2 * 12) / 3;
    [['views', L.views], ['wa', L.wa], ['site', L.siteShort]].forEach(([key, l], i) => {
      const sx = x + 16 + i * (sw + 12);
      text(l, sx, st, { size: 8, color: C.secondary });
      const a = Number(S.web[key]) || 0; const b = Number(S.app[key]) || 0; const tot = a + b;
      round(sx, st + 5, sw, 8, 4, { fill: C.track, border: null });
      if (tot) {
        const aw = (a / tot) * sw;
        if (a) round(sx, st + 5, b ? Math.max(aw, 8) : sw, 8, 4, { fill: C.web, border: null });
        if (b) { round(sx + Math.max(aw - 4, 0), st + 5, sw - Math.max(aw - 4, 0), 8, 4, { fill: C.app, border: null }); if (a) rect(sx + aw - 4, st + 5, 4, 8, C.app); }
      }
      let px = sx; const pt = st + 24;
      for (const side of ['web', 'app']) {
        const pc = splitPct(report, key, side);
        if (!S[side][key] || pc === null) continue;
        swatch(px, pt - 6.5, side === 'web' ? C.web : C.app);
        text(L[side], px + 10, pt, { size: 7.6, color: C.body });
        const pv = `${pc}%`; const lw2 = width(reg, L[side], 7.6);
        text(pv, px + 13 + lw2, pt, { size: 7.6, f: bold });
        px += 26 + lw2 + width(bold, pv, 7.6);
      }
    });
    if (emailLine) text(fit(reg, emailLine, 7.4, w - 32), x + 16, st + 40, { size: 7.4, color: C.secondary });
    top += h + 10;
  }

  // Part of the day
  if (want.has('dayparts') && report.dayparts.length) {
    const rowH = 21; const h = 50 + report.dayparts.length * rowH + 14;
    need(h + 12);
    const x = M; const w = W - 2 * M;
    round(x, top, w, h, 14);
    text(L.dayparts, x + 16, top + 20, { size: 12, f: bold });
    const tp = topDaypart(report);
    if (tp && tp.views + tp.clicks) text(L.mostTraffic(tp.label, tp.range), x + 16, top + 33, { size: 8, color: C.muted });
    const max = Math.max(1, ...report.dayparts.map((d) => d.views + d.clicks));
    report.dayparts.forEach((d, i) => {
      const rt = top + 50 + i * rowH; const bw = w - 32;
      text(d.label, x + 16, rt, { size: 9, f: bold });
      text(d.range, x + 20 + width(bold, d.label, 9), rt, { size: 7.4, color: C.muted });
      textRight(L.viewsClicks(I(d.views), I(d.clicks)), x + w - 16, rt, { size: 8.4, color: C.body });
      const bt = rt + 5;
      round(x + 16, bt, bw, 6, 3, { fill: C.track, border: null });
      let bx = x + 16;
      for (const [v, col] of [[d.views, C.views], [d.wa, C.wa], [d.site, C.site]]) { const sw = (v / max) * bw; rect(bx, bt, sw, 6, col); bx += sw; }
    });
    let lx = x + 16; const lt = top + h - 17;
    for (const [col, s2] of [[C.views, L.views], [C.wa, L.waShort], [C.site, L.webShort]]) { swatch(lx, lt, col); text(s2, lx + 11, lt + 6.5, { size: 7.8, color: C.body }); lx += 24 + width(reg, s2, 7.8); }
    top += h + 10;
  }

  // footer: how it is counted (last page), website + contact, generated date, page n / N
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    const fb = H - M + 4;
    if (i === pages.length - 1) {
      const lines = wrap(L.note, reg, 7.2, W - 2 * M);
      lines.forEach((l, j) => text(l, M, fb - 26 - (lines.length - 1 - j) * 9.5, { size: 7.2, color: C.muted }));
    }
    p.drawLine({ start: { x: M, y: Y(fb - 13) }, end: { x: W - M, y: Y(fb - 13) }, thickness: 0.6, color: C.line });
    text(['Casa-Libre', site, contact].filter(Boolean).join('  ·  '), M, fb, { size: 7.8, color: C.secondary });
    textRight(`${L.generated} ${D(String(report.generatedAt || '').slice(0, 10))}${pages.length > 1 ? `  ·  ${i + 1} / ${pages.length}` : ''}`, W - M, fb, { size: 7.8, color: C.secondary });
  });
  return doc.save();
}
