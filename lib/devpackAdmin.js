// Developer Packages, Stage 1 — the admin's pure rules (no I/O, unit-tested in
// test/devpackAdmin.test.js): review decisions → status patches, which units go active,
// bank-invoice numbering and amounts, "mark paid" effects, config validation, and the
// Spanish email / WhatsApp texts sent after each decision. Business rules shared with the
// website live in lib/devpackCore.js (a verbatim copy of the website's lib/devpack/core.js).
import { unitAdminStatus, amountForMonth, paidPatch, addMonths, normalizeConfig, MODES } from './devpackCore.js';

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

// Units of these projects → which project ids get admin_status 'active' and which 'inactive'
// (sold units are never touched: the PATCH filters unit_availability=neq.sold).
// projects: [{ id, status }]; developerStatus: the developer's status after the decision.
export function unitStatusGroups(projects, developerStatus) {
  const out = { active: [], inactive: [] };
  for (const p of projects || []) {
    const s = unitAdminStatus({ projectStatus: p.status, developerStatus, availability: 'available' });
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
// → { ok, amount, month } | { ok:false, error }
export function nextBankInvoice(sub, invoices) {
  if (!sub) return { ok: false, error: 'no_subscription' };
  if (!OPEN_SUB.includes(sub.status)) return { ok: false, error: 'subscription_closed' };
  const mine = (invoices || []).filter((i) => i.subscription_id === sub.id);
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

// ── config (Plans & coupons page) ─────────────────────────────────────────────────────────────
const PLAN_NUMS = ['priceUsd', 'minMonths', 'maxProjects', 'maxUnits', 'maxWhatsapp', 'zones', 'nearbyKm'];
const PLAN_BOOLS = ['logoPin', 'nearbyBox', 'active', 'comingSoon'];
const FOUNDING_NUMS = ['pct', 'months', 'minTerm', 'perCountry', 'badgeMonths'];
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
    if (action === 'approve' || action === 'unsuspend') {
      tpl = {
        subject: action === 'unsuspend' ? `${brand} está activa de nuevo en Casa-Libre` : `${brand} ya está aprobada en Casa-Libre`,
        heading: action === 'unsuspend' ? 'Tu cuenta de desarrollador está activa de nuevo' : 'Tu cuenta de desarrollador está aprobada',
        body: `${hi}\n\nRevisamos los datos de **${brand}** y la cuenta de desarrollador ya está ${action === 'unsuspend' ? 'activa de nuevo' : 'aprobada'} en Casa-Libre.\n\nDesde tu panel puedes cargar tus proyectos y sus unidades. Cada proyecto pasa por una revisión corta del equipo antes de publicarse.${noteBlock}`,
        button_label: 'Ir a mi panel', button_url: panel,
      };
    } else if (action === 'changes') {
      tpl = {
        subject: `${brand}: necesitamos un cambio para aprobar tu cuenta`,
        heading: 'Falta un detalle para aprobar tu cuenta',
        body: `${hi}\n\nRevisamos los datos de **${brand}** y necesitamos un cambio antes de aprobar la cuenta de desarrollador en Casa-Libre.${noteBlock || '\n\nEn tu panel vas a ver qué revisar.'}\n\nCuando lo corrijas, envíalo de nuevo desde tu panel y lo revisamos.`,
        button_label: 'Corregir mis datos', button_url: panel,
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
    button_label: ctx.panelUrl ? 'Ver mi facturación' : '', button_url: ctx.panelUrl || '',
  };
}

// ── labels for the admin screens ─────────────────────────────────────────────────────────────
export const COUNTRY_CODES = ['py', 'bo', 'uy', 've', 'sv'];
export const COUNTRY_NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
export const STAGE_LABEL = { preventa: 'Presale', construccion: 'Under construction', entrega_inmediata: 'Ready' };
// [Pill tone, label]
export const DEV_STATUS = { pending: ['warning', 'Pending'], needs_changes: ['info', 'Needs changes'], approved: ['success', 'Approved'], suspended: ['danger', 'Suspended'], rejected: ['neutral', 'Rejected'] };
export const PROJECT_STATUS = { pending_review: ['warning', 'Pending review'], draft: ['info', 'Draft'], approved: ['success', 'Live'], rejected: ['neutral', 'Rejected'], suspended: ['danger', 'Suspended'] };
export const SUB_STATUS = { incomplete: ['warning', 'Unpaid'], active: ['success', 'Active'], past_due: ['warning', 'Past due'], canceling: ['info', 'Canceling'], canceled: ['neutral', 'Canceled'] };
export const INVOICE_STATUS = { open: ['info', 'Open'], paid: ['success', 'Paid'], void: ['neutral', 'Void'], failed: ['danger', 'Failed'] };
export const fmtUsd = (n) => (n == null || n === '' ? '—' : `US$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const CURRENCY_SIGN = { PYG: '₲', BOB: 'Bs ', VES: 'Bs. ', USD: 'US$' };
export const fmtMoney = (currency, n) => (n == null || n === '' ? '—' : `${CURRENCY_SIGN[currency] ?? (currency ? `${currency} ` : '')}${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
// A photos / renders jsonb item → its url (strings or { url }).
export const mediaUrl = (x) => (typeof x === 'string' ? x : x?.url || x?.src || null);
