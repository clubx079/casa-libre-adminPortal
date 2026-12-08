import { describe, it, expect } from 'vitest';
import {
  checkDecision, decisionPatch, unitStatusGroups, nextInvoiceNumber, nextBankInvoice, paidEffects,
  validateConfig, foundingLeft, decisionMessage, invoiceMessage, DEV_ACTIONS, PROJECT_ACTIONS, WA_TEMPLATE_VARS,
} from '../lib/devpackAdmin.js';
import { quote } from '../lib/devPricing.js';
import { DEFAULT_PLANS, DEFAULT_PREPAY, DEFAULT_FOUNDING } from '../lib/devpackCore.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const CONFIG_ROW = { id: 'default', mode: 'hidden', allow_emails: [], plans: DEFAULT_PLANS, prepay: DEFAULT_PREPAY, founding: DEFAULT_FOUNDING };

describe('decisions → status', () => {
  it('maps every developer action to its status', () => {
    expect(Object.fromEntries(Object.entries(DEV_ACTIONS).map(([k, v]) => [k, v.to]))).toEqual({
      approve: 'approved', changes: 'needs_changes', reject: 'rejected', suspend: 'suspended', unsuspend: 'approved',
    });
  });
  it('maps every project action to its status ("changes" goes back to draft)', () => {
    expect(Object.fromEntries(Object.entries(PROJECT_ACTIONS).map(([k, v]) => [k, v.to]))).toEqual({
      approve: 'approved', changes: 'draft', reject: 'rejected', suspend: 'suspended',
    });
  });
  it('allows an action only from the right statuses', () => {
    expect(checkDecision('developer', 'pending', 'approve').ok).toBe(true);
    expect(checkDecision('developer', 'needs_changes', 'approve').ok).toBe(true);
    expect(checkDecision('developer', 'approved', 'approve')).toEqual({ ok: false, error: 'bad_status', status: 'approved' });
    expect(checkDecision('developer', 'suspended', 'unsuspend').ok).toBe(true);
    expect(checkDecision('developer', 'approved', 'unsuspend').ok).toBe(false);
    expect(checkDecision('developer', 'approved', 'suspend').ok).toBe(true);
    expect(checkDecision('project', 'pending_review', 'changes').ok).toBe(true);
    expect(checkDecision('project', 'draft', 'changes').ok).toBe(false);
    expect(checkDecision('project', 'approved', 'suspend').ok).toBe(true);
    expect(checkDecision('project', 'pending_review', 'unsuspend')).toEqual({ ok: false, error: 'unknown_action' });
  });
  it('builds the review patch with note, reviewer and time', () => {
    const p = decisionPatch('developer', { status: 'pending' }, 'changes', { note: '  Falta el RUC  ', by: 'omar@airosofts.com', now: NOW });
    expect(p).toEqual({ status: 'needs_changes', review_note: 'Falta el RUC', reviewed_by: 'omar@airosofts.com', reviewed_at: '2026-12-02T12:00:00.000Z', updated_at: '2026-12-02T12:00:00.000Z' });
    expect(decisionPatch('developer', { status: 'pending' }, 'approve', { note: '', now: NOW }).review_note).toBeNull();
  });
  it('sets published_at only on the first project approval', () => {
    expect(decisionPatch('project', { status: 'pending_review', published_at: null }, 'approve', { now: NOW }).published_at).toBe('2026-12-02T12:00:00.000Z');
    expect(decisionPatch('project', { status: 'suspended', published_at: '2026-01-01T00:00:00.000Z' }, 'approve', { now: NOW })).not.toHaveProperty('published_at');
    expect(decisionPatch('project', { status: 'pending_review' }, 'changes', { now: NOW })).not.toHaveProperty('published_at');
  });
});

describe('units after a decision', () => {
  const projects = [{ id: 'a', status: 'approved' }, { id: 'b', status: 'pending_review' }, { id: 'c', status: 'draft' }];
  it('only approved projects of an approved developer go active', () => {
    expect(unitStatusGroups(projects, 'approved')).toEqual({ active: ['a'], inactive: ['b', 'c'] });
  });
  it('a suspended / not-approved developer turns every unit inactive', () => {
    for (const s of ['suspended', 'pending', 'needs_changes', 'rejected']) expect(unitStatusGroups(projects, s)).toEqual({ active: [], inactive: ['a', 'b', 'c'] });
  });
  it('is empty for no projects', () => {
    expect(unitStatusGroups([], 'approved')).toEqual({ active: [], inactive: [] });
  });
});

describe('bank invoices', () => {
  it('numbers invoices CL-DEV-<year>-NNNN, sequential per year', () => {
    expect(nextInvoiceNumber([], NOW)).toBe('CL-DEV-2026-0001');
    expect(nextInvoiceNumber(['CL-DEV-2026-0001', 'CL-DEV-2026-0009', null, 'CL-DEV-2025-0042', 'X'], NOW)).toBe('CL-DEV-2026-0010');
    expect(nextInvoiceNumber(['CL-DEV-2026-9999'], NOW)).toBe('CL-DEV-2026-10000');
    expect(nextInvoiceNumber(['CL-DEV-2026-0005'], Date.parse('2027-01-01T00:00:00Z'))).toBe('CL-DEV-2027-0001');
  });

  const destacado = DEFAULT_PLANS.find((p) => p.code === 'destacado');
  const q6 = quote(destacado, DEFAULT_PREPAY[1], '', { ...DEFAULT_FOUNDING, used: 0 });   // 6 × 116.10 (Roland's pricing: Destacado US$129 − 10 %)
  const sub = { id: 's1', status: 'incomplete', payment_method: 'bank', quote: q6, term_months: 6 };
  it('charges month n = paid invoices + 1 from the stored quote', () => {
    expect(nextBankInvoice(sub, [])).toEqual({ ok: true, amount: 116.1, month: 1 });
    const paid = [{ subscription_id: 's1', status: 'paid', kind: 'bank' }, { subscription_id: 's1', status: 'void', kind: 'bank' }, { subscription_id: 'other', status: 'paid', kind: 'bank' }];
    expect(nextBankInvoice(sub, paid)).toEqual({ ok: true, amount: 116.1, month: 2 });
  });
  it('uses the FUNDADOR schedule (50% for 3 months, then the term price)', () => {
    const qf = quote(destacado, DEFAULT_PREPAY[1], 'FUNDADOR', { ...DEFAULT_FOUNDING, used: 0 });
    const s = { ...sub, quote: qf };
    const paid = (n) => Array.from({ length: n }, () => ({ subscription_id: 's1', status: 'paid', kind: 'bank' }));
    expect(nextBankInvoice(s, paid(0)).amount).toBe(64.5);
    expect(nextBankInvoice(s, paid(2)).amount).toBe(64.5);
    expect(nextBankInvoice(s, paid(3)).amount).toBe(116.1);
    expect(nextBankInvoice(s, paid(9)).amount).toBe(116.1);   // after the commitment: the term price carries on
  });
  it('refuses a second open invoice, a closed subscription or a missing quote', () => {
    expect(nextBankInvoice(sub, [{ subscription_id: 's1', status: 'open', kind: 'bank' }])).toEqual({ ok: false, error: 'open_invoice_exists' });
    expect(nextBankInvoice({ ...sub, status: 'canceled' }, [])).toEqual({ ok: false, error: 'subscription_closed' });
    expect(nextBankInvoice({ ...sub, quote: null }, [])).toEqual({ ok: false, error: 'no_quote' });
    expect(nextBankInvoice(null, [])).toEqual({ ok: false, error: 'no_subscription' });
  });
});

describe('mark paid', () => {
  const proyecto = DEFAULT_PLANS[0];
  const q1 = quote(proyecto, DEFAULT_PREPAY[0], '', null);
  const sub = { id: 's1', developer_id: 'd1', status: 'incomplete', payment_method: 'bank', quote: q1, term_months: 1, coupon_code: null, commitment_end: null, current_period_end: null };
  it('first payment: period now → +1 month, commitment set, active', () => {
    const fx = paidEffects(sub, { id: 'i1' }, DEFAULT_FOUNDING, { now: NOW });
    expect(fx.period).toEqual({ start: '2026-12-02T12:00:00.000Z', end: '2027-01-02T12:00:00.000Z' });
    expect(fx.subPatch).toMatchObject({ status: 'active', current_period_start: '2026-12-02T12:00:00.000Z', current_period_end: '2027-01-02T12:00:00.000Z', commitment_end: '2027-01-02T12:00:00.000Z', past_due_since: null });
    expect(fx.invoicePatch).toMatchObject({ status: 'paid', paid_at: '2026-12-02T12:00:00.000Z', period_start: fx.period.start, period_end: fx.period.end });
    expect(fx.developerPatch).toBeNull();
    expect(fx.first).toBe(true);
  });
  it('renewal: the period continues from the last end; commitment untouched', () => {
    const s = { ...sub, status: 'active', current_period_end: '2027-01-02T12:00:00.000Z', commitment_end: '2027-01-02T12:00:00.000Z' };
    const fx = paidEffects(s, {}, DEFAULT_FOUNDING, { now: NOW });
    expect(fx.period).toEqual({ start: '2027-01-02T12:00:00.000Z', end: '2027-02-02T12:00:00.000Z' });
    expect(fx.subPatch).not.toHaveProperty('commitment_end');
    expect(fx.first).toBe(false);
  });
  it('FUNDADOR first activation marks the developer founding for badgeMonths', () => {
    const fx = paidEffects({ ...sub, coupon_code: 'fundador', term_months: 6 }, {}, DEFAULT_FOUNDING, { now: NOW });
    expect(fx.developerPatch).toMatchObject({ founding: true, founding_until: '2027-12-02T12:00:00.000Z' });
    const again = paidEffects({ ...sub, coupon_code: 'FUNDADOR', commitment_end: '2027-06-02T12:00:00.000Z', current_period_end: '2027-01-02T12:00:00.000Z' }, {}, DEFAULT_FOUNDING, { now: NOW });
    expect(again.developerPatch).toBeNull();
  });
  it('a sub that asked to cancel stays canceling', () => {
    const fx = paidEffects({ ...sub, status: 'canceling', commitment_end: '2027-01-01T00:00:00Z', current_period_end: '2027-01-01T00:00:00Z' }, {}, DEFAULT_FOUNDING, { now: NOW });
    expect(fx.subPatch.status).toBe('canceling');
  });
});

describe('config validation', () => {
  it('keeps the stored values when nothing is given', () => {
    const v = validateConfig({}, CONFIG_ROW);
    expect(v.ok).toBe(true);
    expect(v.row.mode).toBe('hidden');
    expect(v.row.plans.map((p) => p.priceUsd)).toEqual([49, 129, 299]);
    expect(v.row.prepay).toEqual([{ months: 1, pct: 0 }, { months: 6, pct: 10 }, { months: 12, pct: 15 }]);
    expect(v.row.founding).toMatchObject({ code: 'FUNDADOR', pct: 50, perCountry: 10 });
  });
  it('applies valid edits', () => {
    const v = validateConfig({
      mode: 'on', allowEmails: 'A@x.com, b@y.com a@x.com',
      plans: [{ code: 'proyecto', priceUsd: '159.5', maxUnits: 60, logoPin: true }, { code: 'lanzamiento', comingSoon: false, active: true }],
      prepay: { 6: 12, 12: '20' },
      founding: { code: 'fundador2', pct: 40, perCountry: 5, active: false },
    }, CONFIG_ROW);
    expect(v.ok).toBe(true);
    expect(v.row.mode).toBe('on');
    expect(v.row.allow_emails).toEqual(['a@x.com', 'b@y.com']);
    expect(v.row.plans[0]).toMatchObject({ code: 'proyecto', priceUsd: 159.5, maxUnits: 60, logoPin: true });
    expect(v.row.plans[2]).toMatchObject({ comingSoon: false, active: true });
    expect(v.row.prepay).toEqual([{ months: 1, pct: 0 }, { months: 6, pct: 12 }, { months: 12, pct: 20 }]);
    expect(v.row.founding).toMatchObject({ code: 'FUNDADOR2', pct: 40, perCountry: 5, active: false });
  });
  it('accepts prepay as an array too', () => {
    expect(validateConfig({ prepay: [{ months: 6, pct: 5 }, { months: 12, pct: 7 }] }, CONFIG_ROW).row.prepay).toEqual([{ months: 1, pct: 0 }, { months: 6, pct: 5 }, { months: 12, pct: 7 }]);
  });
  it('rejects negatives, pct over 100, bad mode / email / code / plan', () => {
    const v = validateConfig({
      mode: 'public', allowEmails: ['nope'],
      plans: [{ code: 'proyecto', priceUsd: -1, minMonths: 0, maxUnits: 2.5, logoPin: 'yes' }, { code: 'mega', priceUsd: 1 }],
      prepay: { 6: 101, 12: -5 },
      founding: { code: 'a', pct: 150, perCountry: -2 },
    }, CONFIG_ROW);
    expect(v.ok).toBe(false);
    expect(v.errors).toEqual(expect.arrayContaining([
      'mode', 'allowEmails', 'plans.proyecto.priceUsd', 'plans.proyecto.minMonths', 'plans.proyecto.maxUnits', 'plans.proyecto.logoPin',
      'plans.mega', 'prepay.6', 'prepay.12', 'founding.code', 'founding.pct', 'founding.perCountry',
    ]));
  });
  it('accepts 0 and 100 at the edges', () => {
    const v = validateConfig({ prepay: { 6: 0, 12: 100 }, founding: { pct: 0 }, plans: [{ code: 'proyecto', priceUsd: 0, zones: 0 }] }, CONFIG_ROW);
    expect(v.ok).toBe(true);
  });
  it('coupon months: at most 6 (the coupon comes off the first up-front charge)', () => {
    expect(validateConfig({ founding: { months: 6 } }, CONFIG_ROW).ok).toBe(true);
    expect(validateConfig({ founding: { months: 7 } }, CONFIG_ROW).errors).toEqual(['founding.months']);
  });
  it('a saved config prices the website checkout: up front, with the renamed coupon (any case)', () => {
    const v = validateConfig({ plans: [{ code: 'destacado', priceUsd: 500 }], prepay: { 6: 20, 12: 30 }, founding: { code: 'socio', pct: 40, months: 2, minTerm: 6 } }, CONFIG_ROW);
    expect(v.ok).toBe(true);
    const plan = v.row.plans.find((p) => p.code === 'destacado');
    const six = v.row.prepay.find((t) => t.months === 6);
    const q = quote(plan, six, 'Socio', { ...v.row.founding, used: 0 });
    expect(q.valid).toBe(true);
    expect(q.today).toBe(2200);        // 2 × 300 + 4 × 400, up front
    expect(q.periodPrice).toBe(2400);  // then 6 × 400 every 6 months
    expect(quote(plan, six, 'FUNDADOR', { ...v.row.founding, used: 0 }).error).toBe('unknown');
  });
  it('founding spots left never go below 0', () => {
    expect(foundingLeft(10, 3)).toBe(7);
    expect(foundingLeft(2, 5)).toBe(0);
  });
});

describe('messages', () => {
  const ctx = { name: 'Ana María', brand: 'Prueba Desarrollos', project: 'Torre Uno', note: 'Subí el logo en mejor calidad', panelUrl: 'https://casa-libre.com.py/cuenta/desarrollador' };
  const all = [...Object.keys(DEV_ACTIONS).map((a) => ['developer', a]), ...Object.keys(PROJECT_ACTIONS).map((a) => ['project', a])];
  it('every email says Casa-Libre with the hyphen and never has an opt-out line', () => {
    for (const [kind, action] of all) {
      const { tpl } = decisionMessage(kind, action, ctx);
      const text = `${tpl.subject} ${tpl.heading} ${tpl.body}`;
      expect(text).toContain('Casa-Libre');
      expect(text).not.toMatch(/casa libre|casalibre/i);
      expect(text).not.toMatch(/baja|unsubscribe|desuscrib|darte de baja|opt.?out/i);
    }
  });
  it('WhatsApp variables follow the template order', () => {
    expect(decisionMessage('developer', 'approve', ctx).whatsapp).toEqual({ template: 'cl_dev_aprobado', body: ['Ana', 'Prueba Desarrollos'] });
    expect(decisionMessage('developer', 'changes', ctx).whatsapp).toEqual({ template: 'cl_dev_cambios', body: ['Ana', 'Prueba Desarrollos', 'Subí el logo en mejor calidad'] });
    expect(decisionMessage('developer', 'reject', ctx).whatsapp).toEqual({ template: 'cl_dev_rechazado', body: ['Ana', 'Prueba Desarrollos'] });
    expect(decisionMessage('project', 'approve', ctx).whatsapp).toEqual({ template: 'cl_proyecto_aprobado', body: ['Ana', 'Torre Uno'] });
    expect(decisionMessage('project', 'changes', ctx).whatsapp.body).toEqual(['Ana', 'Torre Uno', 'Subí el logo en mejor calidad']);
    expect(decisionMessage('developer', 'suspend', ctx).whatsapp).toBeNull();
    expect(decisionMessage('project', 'reject', ctx).whatsapp).toBeNull();
    for (const [t, vars] of Object.entries(WA_TEMPLATE_VARS)) expect(vars[0]).toBe('name'), expect(t).toMatch(/^cl_/);
  });
  it('a changes request without a note still fills {{3}} and the name falls back to Hola', () => {
    const m = decisionMessage('project', 'changes', { project: 'Torre Uno' });
    expect(m.whatsapp.body[0]).toBe('Hola');
    expect(m.whatsapp.body[2]).toMatch(/panel/);
    expect(m.tpl.body).toContain('Hola,');
  });
  it('the note goes into the email', () => {
    expect(decisionMessage('developer', 'changes', ctx).tpl.body).toContain('Subí el logo en mejor calidad');
  });
  it('the invoice email carries amount in US$, reference and bank details', () => {
    const t = invoiceMessage({ name: 'Ana', brand: 'Prueba', number: 'CL-DEV-2026-0001', amount: 149, dueAt: '2026-12-09T12:00:00Z', planName: 'Proyecto', bankDetails: 'Banco X · Cuenta 123' });
    expect(t.subject).toBe('Factura CL-DEV-2026-0001 de Casa-Libre: US$149.00');
    expect(t.body).toContain('US$149.00');
    expect(t.body).toContain('09/12/2026');
    expect(t.body).toContain('Banco X · Cuenta 123');
    expect(t.body).not.toMatch(/baja|unsubscribe/i);
    expect(invoiceMessage({ number: 'N', amount: 1 }).body).toMatch(/datos bancarios/);
  });
});
