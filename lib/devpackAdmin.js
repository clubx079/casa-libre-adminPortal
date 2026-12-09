// Developer Packages, Stage 1 — the admin's pure rules (no I/O, unit-tested in
// test/devpackAdmin.test.js): review decisions → status patches, which units go active,
// bank-invoice numbering and amounts, "mark paid" effects, config validation, and the
// Spanish email / WhatsApp texts sent after each decision. Business rules shared with the
// website live in lib/devpackCore.js (a verbatim copy of the website's lib/devpack/core.js).
import { unitAdminStatus, amountForMonth, paidPatch, addMonths, normalizeConfig, MODES } from './devpackCore.js';

// A developer's login email as the admin shows it: our own placeholder logins (the imported Tu Lugar
// developers' omar+tl-…@airosofts.com, test accounts) are never shown — only real addresses (owner 2026-12-08).
export const shownAccountEmail = (e) => {
  const v = String(e || '').trim();
  return v && !/@airosofts\.com$/i.test(v) ? v : null;
};

const iso = (t) => new Date(typeof t === 'number' ? t : Date.parse(t)).toISOString();
const clean = (s, max = 1000) => {
  const v = String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
  return v || null;
};

// ── review decisions ──────────────────────────────────────────────────────────────────────────
// from = statuses the action may be taken from; to = the new status; wa = WhatsApp template
// (null = email only); vars = the template's body variables in order.
export const DEV_ACTIONS = {
  approve: { to: 'approved', from: ['pending', 'needs_changes', 'rejected'], wa: 'cl_dev_aprobado' },
  changes: { to: 'needs_changes', from: ['pending', 'needs_changes'], wa: 'cl_dev_cambios' },
  reject: { to: 'rejected', from: ['pending', 'needs_changes'], wa: 'cl_dev_rechazado' },
  suspend: { to: 'suspended', from: ['approved', 'pending', 'needs_changes'], wa: null },
  unsuspend: { to: 'approved', from: ['suspended'], wa: 'cl_dev_aprobado' },
};
export const PROJECT_ACTIONS = {
  approve: { to: 'approved', from: ['pending_review', 'draft', 'rejected', 'suspended'], wa: 'cl_proyecto_aprobado' },
  // "ask for changes" → back to draft with the note; the developer edits and re-submits
  changes: { to: 'draft', from: ['pending_review'], wa: 'cl_proyecto_cambios' },
  reject: { to: 'rejected', from: ['pending_review', 'draft'], wa: null },
  suspend: { to: 'suspended', from: ['approved'], wa: null },
};
export const WA_TEMPLATE_VARS = {
  cl_dev_aprobado: ['name', 'brand'],
  cl_dev_cambios: ['name', 'brand', 'note'],
  cl_dev_rechazado: ['name', 'brand'],
  cl_proyecto_aprobado: ['name', 'project'],
  cl_proyecto_cambios: ['name', 'project', 'note'],
};
export const WA_LANGUAGE = 'es_MX';

const actionsFor = (kind) => (kind === 'project' ? PROJECT_ACTIONS : DEV_ACTIONS);

// May this action be taken on a row with this status? → { ok } | { ok:false, error }
export function checkDecision(kind, status, action) {
  const a = actionsFor(kind)[action];
  if (!a) return { ok: false, error: 'unknown_action' };
  if (!a.from.includes(status)) return { ok: false, error: 'bad_status', status };
  return { ok: true };
}

// The PATCH for the developer / project row. Project approve sets published_at the first time.
export function decisionPatch(kind, row, action, { note, by, now = Date.now() } = {}) {
  const a = actionsFor(kind)[action];
  if (!a) throw new Error('unknown_action');
  const t = iso(now);
  const patch = { status: a.to, review_note: clean(note), reviewed_by: by || null, reviewed_at: t, updated_at: t };
  if (kind === 'project' && action === 'approve' && !row?.published_at) patch.published_at = t;
  return patch;
}

// ── an approved developer's edited company details (migration 040, owner 2026-12-07) ─────────
// The website keeps them in developers.pending_changes; the account stays approved (projects
// untouched) until the team approves (applied) or declines (note kept in changes_note).
// Same field list as the website's lib/devpack/profileChanges.js REVIEWED_FIELDS.
export const CHANGE_FIELDS = ['brand', 'legal_name', 'tax_id', 'founded_year', 'website', 'instagram', 'facebook', 'about'];
export const CHANGE_ACTIONS = ['approve_changes', 'decline_changes'];
const waitingChanges = (dev) => (dev?.pending_changes && typeof dev.pending_changes === 'object' ? dev.pending_changes : {});

export function checkChanges(dev) {
  if (!dev) return { ok: false, error: 'not_found' };
  if (dev.status === 'deleted') return { ok: false, error: 'developer_deleted' };
  if (!CHANGE_FIELDS.some((k) => k in waitingChanges(dev))) return { ok: false, error: 'no_changes' };
  return { ok: true };
}

// The developers PATCH for approve_changes / decline_changes. Never touches status or slug.
export function changesPatch(dev, action, { note, by, now = Date.now() } = {}) {
  const t = iso(now);
  const base = { pending_changes: null, changes_submitted_at: null, reviewed_by: by || null, reviewed_at: t, updated_at: t };
  if (action === 'decline_changes') return { ...base, changes_note: clean(note, 600) };
  if (action !== 'approve_changes') throw new Error('unknown_action');
  const ch = waitingChanges(dev);
  const apply = Object.fromEntries(CHANGE_FIELDS.filter((k) => k in ch).map((k) => [k, ch[k] ?? null]));
  return { ...apply, ...base, changes_note: null };
}

// current → proposed, one row per changed field
export function changeRows(dev) {
  const ch = waitingChanges(dev);
  return CHANGE_FIELDS.filter((k) => k in ch).map((k) => ({ field: k, from: dev[k] ?? null, to: ch[k] ?? null }));
}

// Units of these projects → which project ids get admin_status 'active' and which 'inactive'
// (sold units are never touched: the PATCH filters unit_availability=neq.sold).
// projects: [{ id, status, paused_at? }]; developerStatus: the developer's status after the decision.
// A paused project (plan limit, or the account was deleted — migration 039) keeps its units off.
export function unitStatusGroups(projects, developerStatus) {
  const out = { active: [], inactive: [] };
  for (const p of projects || []) {
    const s = p.paused_at ? 'inactive' : unitAdminStatus({ projectStatus: p.status, developerStatus, availability: 'available' });
    out[s].push(p.id);
  }
  return out;
}

// ── bank invoices ─────────────────────────────────────────────────────────────────────────────
// CL-DEV-<year>-0001, sequential per country DB (numbers = existing dev_invoices.number values).
export function nextInvoiceNumber(numbers, now = Date.now()) {
  const year = new Date(now).getUTCFullYear();
  const re = new RegExp(`^CL-DEV-${year}-(\\d+)$`);
  let max = 0;
  for (const n of numbers || []) {
    const m = re.exec(String(n || ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `CL-DEV-${year}-${String(max + 1).padStart(4, '0')}`;
}

export const OPEN_SUB = ['incomplete', 'active', 'past_due', 'canceling'];

// The amount of the next bank invoice for this subscription: month n = paid invoices + 1.
// An upgrade invoice (reason 'upgrade', migration 039) is a one-off difference, not a month.
// → { ok, amount, month } | { ok:false, error }
export function nextBankInvoice(sub, invoices) {
  if (!sub) return { ok: false, error: 'no_subscription' };
  if (!OPEN_SUB.includes(sub.status)) return { ok: false, error: 'subscription_closed' };
  const mine = (invoices || []).filter((i) => i.subscription_id === sub.id && i.reason !== 'upgrade');
  if (mine.some((i) => i.kind === 'bank' && i.status === 'open')) return { ok: false, error: 'open_invoice_exists' };
  const month = mine.filter((i) => i.status === 'paid').length + 1;
  const amount = amountForMonth(sub.quote, month);
  if (amount == null || !(Number(amount) > 0)) return { ok: false, error: 'no_quote' };
  return { ok: true, amount: Number(amount), month };
}

// "Mark paid" on a bank invoice → the patches for the invoice, the subscription and (on the first
// activation with the FUNDADOR coupon) the developer. The paid period starts where the last one
// ended (or now) and lasts one month.
export function paidEffects(sub, invoice, founding, { now = Date.now() } = {}) {
  const start = new Date(sub.current_period_end ? Date.parse(sub.current_period_end) : now);
  const end = addMonths(start, 1);
  // core ms() reads numbers as NaN (Date.parse(number)), so core gets a Date, never a number
  const subPatch = paidPatch(sub, { periodStart: start, periodEnd: end }, new Date(now));
  const invoicePatch = { status: 'paid', paid_at: iso(now), period_start: start.toISOString(), period_end: end.toISOString() };
  const first = !sub.commitment_end;
  const code = String(founding?.code || '').toUpperCase();
  const isFounding = first && !!code && String(sub.coupon_code || '').toUpperCase() === code;
  const developerPatch = isFounding
    ? { founding: true, founding_until: addMonths(start, Number(founding.badgeMonths) || 12).toISOString(), updated_at: iso(now) }
    : null;
  return { subPatch, invoicePatch, developerPatch, period: { start: start.toISOString(), end: end.toISOString() }, first };
}

// What a bank invoice for month n is for (migration 039 columns): first payment or renewal, the
// plan, term, the coupon when that month is a coupon month, and the discount off the list price.
export function bankInvoiceDetail(sub, month, amount, listPrice) {
  const kind = sub?.quote?.schedule?.[month - 1]?.kind || null;
  const list = Number(listPrice);
  const discount = Number.isFinite(list) && list > Number(amount) ? Math.round((list - Number(amount)) * 100) / 100 : null;
  return {
    reason: month === 1 ? 'first' : 'renewal',
    plan_code: sub?.plan_code || null,
    term_months: Number(sub?.term_months) || null,
    coupon_code: kind === 'coupon' ? sub?.coupon_code || null : null,
    discount_usd: discount,
  };
}

// ── upgrade paid by bank transfer (owner 2026-12-07) ──────────────────────────────────────────
// The website creates an open bank invoice with reason 'upgrade' and plan_code = the new plan.
// When the team marks it paid: the plan changes now (previous_plan_code = the old one, a pending
// downgrade is dropped), the price quote is scaled to the new list price (same term / coupon
// discounts, so later bank invoices charge the new plan), the commitment runs at least the new
// plan's minimum from today, and projects paused for the plan limit come back (oldest paused
// first) up to the new plan's maxProjects. The paid period itself does not move.
// projects: the developer's [{ id, status, paused_at, paused_reason, created_at }]
export function scaleQuote(q, fromPrice, plan) {
  if (!q || !Array.isArray(q.schedule) || !q.schedule.length) return q || null;
  const from = Number(fromPrice);
  const to = Number(plan?.priceUsd);
  if (!(from > 0) || !(to > 0)) return q;
  const k = to / from;
  const c = (n) => (n == null ? n : Math.round(Number(n) * k * 100) / 100);
  const schedule = q.schedule.map((r) => ({ ...r, amount: c(r.amount) }));
  return {
    ...q, ...(q.plan && typeof q.plan === 'object' ? { plan } : {}), list: to, schedule,
    today: schedule[0].amount, total: Math.round(schedule.reduce((s, r) => s + r.amount, 0) * 100) / 100,
    termPrice: c(q.termPrice), couponPrice: c(q.couponPrice), upgradedFrom: q.upgradedFrom || null,
  };
}

export function upgradeEffects(sub, invoice, cfg, projects = [], { now = Date.now() } = {}) {
  const plans = cfg?.plans || [];
  const plan = plans.find((p) => p.code === invoice?.plan_code) || null;
  if (!plan) return { ok: false, error: 'unknown_plan' };
  const old = plans.find((p) => p.code === sub?.plan_code) || null;
  const t = iso(now);
  const minEnd = addMonths(new Date(now), Math.max(1, Number(plan.minMonths) || 1));
  const curEnd = sub?.commitment_end ? Date.parse(sub.commitment_end) : 0;
  const subPatch = {
    plan_code: plan.code, previous_plan_code: sub?.plan_code || null, plan_changed_at: t,
    pending_plan_code: null, pending_change_at: null, updated_at: t,
  };
  if (sub?.quote && old) subPatch.quote = { ...scaleQuote(sub.quote, old.priceUsd, plan), upgradedFrom: old.code };
  if (sub?.commitment_end && minEnd.getTime() > curEnd) subPatch.commitment_end = minEnd.toISOString();
  const counting = (projects || []).filter((p) => p.status !== 'rejected' && !p.paused_at).length;
  const free = Math.max(0, (Number(plan.maxProjects) || 0) - counting);
  const paused = (projects || [])
    .filter((p) => p.paused_at && p.paused_reason === 'plan_limit' && p.status !== 'rejected')
    .sort((a, b) => String(a.paused_at).localeCompare(String(b.paused_at)) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
  const unpause = paused.slice(0, free).map((p) => p.id);
  return {
    ok: true, plan, previous: old, subPatch, unpause, stillPaused: paused.length - unpause.length,
    invoicePatch: { status: 'paid', paid_at: t },
  };
}

// ── delete a developer account (owner 2026-12-07) ─────────────────────────────────────────────
// Soft delete: developers.status = 'deleted' (migration 039). Any open plan is cancelled at once
// (no automatic refund), payments stay on record, projects + units come off the site, and the
// person can sign up again from scratch.
//
// Step 1 — what has to happen first: an open subscription must be cancelled on the website
// (Stripe) before anything else changes. subs = the developer's dev_subscriptions.
export function deletePlan(dev, subs = []) {
  if (!dev) return { ok: false, error: 'not_found' };
  if (dev.status === 'deleted') return { ok: false, error: 'already_deleted' };
  const open = (subs || []).filter((s) => OPEN_SUB.includes(s.status));
  const card = open.filter((s) => s.payment_method !== 'bank' && s.stripe_subscription_id);
  return { ok: true, open: open.map((s) => s.id), needsSite: open.length > 0, cardOpen: card.length > 0 };
}

// Step 2 — after the website's answer to POST /api/devpack/admin/cancel-subscription: go on or stop.
// A card subscription that the website could not cancel may still charge → stop, change nothing.
// Bank transfer (or no Stripe subscription): the admin closes the row itself.
// site = { ok, canceled, subscriptionId, error, status } | null
export function cancelGate(plan, site) {
  if (!plan?.needsSite) return { proceed: true, via: 'none' };
  if (site?.ok) return { proceed: true, via: 'website' };
  if (plan.cardOpen) return { proceed: false, error: 'cancel_failed', detail: String(site?.error || (site?.status ? `HTTP ${site.status}` : 'no answer')).slice(0, 200) };
  return { proceed: true, via: 'admin' };
}

// Step 3 — the patches.
export function deletePatch({ note, by, now = Date.now() } = {}) {
  const t = iso(now);
  return { status: 'deleted', deleted_at: t, deleted_by: by || null, review_note: clean(note), reviewed_by: by || null, reviewed_at: t, updated_at: t };
}
export function cancelSubPatch(now = Date.now()) {
  const t = iso(now);
  return { status: 'canceled', canceled_at: t, cancel_at_period_end: false, updated_at: t };
}

// ── approval-needed email list (dev_package_config.notify_emails, migration 039) ─────────────
export const MAX_NOTIFY_EMAILS = 20;
// input: an array or text (one per line / commas) → { ok, emails } | { ok:false, error, invalid }
export function validateNotifyEmails(input) {
  const list = typeof input === 'string' ? input.split(/[\s,;]+/) : Array.isArray(input) ? input : null;
  if (!list) return { ok: false, error: 'invalid', invalid: [] };
  const emails = [...new Set(list.map((e) => String(e ?? '').trim().toLowerCase()).filter(Boolean))];
  const invalid = emails.filter((e) => e.length > 200 || !EMAIL.test(e));
  if (invalid.length) return { ok: false, error: 'invalid', invalid };
  if (emails.length > MAX_NOTIFY_EMAILS) return { ok: false, error: 'too_many', invalid: [] };
  return { ok: true, emails };
}

// ── invoice labels ────────────────────────────────────────────────────────────────────────────
export const INVOICE_REASON = { first: 'First payment', renewal: 'Renewal', upgrade: 'Upgrade', bank: 'Bank transfer', prorate: 'Upgrade' };
// What an invoice was for, in English for the admin (falls back for invoices from before 039).
export function invoiceReasonLabel(inv = {}) {
  const r = INVOICE_REASON[inv.reason] || (inv.reason ? String(inv.reason) : null);
  const via = inv.kind === 'bank' && inv.reason !== 'bank' ? 'bank transfer' : null;
  if (r) return [r, via].filter(Boolean).join(' · ');
  return inv.kind === 'bank' ? 'Bank transfer' : 'Card payment';
}

// ── config (Plans & coupons page) ─────────────────────────────────────────────────────────────
const PLAN_NUMS = ['priceUsd', 'minMonths', 'maxProjects', 'maxUnits', 'maxWhatsapp', 'zones', 'nearbyKm'];
const PLAN_BOOLS = ['logoPin', 'nearbyBox', 'active', 'comingSoon'];
const FOUNDING_NUMS = ['pct', 'months', 'minTerm', 'perCountry', 'badgeMonths'];
export const MAX_COUPON_MONTHS = 6;   // the coupon fits inside the first up-front charge
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function numberIn(v, { min = 0, max = Infinity, int = false } = {}) {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  if (int && !Number.isInteger(n)) return null;
  return n;
}

// Body of PUT /api/developers/config → { ok, row } (the dev_package_config columns to save)
// | { ok:false, errors: ['plans.proyecto.priceUsd', …] }. current = the stored row (plans not in
// the input keep their stored values; plan codes can't be added or removed here).
export function validateConfig(input = {}, current = {}) {
  const errors = [];
  const cur = normalizeConfig(current && Object.keys(current).length ? current : null);
  const mode = input.mode ?? cur.mode;
  if (!MODES.includes(mode)) errors.push('mode');

  let allow = input.allowEmails ?? input.allow_emails ?? cur.allowEmails;
  if (typeof allow === 'string') allow = allow.split(/[\s,;]+/);
  allow = [...new Set((Array.isArray(allow) ? allow : []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  if (allow.some((e) => !EMAIL.test(e))) errors.push('allowEmails');

  const inPlans = Array.isArray(input.plans) ? input.plans : [];
  const plans = cur.plans.map((p) => {
    const given = inPlans.find((x) => x?.code === p.code) || {};
    const out = { ...p };
    for (const k of PLAN_NUMS) {
      if (given[k] === undefined) continue;
      const n = numberIn(given[k], { min: k === 'minMonths' ? 1 : 0, int: k !== 'priceUsd' && k !== 'nearbyKm' });
      if (n == null) errors.push(`plans.${p.code}.${k}`); else out[k] = n;
    }
    for (const k of PLAN_BOOLS) {
      if (given[k] === undefined) continue;
      if (typeof given[k] !== 'boolean') errors.push(`plans.${p.code}.${k}`); else out[k] = given[k];
    }
    if (given.name !== undefined) {
      const name = String(given.name || '').trim().slice(0, 40);
      if (!name) errors.push(`plans.${p.code}.name`); else out.name = name;
    }
    return out;
  });
  for (const x of inPlans) if (!cur.plans.some((p) => p.code === x?.code)) errors.push(`plans.${x?.code}`);

  const prepayIn = input.prepay && typeof input.prepay === 'object' ? input.prepay : {};
  const pctOf = (m) => {
    if (Array.isArray(prepayIn)) return prepayIn.find((t) => Number(t?.months) === m)?.pct;
    return prepayIn[m] ?? prepayIn[String(m)];
  };
  const prepay = [1, 6, 12].map((m) => {
    const stored = cur.prepay.find((t) => t.months === m)?.pct ?? 0;
    if (m === 1) return { months: 1, pct: 0 };
    const v = pctOf(m);
    if (v === undefined) return { months: m, pct: stored };
    const n = numberIn(v, { min: 0, max: 100 });
    if (n == null) errors.push(`prepay.${m}`);
    return { months: m, pct: n ?? stored };
  });

  const fIn = input.founding && typeof input.founding === 'object' ? input.founding : {};
  const founding = { ...cur.founding };
  if (fIn.code !== undefined) {
    const code = String(fIn.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) errors.push('founding.code'); else founding.code = code;
  }
  for (const k of FOUNDING_NUMS) {
    if (fIn[k] === undefined) continue;
    const n = numberIn(fIn[k], k === 'pct' ? { min: 0, max: 100 } : { min: 0, int: true });
    if (n == null) errors.push(`founding.${k}`); else founding[k] = n;
  }
  // A 6 / 12-month term is charged up front and the coupon is taken off that first charge only,
  // so the coupon can't run longer than the shortest up-front term (6 months).
  if (!errors.includes('founding.months') && Number(founding.months) > MAX_COUPON_MONTHS) errors.push('founding.months');
  if (fIn.active !== undefined) {
    if (typeof fIn.active !== 'boolean') errors.push('founding.active'); else founding.active = fIn.active;
  }
  delete founding.used;

  if (errors.length) return { ok: false, errors };
  return { ok: true, row: { mode, allow_emails: allow, plans, prepay, founding } };
}

// FUNDADOR spots left in a country (never below 0).
export const foundingLeft = (perCountry, used) => Math.max(0, (Number(perCountry) || 0) - (Number(used) || 0));

// ── messages ──────────────────────────────────────────────────────────────────────────────────
// Spanish email (template fields for lib/emailTemplateRender.js renderTemplate) + WhatsApp
// variables for a decision. Always "Casa-Libre" with the hyphen; never an unsubscribe line.
// ctx: { name, brand, project, note, panelUrl, projectUrl }
export function decisionMessage(kind, action, ctx = {}) {
  const name = String(ctx.name || '').trim().split(/\s+/)[0] || 'Hola';
  const brand = String(ctx.brand || '').trim() || 'tu empresa';
  const project = String(ctx.project || '').trim() || 'tu proyecto';
  const note = clean(ctx.note, 600);
  const panel = ctx.panelUrl || '';
  const noteBlock = note ? `\n\n**Nota del equipo:** ${note.replace(/\n+/g, ' ')}` : '';
  const hi = name === 'Hola' ? 'Hola,' : `Hola ${name},`;
  let tpl;
  if (kind === 'developer') {
    if (action === 'approve_changes') {
      tpl = {
        subject: `${brand}: aprobamos los cambios de tus datos`,
        heading: 'Tus cambios están aprobados',
        body: `${hi}\n\nRevisamos y aprobamos los cambios de los datos de **${brand}** en Casa-Libre. Ya se ven en tu perfil y en tus proyectos.${noteBlock}`,
        button_label: 'Ir a mi panel', button_url: panel,
      };
    } else if (action === 'decline_changes') {
      tpl = {
        subject: `${brand}: no pudimos aprobar los cambios de tus datos`,
        heading: 'No pudimos aprobar tus cambios',
        body: `${hi}\n\nRevisamos los cambios de los datos de **${brand}** y por ahora no podemos aprobarlos.${noteBlock}\n\nTu cuenta y tus proyectos siguen publicados con los datos de antes. Si quieres, corrige los datos y envíalos de nuevo desde tu panel.`,
        button_label: 'Ir a mi panel', button_url: panel,
      };
    } else if (action === 'unsuspend') {
      tpl = {
        subject: `${brand} está activa de nuevo en Casa-Libre`,
        heading: 'Tu cuenta de desarrollador está activa de nuevo',
        body: `${hi}\n\nReactivamos la cuenta de desarrollador de **${brand}** en Casa-Libre. Tus proyectos aprobados y sus unidades vuelven a mostrarse en el sitio.${noteBlock}`,
        button_label: 'Ir a mi panel', button_url: panel,
      };
    } else if (action === 'approve') {
      // owner order: approved → choose and pay the plan → create projects
      tpl = {
        subject: `${brand} ya está aprobada en Casa-Libre`,
        heading: 'Tu cuenta de desarrollador está aprobada',
        body: `${hi}\n\nRevisamos los datos de **${brand}** y la cuenta de desarrollador ya está aprobada en Casa-Libre.\n\nEl siguiente paso: elige tu plan en tu panel. Con el plan activo puedes cargar tus proyectos y sus unidades; cada proyecto pasa por una revisión corta del equipo antes de publicarse.${noteBlock}`,
        button_label: 'Elegir mi plan', button_url: ctx.planUrl || panel,
      };
    } else if (action === 'changes') {
      tpl = {
        subject: `${brand}: necesitamos un cambio para aprobar tu cuenta`,
        heading: 'Falta un detalle para aprobar tu cuenta',
        body: `${hi}\n\nRevisamos los datos de **${brand}** y necesitamos un cambio antes de aprobar la cuenta de desarrollador en Casa-Libre.${noteBlock || '\n\nEn tu panel vas a ver qué revisar.'}\n\nCuando lo corrijas, envíalo de nuevo desde tu panel y lo revisamos.`,
        button_label: 'Corregir mis datos', button_url: panel,
      };
    } else if (action === 'delete') {
      const planLine = ctx.planCanceled
        ? '\n\nTu plan quedó cancelado hoy: no habrá más cobros. Los pagos ya hechos no se reembolsan automáticamente.'
        : '';
      tpl = {
        subject: `${brand}: eliminamos tu cuenta de desarrollador`,
        heading: 'Tu cuenta de desarrollador fue eliminada',
        body: `${hi}\n\nEliminamos la cuenta de desarrollador de **${brand}** en Casa-Libre. Tus proyectos y sus unidades ya no se muestran en el sitio ni en la app.${planLine}${noteBlock}\n\nTu historial de pagos queda guardado. Si quieres volver, puedes crear una cuenta de desarrollador nueva desde tu cuenta de Casa-Libre.\n\nSi crees que es un error, responde a este email y lo vemos juntos.`,
        button_label: '', button_url: '',
      };
    } else if (action === 'reject') {
      tpl = {
        subject: `${brand}: tu solicitud de cuenta de desarrollador`,
        heading: 'No pudimos aprobar tu cuenta de desarrollador',
        body: `${hi}\n\nRevisamos la solicitud de **${brand}** y por ahora no podemos aprobar la cuenta de desarrollador en Casa-Libre.${noteBlock}\n\nSi crees que es un error, responde a este email y lo vemos juntos.`,
        button_label: '', button_url: '',
      };
    } else {
      tpl = {
        subject: `${brand}: tu cuenta de desarrollador está suspendida`,
        heading: 'Tu cuenta de desarrollador está suspendida',
        body: `${hi}\n\nSuspendimos la cuenta de desarrollador de **${brand}** en Casa-Libre. Mientras esté suspendida, tus proyectos y unidades no se muestran en el sitio.${noteBlock}\n\nResponde a este email para resolverlo y reactivar la cuenta.`,
        button_label: '', button_url: '',
      };
    }
  } else if (action === 'approve' && ctx.from === 'suspended') {
    // a suspended project approved again = reactivated
    tpl = {
      subject: `${project} está publicado de nuevo en Casa-Libre`,
      heading: 'Tu proyecto está publicado de nuevo',
      body: `${hi}\n\nReactivamos **${project}**: el proyecto y sus unidades vuelven a verse en Casa-Libre, en la web y en la app para iPhone y Android.${noteBlock}\n\nLas consultas llegan directo a tu WhatsApp de ventas.`,
      button_label: ctx.projectUrl ? 'Ver mi proyecto' : 'Ir a mi panel', button_url: ctx.projectUrl || panel,
    };
  } else if (action === 'approve') {
    tpl = {
      subject: `${project} ya está publicado en Casa-Libre`,
      heading: 'Tu proyecto está publicado',
      body: `${hi}\n\nAprobamos **${project}**: el proyecto y sus unidades ya se ven en Casa-Libre, en la web y en la app para iPhone y Android.${noteBlock}\n\nLas consultas llegan directo a tu WhatsApp de ventas.`,
      button_label: ctx.projectUrl ? 'Ver mi proyecto' : 'Ir a mi panel', button_url: ctx.projectUrl || panel,
    };
  } else if (action === 'changes') {
    tpl = {
      subject: `${project}: necesitamos un cambio antes de publicarlo`,
      heading: 'Falta un detalle para publicar tu proyecto',
      body: `${hi}\n\nRevisamos **${project}** y necesitamos un cambio antes de publicarlo en Casa-Libre.${noteBlock || '\n\nEn tu panel vas a ver qué revisar.'}\n\nEl proyecto volvió a borrador: corrígelo y envíalo de nuevo a revisión desde tu panel.`,
      button_label: 'Editar el proyecto', button_url: panel,
    };
  } else if (action === 'reject') {
    tpl = {
      subject: `${project}: no pudimos publicarlo`,
      heading: 'No pudimos publicar tu proyecto',
      body: `${hi}\n\nRevisamos **${project}** y no podemos publicarlo en Casa-Libre.${noteBlock}\n\nSi crees que es un error, responde a este email y lo vemos juntos.`,
      button_label: '', button_url: '',
    };
  } else {
    tpl = {
      subject: `${project}: el proyecto está pausado`,
      heading: 'Tu proyecto está pausado',
      body: `${hi}\n\nPausamos **${project}** en Casa-Libre: el proyecto y sus unidades no se muestran en el sitio por ahora.${noteBlock}\n\nResponde a este email para resolverlo.`,
      button_label: '', button_url: '',
    };
  }
  const a = actionsFor(kind)[action];
  const template = a?.wa || null;
  const values = { name, brand, project, note: note ? note.replace(/\s+/g, ' ').slice(0, 200) : 'revisa los detalles en tu panel de Casa-Libre' };
  const waVars = template ? WA_TEMPLATE_VARS[template].map((k) => values[k]) : null;
  return { tpl, whatsapp: template ? { template, body: waVars } : null };
}

// Bank-transfer invoice email. ctx: { name, brand, number, amount, dueAt, planName, bankDetails, note, panelUrl }
export function invoiceMessage(ctx = {}) {
  const name = String(ctx.name || '').trim().split(/\s+/)[0];
  const amount = `US$${Number(ctx.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const due = ctx.dueAt ? new Date(ctx.dueAt).toISOString().slice(0, 10).split('-').reverse().join('/') : '';
  const bank = String(ctx.bankDetails || '').trim() || 'Los datos bancarios para la transferencia te los enviamos por separado (responde a este email si no los recibiste).';
  const note = clean(ctx.note, 600);
  return {
    subject: `Factura ${ctx.number} de Casa-Libre: ${amount}`,
    heading: `Factura ${ctx.number}`,
    body: `${name ? `Hola ${name},` : 'Hola,'}\n\nTe enviamos la factura de tu plan ${ctx.planName ? `**${ctx.planName}** ` : ''}de Casa-Libre para **${ctx.brand || 'tu empresa'}**.\n\n**Importe:** ${amount}${due ? `\n**Vence:** ${due}` : ''}\n**Referencia:** ${ctx.number}\n\n## Datos para la transferencia\n\n${bank}${note ? `\n\n**Nota:** ${note}` : ''}\n\nIndica la referencia ${ctx.number} en la transferencia. Cuando la recibamos, activamos el período y te avisamos.`,
    button_label: ctx.panelUrl ? 'Ver mis pagos' : '', button_url: ctx.panelUrl || '',
  };
}

// Upgrade paid by bank transfer → the plan changed. ctx: { name, brand, planName, previousPlanName,
// number, amount, unpaused: [project names], stillPaused, panelUrl }
export function planChangeMessage(ctx = {}) {
  const name = String(ctx.name || '').trim().split(/\s+/)[0];
  const brand = String(ctx.brand || '').trim() || 'tu empresa';
  const plan = String(ctx.planName || '').trim() || 'nuevo';
  const amount = ctx.amount != null ? `US$${Number(ctx.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '';
  const back = (ctx.unpaused || []).filter(Boolean);
  const backLine = back.length ? `\n\nEstos proyectos vuelven a mostrarse en el sitio: ${back.map((p) => `**${p}**`).join(', ')}.` : '';
  const stillLine = Number(ctx.stillPaused) > 0 ? `\n\n${ctx.stillPaused === 1 ? 'Un proyecto sigue pausado' : `${ctx.stillPaused} proyectos siguen pausados`} porque superan el límite del plan. Puedes elegir cuáles se muestran desde tu panel.` : '';
  return {
    subject: `${brand}: tu plan ahora es ${plan}`,
    heading: `Tu plan ahora es ${plan}`,
    body: `${name ? `Hola ${name},` : 'Hola,'}\n\nRecibimos tu transferencia${ctx.number ? ` (factura ${ctx.number}${amount ? `, ${amount}` : ''})` : ''} y el plan de **${brand}** en Casa-Libre ya es **${plan}**${ctx.previousPlanName ? ` (antes: ${ctx.previousPlanName})` : ''}. El cambio rige desde hoy.${backLine}${stillLine}`,
    button_label: ctx.panelUrl ? 'Ir a mi panel' : '', button_url: ctx.panelUrl || '',
  };
}

// ── labels for the admin screens ─────────────────────────────────────────────────────────────
export const COUNTRY_CODES = ['py', 'bo', 'uy', 've', 'sv'];
export const COUNTRY_NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
export const STAGE_LABEL = { preventa: 'Presale', construccion: 'Under construction', entrega_inmediata: 'Ready' };
// [Pill tone, label]
export const DEV_STATUS = { pending: ['warning', 'Pending'], needs_changes: ['info', 'Needs changes'], approved: ['success', 'Approved'], suspended: ['danger', 'Suspended'], rejected: ['neutral', 'Rejected'], deleted: ['neutral', 'Deleted'] };
export const PROJECT_STATUS = { pending_review: ['warning', 'Pending review'], draft: ['info', 'Draft'], approved: ['success', 'Live'], rejected: ['neutral', 'Rejected'], suspended: ['danger', 'Suspended'] };
export const SUB_STATUS = { incomplete: ['warning', 'Unpaid'], active: ['success', 'Active'], past_due: ['warning', 'Past due'], canceling: ['info', 'Canceling'], canceled: ['neutral', 'Canceled'] };
// projects.paused_at (migration 039): off the site, never deleted. null when not paused.
const PAUSE_REASON = { plan_limit: 'plan limit', account_deleted: 'account deleted', developer_deleted: 'account deleted' };
// Deleted by the developer from My projects (website lib/devpack/projectTrash.js, owner 2026-12-08):
// paused_reason 'deleted'. Off the site with its units, not counted on the plan, nothing erased —
// the developer can recover it.
export const isDevDeletedProject = (p) => !!(p?.paused_at && p.paused_reason === 'deleted');
export const pausedTone = (p) => (isDevDeletedProject(p) ? 'danger' : 'warning');
export const pausedLabel = (p) => (isDevDeletedProject(p) ? 'Deleted by developer' : p?.paused_at ? `Paused${PAUSE_REASON[p.paused_reason] || p.paused_reason ? ` (${PAUSE_REASON[p.paused_reason] || p.paused_reason})` : ''}` : null);
export const INVOICE_STATUS = { open: ['info', 'Open'], paid: ['success', 'Paid'], void: ['neutral', 'Void'], failed: ['danger', 'Failed'] };
export const fmtUsd = (n) => (n == null || n === '' ? '—' : `US$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const CURRENCY_SIGN = { PYG: '₲', BOB: 'Bs ', VES: 'Bs. ', USD: 'US$' };
export const fmtMoney = (currency, n) => (n == null || n === '' ? '—' : `${CURRENCY_SIGN[currency] ?? (currency ? `${currency} ` : '')}${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
// A photos / renders jsonb item → its url (strings or { url }).
export const mediaUrl = (x) => (typeof x === 'string' ? x : x?.url || x?.src || null);

// Payment shown for a developer's subscription. Developers we imported ourselves (Tu Lugar; review_note
// "Imported from Tu Lugar…" live / "Importado de Tu Lugar…" sandbox) pay nothing → "Free" (owner 2026-12-08).
// + developers imported from public developer pages (review_note "Imported from public developer pages…", 2026-12-09).
export const isImportedDeveloper = (d) => /tu lugar|public developer pages/i.test(String(d?.review_note || '')) && /import/i.test(String(d?.review_note || ''));
export function paymentLabel(sub, dev, { long = false } = {}) {
  if (!sub) return '—';
  if (isImportedDeveloper(dev)) return 'Free';
  if (sub.payment_method === 'bank') return 'Bank transfer';
  return long ? 'Card (Stripe)' : 'Card';
}

// The developer's OWN contacts found on its website / official social pages (developers.outreach_contacts,
// migration 044, owner 2026-12-09): for the team to contact imported developers later. Never used by the
// system (no emails / WhatsApp go to them). → { emails, phones, whatsapp: [{ value, kind?, source_url? }],
// website, instagram, facebook, note, checked_at } with empty lists when nothing is stored.
const contactList = (v) => (Array.isArray(v) ? v : [])
  .map((x) => (typeof x === 'string' ? { value: x } : x))
  .filter((x) => x && typeof x.value === 'string' && x.value.trim())
  .map((x) => ({ value: x.value.trim(), kind: x.kind || null, source_url: typeof x.source_url === 'string' ? x.source_url : null }));
export function outreachContacts(dev) {
  const o = dev?.outreach_contacts && typeof dev.outreach_contacts === 'object' ? dev.outreach_contacts : {};
  return {
    emails: contactList(o.emails), phones: contactList(o.phones), whatsapp: contactList(o.whatsapp),
    website: o.website || dev?.website || null, instagram: o.instagram || null, facebook: o.facebook || null,
    note: o.note || null, checked_at: o.checked_at || null,
  };
}
// One-line summary for the accounts table: first email, first WhatsApp (else phone), how many more.
export function outreachSummary(dev) {
  const c = outreachContacts(dev);
  const email = c.emails[0]?.value || null;
  const phone = c.whatsapp[0]?.value || c.phones[0]?.value || null;
  const total = c.emails.length + c.phones.length + c.whatsapp.length;
  return { email, phone, phoneIsWhatsapp: !!c.whatsapp[0], more: Math.max(0, total - (email ? 1 : 0) - (phone ? 1 : 0)), none: total === 0 };
}

// Counts for the Developer accounts boxes: developers with an email / a phone or WhatsApp / both, the ones
// checked with nothing found, the ones not checked yet, and the unique email addresses and numbers across
// them (one address shared by 2 developers counts once).
export function outreachStats(devs = []) {
  const emails = new Set(); const numbers = new Set();
  let withEmail = 0; let withPhone = 0; let withBoth = 0; let none = 0; let unchecked = 0;
  for (const d of devs) {
    if (!d?.outreach_contacts) { unchecked++; continue; }
    const c = outreachContacts(d);
    const e = c.emails.length > 0; const p = c.phones.length + c.whatsapp.length > 0;
    c.emails.forEach((x) => emails.add(x.value.toLowerCase()));
    [...c.phones, ...c.whatsapp].forEach((x) => numbers.add(x.value.replace(/\D/g, '')));
    if (e) withEmail++;
    if (p) withPhone++;
    if (e && p) withBoth++;
    if (!e && !p) none++;
  }
  return { total: devs.length, withEmail, withPhone, withBoth, none, unchecked, uniqueEmails: emails.size, uniqueNumbers: numbers.size };
}
