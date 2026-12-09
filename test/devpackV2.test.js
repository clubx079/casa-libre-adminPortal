// Developer accounts v2 (owner 2026-12-07): delete an account, decision emails for every action,
// the approval email list, upgrades paid by bank transfer, paused projects.
import { describe, it, expect } from 'vitest';
import {
  deletePlan, cancelGate, deletePatch, cancelSubPatch, validateNotifyEmails, MAX_NOTIFY_EMAILS,
  upgradeEffects, scaleQuote, nextBankInvoice, unitStatusGroups, decisionMessage, planChangeMessage,
  bankInvoiceDetail, invoiceReasonLabel, pausedLabel, pausedTone, isDevDeletedProject, DEV_ACTIONS, PROJECT_ACTIONS, DEV_STATUS,
} from '../lib/devpackAdmin.js';
import { quote } from '../lib/devPricing.js';
import { DEFAULT_PLANS, DEFAULT_PREPAY, DEFAULT_FOUNDING, normalizeConfig } from '../lib/devpackCore.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const cfg = normalizeConfig({ mode: 'on', plans: DEFAULT_PLANS, prepay: DEFAULT_PREPAY, founding: DEFAULT_FOUNDING });
const proyecto = cfg.plans.find((p) => p.code === 'proyecto');
const destacado = cfg.plans.find((p) => p.code === 'destacado');

describe('delete a developer account', () => {
  const dev = { id: 'd1', brand: 'Torres SA', status: 'approved' };
  it('refuses a missing or already deleted account', () => {
    expect(deletePlan(null, [])).toEqual({ ok: false, error: 'not_found' });
    expect(deletePlan({ ...dev, status: 'deleted' }, [])).toEqual({ ok: false, error: 'already_deleted' });
  });
  it('any status other than deleted can be deleted; no open plan → nothing to cancel', () => {
    for (const status of ['pending', 'needs_changes', 'approved', 'rejected', 'suspended']) expect(deletePlan({ ...dev, status }, []).ok).toBe(true);
    const p = deletePlan(dev, [{ id: 's0', status: 'canceled', payment_method: 'card', stripe_subscription_id: 'sub_old' }]);
    expect(p).toEqual({ ok: true, open: [], needsSite: false, cardOpen: false });
    expect(cancelGate(p, null)).toEqual({ proceed: true, via: 'none' });
  });
  it('an open card plan must be cancelled on the website first; a failure stops everything', () => {
    const p = deletePlan(dev, [{ id: 's1', status: 'active', payment_method: 'card', stripe_subscription_id: 'sub_1' }]);
    expect(p).toMatchObject({ ok: true, open: ['s1'], needsSite: true, cardOpen: true });
    expect(cancelGate(p, { ok: true, canceled: true, subscriptionId: 'sub_1' })).toEqual({ proceed: true, via: 'website' });
    expect(cancelGate(p, { ok: false, status: 500, error: 'stripe_down' })).toEqual({ proceed: false, error: 'cancel_failed', detail: 'stripe_down' });
    expect(cancelGate(p, null)).toMatchObject({ proceed: false, error: 'cancel_failed', detail: 'no answer' });
    expect(cancelGate(p, { ok: false, status: 401 })).toMatchObject({ proceed: false, detail: 'HTTP 401' });
  });
  it('a bank-transfer (or not yet paid) plan is closed by the admin when the website call fails', () => {
    for (const s of [{ id: 's2', status: 'past_due', payment_method: 'bank' }, { id: 's3', status: 'incomplete', payment_method: 'card', stripe_subscription_id: null }, { id: 's4', status: 'canceling', payment_method: 'bank' }]) {
      const p = deletePlan(dev, [s]);
      expect(p).toMatchObject({ needsSite: true, cardOpen: false });
      expect(cancelGate(p, { ok: false, error: 'HTTP 404' })).toEqual({ proceed: true, via: 'admin' });
    }
  });
  it('the patches: soft delete with who and when; the subscription canceled at once', () => {
    expect(deletePatch({ note: '  duplicate account ', by: 'omar@airosofts.com', now: NOW })).toEqual({
      status: 'deleted', deleted_at: '2026-12-07T12:00:00.000Z', deleted_by: 'omar@airosofts.com',
      review_note: 'duplicate account', reviewed_by: 'omar@airosofts.com', reviewed_at: '2026-12-07T12:00:00.000Z', updated_at: '2026-12-07T12:00:00.000Z',
    });
    expect(deletePatch({ now: NOW }).review_note).toBeNull();
    expect(cancelSubPatch(NOW)).toEqual({ status: 'canceled', canceled_at: '2026-12-07T12:00:00.000Z', cancel_at_period_end: false, updated_at: '2026-12-07T12:00:00.000Z' });
  });
  it('deleted is a status the screens know', () => {
    expect(DEV_STATUS.deleted).toEqual(['neutral', 'Deleted']);
  });
});

describe('decision emails', () => {
  const ctx = { name: 'Ana', brand: 'Torres SA', project: 'Torre Uno', panelUrl: 'https://x/cuenta/desarrollador', planUrl: 'https://x/cuenta/desarrollador/plan' };
  const all = [
    ...Object.keys(DEV_ACTIONS).map((a) => ['developer', a]), ['developer', 'delete'],
    ...Object.keys(PROJECT_ACTIONS).map((a) => ['project', a]),
  ];
  it('every developer and project action has its own email (approve, changes, reject, suspend, unsuspend, delete)', () => {
    expect(all.map(([k, a]) => `${k}:${a}`)).toEqual(expect.arrayContaining(['developer:unsuspend', 'developer:delete', 'project:suspend']));
    const subjects = new Set();
    for (const [kind, action] of all) {
      const { tpl } = decisionMessage(kind, action, ctx);
      expect(tpl.subject).toBeTruthy();
      expect(tpl.body).toContain('Casa-Libre');
      expect(`${tpl.subject} ${tpl.body}`).not.toMatch(/baja|unsubscribe|desuscrib|opt.?out/i);
      subjects.add(tpl.subject);
    }
    expect(subjects.size).toBe(all.length);   // no two actions share an email
  });
  it('approve sends the developer to choose the plan (owner order: approve → pay → projects)', () => {
    const { tpl } = decisionMessage('developer', 'approve', ctx);
    expect(tpl.body).toMatch(/elige tu plan/);
    expect(tpl.button_url).toBe(ctx.planUrl);
  });
  it('unsuspend says the account is active again', () => {
    expect(decisionMessage('developer', 'unsuspend', ctx).tpl.subject).toBe('Torres SA está activa de nuevo en Casa-Libre');
  });
  it('delete: projects off the site, plan cancelled without automatic refund, history kept, can sign up again; no WhatsApp template', () => {
    const m = decisionMessage('developer', 'delete', { ...ctx, planCanceled: true, note: 'cuenta duplicada' });
    expect(m.tpl.subject).toBe('Torres SA: eliminamos tu cuenta de desarrollador');
    expect(m.tpl.body).toMatch(/ya no se muestran/);
    expect(m.tpl.body).toMatch(/no se reembolsan automáticamente/);
    expect(m.tpl.body).toMatch(/historial de pagos queda guardado/);
    expect(m.tpl.body).toMatch(/cuenta de desarrollador nueva/);
    expect(m.tpl.body).toContain('cuenta duplicada');
    expect(m.whatsapp).toBeNull();
    expect(decisionMessage('developer', 'delete', ctx).tpl.body).not.toMatch(/reembolsan/);
  });
  it('a suspended project approved again is a reactivation', () => {
    expect(decisionMessage('project', 'approve', { ...ctx, from: 'suspended' }).tpl.subject).toBe('Torre Uno está publicado de nuevo en Casa-Libre');
    expect(decisionMessage('project', 'approve', { ...ctx, from: 'pending_review' }).tpl.subject).toBe('Torre Uno ya está publicado en Casa-Libre');
  });
  it('no emojis in any email', () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const [kind, action] of all) {
      const { tpl } = decisionMessage(kind, action, { ...ctx, planCanceled: true });
      expect(`${tpl.subject}${tpl.heading}${tpl.body}`).not.toMatch(emoji);
    }
  });
});

describe('approval email list', () => {
  it('accepts several emails as an array or text, lower-cased and de-duplicated', () => {
    expect(validateNotifyEmails(['Ana@Casa-Libre.com', ' ops@casa-libre.com.py ', 'ana@casa-libre.com', ''])).toEqual({ ok: true, emails: ['ana@casa-libre.com', 'ops@casa-libre.com.py'] });
    expect(validateNotifyEmails('a@x.com, b@y.org;c@z.net\nd@w.io')).toEqual({ ok: true, emails: ['a@x.com', 'b@y.org', 'c@z.net', 'd@w.io'] });
    expect(validateNotifyEmails([])).toEqual({ ok: true, emails: [] });   // empty → the server default
  });
  it('names the invalid ones', () => {
    expect(validateNotifyEmails(['ok@x.com', 'nope', 'a@b'])).toEqual({ ok: false, error: 'invalid', invalid: ['nope', 'a@b'] });
    expect(validateNotifyEmails(null)).toMatchObject({ ok: false, error: 'invalid' });
    expect(validateNotifyEmails({ a: 1 })).toMatchObject({ ok: false, error: 'invalid' });
  });
  it(`at most ${MAX_NOTIFY_EMAILS}`, () => {
    const many = Array.from({ length: MAX_NOTIFY_EMAILS + 1 }, (_, i) => `t${i}@x.com`);
    expect(validateNotifyEmails(many)).toEqual({ ok: false, error: 'too_many', invalid: [] });
    expect(validateNotifyEmails(many.slice(1)).ok).toBe(true);
  });
});

describe('upgrade paid by bank transfer', () => {
  const q = quote(proyecto, DEFAULT_PREPAY.find((t) => t.months === 6), '', null);
  const sub = { id: 's1', developer_id: 'd1', plan_code: 'proyecto', term_months: 6, status: 'active', quote: q, commitment_end: '2027-01-15T00:00:00.000Z', current_period_end: '2026-12-20T00:00:00.000Z', pending_plan_code: 'proyecto' };
  const inv = { id: 'i1', kind: 'bank', status: 'open', reason: 'upgrade', plan_code: 'destacado', amount_usd: 120 };
  const projects = [
    { id: 'p1', status: 'approved', paused_at: null, created_at: '2026-10-01' },
    { id: 'p2', status: 'approved', paused_at: '2026-11-02T00:00:00Z', paused_reason: 'plan_limit', created_at: '2026-10-02' },
    { id: 'p3', status: 'approved', paused_at: '2026-11-01T00:00:00Z', paused_reason: 'plan_limit', created_at: '2026-10-03' },
    { id: 'p4', status: 'pending_review', paused_at: '2026-11-03T00:00:00Z', paused_reason: 'plan_limit', created_at: '2026-10-04' },
    { id: 'p5', status: 'approved', paused_at: '2026-11-01T00:00:00Z', paused_reason: 'account_deleted', created_at: '2026-10-05' },
  ];
  it('the plan changes now, the old one is kept, a pending downgrade is dropped', () => {
    const fx = upgradeEffects(sub, inv, cfg, projects, { now: NOW });
    expect(fx.ok).toBe(true);
    expect(fx.subPatch).toMatchObject({ plan_code: 'destacado', previous_plan_code: 'proyecto', plan_changed_at: '2026-12-07T12:00:00.000Z', pending_plan_code: null, pending_change_at: null });
    expect(fx.invoicePatch).toEqual({ status: 'paid', paid_at: '2026-12-07T12:00:00.000Z' });
    expect(fx.subPatch.current_period_end).toBeUndefined();   // the paid period does not move
  });
  it('paused-for-the-limit projects come back, oldest paused first, up to the new maxProjects', () => {
    const fx = upgradeEffects(sub, inv, cfg, projects, { now: NOW });
    // Destacado: 3 projects; p1 counts → 2 free → p3 (paused first) then p2; p4 stays; p5 (account deleted) never
    expect(fx.unpause).toEqual(['p3', 'p2']);
    expect(fx.stillPaused).toBe(1);
  });
  it('the quote follows the new list price with the same term discount; commitment at least the new minimum', () => {
    const fx = upgradeEffects(sub, inv, cfg, projects, { now: NOW });
    expect(fx.subPatch.quote.schedule.map((r) => r.amount)).toEqual(Array(6).fill(116.1));   // 129 − 10%
    expect(fx.subPatch.quote.upgradedFrom).toBe('proyecto');
    expect(nextBankInvoice({ ...sub, ...fx.subPatch }, []).amount).toBe(116.1);
    // Destacado needs 3 months from today (2027-03-07) > the old commitment end (2027-01-15)
    expect(fx.subPatch.commitment_end).toBe('2027-03-07T12:00:00.000Z');
    const later = upgradeEffects({ ...sub, commitment_end: '2027-06-01T00:00:00.000Z' }, inv, cfg, projects, { now: NOW });
    expect(later.subPatch.commitment_end).toBeUndefined();
  });
  it('scaleQuote keeps coupon months proportional', () => {
    const fq = quote(proyecto, DEFAULT_PREPAY.find((t) => t.months === 6), 'FUNDADOR', { ...DEFAULT_FOUNDING, used: 0 });
    const s = scaleQuote(fq, proyecto.priceUsd, destacado);
    expect(s.schedule.slice(0, 3).map((r) => r.amount)).toEqual([64.5, 64.5, 64.5]);   // 50% of 129
    expect(s.list).toBe(129);
    expect(scaleQuote(null, 149, destacado)).toBeNull();
  });
  it('an unknown plan is refused', () => {
    expect(upgradeEffects(sub, { ...inv, plan_code: 'nope' }, cfg, projects, { now: NOW })).toEqual({ ok: false, error: 'unknown_plan' });
  });
  it('an upgrade invoice is not a month of the plan (next bank invoice amount and open check)', () => {
    const bankSub = { ...sub, payment_method: 'bank' };
    const paid = [{ subscription_id: 's1', status: 'paid', kind: 'bank', reason: 'first' }, { subscription_id: 's1', status: 'paid', kind: 'bank', reason: 'upgrade' }];
    expect(nextBankInvoice(bankSub, paid).month).toBe(2);
    expect(nextBankInvoice(bankSub, [{ subscription_id: 's1', status: 'open', kind: 'bank', reason: 'upgrade' }]).ok).toBe(true);
  });
  it('the email names the new plan and the projects back on the site', () => {
    const t = planChangeMessage({ name: 'Ana', brand: 'Torres SA', planName: 'Destacado', previousPlanName: 'Proyecto', number: 'CL-DEV-2026-0003', amount: 120, unpaused: ['Torre Dos'], stillPaused: 1, panelUrl: 'https://x' });
    expect(t.subject).toBe('Torres SA: tu plan ahora es Destacado');
    expect(t.body).toContain('US$120.00');
    expect(t.body).toContain('**Torre Dos**');
    expect(t.body).toMatch(/Un proyecto sigue pausado/);
    expect(t.body).toContain('Casa-Libre');
  });
});

describe('paused projects + invoice labels', () => {
  it('a paused project keeps its units off, whatever its status', () => {
    expect(unitStatusGroups([
      { id: 'a', status: 'approved' }, { id: 'b', status: 'approved', paused_at: '2026-12-01' }, { id: 'c', status: 'draft' },
    ], 'approved')).toEqual({ active: ['a'], inactive: ['b', 'c'] });
    expect(unitStatusGroups([{ id: 'a', status: 'approved' }], 'deleted')).toEqual({ active: [], inactive: ['a'] });
  });
  it('paused labels', () => {
    expect(pausedLabel({ paused_at: '2026-12-01', paused_reason: 'plan_limit' })).toBe('Paused (plan limit)');
    expect(pausedLabel({ paused_at: '2026-12-01', paused_reason: 'account_deleted' })).toBe('Paused (account deleted)');
    // deleted by the developer from My projects (website projectTrash.js, owner 2026-12-08)
    expect(pausedLabel({ paused_at: '2026-12-08', paused_reason: 'deleted' })).toBe('Deleted by developer');
    expect(pausedTone({ paused_at: '2026-12-08', paused_reason: 'deleted' })).toBe('danger');
    expect(pausedTone({ paused_at: '2026-12-01', paused_reason: 'plan_limit' })).toBe('warning');
    expect(isDevDeletedProject({ paused_at: null, paused_reason: 'deleted' })).toBe(false);
    expect(pausedLabel({ paused_at: '2026-12-01' })).toBe('Paused');
    expect(pausedLabel({ paused_at: null })).toBeNull();
  });
  it('what an invoice was for', () => {
    expect(invoiceReasonLabel({ kind: 'bank', reason: 'upgrade' })).toBe('Upgrade · bank transfer');
    expect(invoiceReasonLabel({ kind: 'stripe', reason: 'renewal' })).toBe('Renewal');
    expect(invoiceReasonLabel({ kind: 'bank', reason: 'bank' })).toBe('Bank transfer');
    expect(invoiceReasonLabel({ kind: 'stripe' })).toBe('Card payment');
    expect(invoiceReasonLabel({ kind: 'bank' })).toBe('Bank transfer');
  });
  it('a bank invoice records first payment / renewal, plan, term, coupon month and discount', () => {
    const q = quote(destacado, DEFAULT_PREPAY.find((t) => t.months === 6), 'FUNDADOR', { ...DEFAULT_FOUNDING, used: 0 });
    const sub = { plan_code: 'destacado', term_months: 6, coupon_code: 'FUNDADOR', quote: q };
    expect(bankInvoiceDetail(sub, 1, 199.5, 399)).toEqual({ reason: 'first', plan_code: 'destacado', term_months: 6, coupon_code: 'FUNDADOR', discount_usd: 199.5 });
    expect(bankInvoiceDetail(sub, 4, 359.1, 399)).toEqual({ reason: 'renewal', plan_code: 'destacado', term_months: 6, coupon_code: null, discount_usd: 39.9 });
    expect(bankInvoiceDetail({ ...sub, quote: null, coupon_code: null }, 2, 399, 399).discount_usd).toBeNull();
  });
});

describe('account emails shown in the admin (owner 2026-12-08)', () => {
  it('hides our own placeholder logins, keeps real addresses', async () => {
    const { shownAccountEmail } = await import('../lib/devpackAdmin.js');
    expect(shownAccountEmail('omar+tl-idesa@airosofts.com')).toBe(null);
    expect(shownAccountEmail('OMAR+devpack-staging@Airosofts.com')).toBe(null);
    expect(shownAccountEmail('ventas@idesa.com.py')).toBe('ventas@idesa.com.py');
    expect(shownAccountEmail('')).toBe(null);
    expect(shownAccountEmail(null)).toBe(null);
  });
});

// Payment label: imported (Tu Lugar) developers are Free (owner 2026-12-08)
import { paymentLabel, isImportedDeveloper } from '../lib/devpackAdmin.js';
it('paymentLabel: Free for imported developers, else bank / card', () => {
  const sub = { payment_method: 'bank' };
  expect(paymentLabel(sub, { review_note: 'Imported from Tu Lugar (not claimed yet)' })).toBe('Free');
  expect(paymentLabel(sub, { review_note: 'Imported from public developer pages (not claimed yet)' })).toBe('Free');
  expect(paymentLabel(sub, { review_note: 'Importado de Tu Lugar para pruebas (sandbox)' })).toBe('Free');
  expect(paymentLabel(sub, { review_note: null })).toBe('Bank transfer');
  expect(paymentLabel({ payment_method: 'card' }, {})).toBe('Card');
  expect(paymentLabel({ payment_method: 'card' }, {}, { long: true })).toBe('Card (Stripe)');
  expect(paymentLabel(null, {})).toBe('—');
  expect(isImportedDeveloper({ review_note: 'Logo blurry' })).toBe(false);
});
