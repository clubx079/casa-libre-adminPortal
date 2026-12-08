// Developer Packages, Stage 1 — pure business rules (no imports, no I/O), shared by the
// website, the admin portal (copied as lib/devpackCore.js) and the tests.
//
//  • per-country switch   dev_package_config.mode: off | hidden (only allow_emails) | on
//  • entitlement          is the developer's plan "on" right now (features + extras)?
//  • limits               projects / units per plan, upgrade offer when a limit is hit
//  • billing periods      first payment → period + commitment end; cancel only after it
//  • FUNDADOR             first N developers per country, counted from subscriptions
//  • zone top 3           Destacado projects of a zone, rotated when more than 3
//  • nearby box           projects within plan.nearbyKm of a resale listing
//  • WhatsApp             ready message naming project + unit, numbers take turns (round robin)

export const GRACE_DAYS = 7;            // failed payment: 7 days of reminders, then extras off
export const SPONSORED_SLOTS = 3;       // "Patrocinado" top 3 in a zone search
export const ROTATE_MINUTES = 10;       // more than 3 sponsors in a zone → the 3 shown change every 10 min
export const FOUNDING_HOLD_MINUTES = 30; // an unpaid FUNDADOR checkout holds its spot this long
const DAY = 86400000;

// ── config ────────────────────────────────────────────────────────────────────────────────
// Roland's pricing proposal (24 Nov 2026, owner 2026-12-08): US$49 / 129 / 299 a month; units per
// project 20 / unlimited / unlimited (maxUnits 0 = unlimited, see unitCap); minimum term month to
// month / 3 months / 3 months; projects 1 / 3 / 5; WhatsApp numbers 1 / 3 / 5; zones 0 / 1 / 2.
export const DEFAULT_PLANS = [
  { code: 'proyecto', name: 'Proyecto', priceUsd: 49, minMonths: 1, maxProjects: 1, maxUnits: 20, maxWhatsapp: 1, zones: 0, logoPin: false, nearbyBox: false, active: true },
  { code: 'destacado', name: 'Destacado', priceUsd: 129, minMonths: 3, maxProjects: 3, maxUnits: 0, maxWhatsapp: 3, zones: 1, logoPin: true, nearbyBox: true, nearbyKm: 2, active: true },
  { code: 'lanzamiento', name: 'Lanzamiento', priceUsd: 299, minMonths: 3, maxProjects: 5, maxUnits: 0, maxWhatsapp: 5, zones: 2, logoPin: true, nearbyBox: true, nearbyKm: 2, active: false, comingSoon: true },
];
// Units a project may have on this plan: maxUnits 0 (or less) = unlimited → Infinity; no plan → 0.
export const unitCap = (plan) => (!plan ? 0 : Number(plan.maxUnits) > 0 ? Number(plan.maxUnits) : Infinity);
export const unitsUnlimited = (plan) => !!plan && unitCap(plan) === Infinity;
export const DEFAULT_PREPAY = [{ months: 1, pct: 0 }, { months: 6, pct: 10 }, { months: 12, pct: 15 }];
export const DEFAULT_FOUNDING = { code: 'FUNDADOR', pct: 50, months: 3, minTerm: 6, perCountry: 10, badgeMonths: 12, active: true };
export const MODES = ['off', 'hidden', 'on'];

const num = (v, d) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Number(v));
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

// A dev_package_config row (or nothing: the table is missing → off) → a clean config.
export function normalizeConfig(row) {
  if (!row) return { mode: 'off', allowEmails: [], notifyEmails: [], plans: DEFAULT_PLANS, prepay: DEFAULT_PREPAY, founding: DEFAULT_FOUNDING, missing: true };
  const plans = (Array.isArray(row.plans) && row.plans.length ? row.plans : DEFAULT_PLANS).map((p) => {
    const base = DEFAULT_PLANS.find((d) => d.code === p.code) || {};
    return {
      ...base, ...p,
      priceUsd: num(p.priceUsd, base.priceUsd), minMonths: Math.max(1, num(p.minMonths, base.minMonths || 1)),
      maxProjects: num(p.maxProjects, base.maxProjects), maxUnits: num(p.maxUnits, base.maxUnits), maxWhatsapp: num(p.maxWhatsapp, base.maxWhatsapp || 1),
      zones: num(p.zones, base.zones || 0), nearbyKm: num(p.nearbyKm, base.nearbyKm || 2),
      logoPin: bool(p.logoPin, !!base.logoPin), nearbyBox: bool(p.nearbyBox, !!base.nearbyBox),
      active: bool(p.active, base.active !== false), comingSoon: bool(p.comingSoon, !!base.comingSoon),
    };
  });
  const prepay = (Array.isArray(row.prepay) && row.prepay.length ? row.prepay : DEFAULT_PREPAY)
    .map((t) => ({ months: num(t.months, 1), pct: num(t.pct, 0) }))
    .filter((t) => [1, 6, 12].includes(t.months))
    .sort((a, b) => a.months - b.months);
  const f = row.founding && typeof row.founding === 'object' ? row.founding : {};
  const founding = {
    ...DEFAULT_FOUNDING, ...f,
    code: String(f.code || DEFAULT_FOUNDING.code).trim().toUpperCase(),
    pct: num(f.pct, DEFAULT_FOUNDING.pct), months: num(f.months, DEFAULT_FOUNDING.months), minTerm: num(f.minTerm, DEFAULT_FOUNDING.minTerm),
    perCountry: num(f.perCountry, DEFAULT_FOUNDING.perCountry), badgeMonths: num(f.badgeMonths, DEFAULT_FOUNDING.badgeMonths),
    active: bool(f.active, true),
  };
  return {
    mode: MODES.includes(row.mode) ? row.mode : 'off',
    allowEmails: (row.allow_emails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean),
    // who gets the 'approval needed' emails (admin → Developers → Plans: Approval emails); [] → DEVPACK_TEAM_EMAIL
    notifyEmails: [...new Set((row.notify_emails || []).map((e) => String(e).trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))],
    plans, prepay, founding, updatedAt: row.updated_at || null,
  };
}

// Does this visitor see developer packages at all? off → nobody; hidden → only allow_emails; on → all.
export function canSee(cfg, email) {
  if (!cfg || cfg.mode === 'off') return false;
  if (cfg.mode === 'on') return true;
  const e = String(email || '').trim().toLowerCase();
  return !!e && cfg.allowEmails.includes(e);
}

export const planByCode = (cfg, code) => (cfg?.plans || DEFAULT_PLANS).find((p) => p.code === code) || null;
export const termByMonths = (cfg, months) => (cfg?.prepay || DEFAULT_PREPAY).find((t) => t.months === Number(months)) || null;

// ── dates ─────────────────────────────────────────────────────────────────────────────────
// Calendar months, clamped to the month's last day (Jan 31 + 1 month = Feb 28/29).
export function addMonths(date, n) {
  const d = new Date(date);
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return t;
}
const ms = (v) => (v == null ? null : v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v));

// ── subscription → entitlement ────────────────────────────────────────────────────────────
// live: the plan's features are on (project on /proyectos + pre-sale map, "Nuevo Proyecto"
//       badge, WhatsApp enquiries, and the plan's extras: logo pin, zone top 3, nearby box).
// Units are NOT affected: they stay listed as normal listings whatever this says.
//   active                       → on
//   canceling (cancel requested) → on until current_period_end, then off
//   past_due (payment failed)    → on for GRACE_DAYS after past_due_since, then off
//   incomplete / canceled / none → off;  extras_off_at in the past → off
export function entitlement(sub, now = Date.now()) {
  const t = ms(now);
  if (!sub) return { live: false, reason: 'no_plan' };
  if (sub.extras_off_at && ms(sub.extras_off_at) <= t) return { live: false, reason: 'extras_off' };
  switch (sub.status) {
    case 'active': return { live: true, reason: 'active' };
    case 'canceling': {
      const end = ms(sub.current_period_end);
      return end && t < end ? { live: true, reason: 'canceling', until: new Date(end).toISOString() } : { live: false, reason: 'period_ended' };
    }
    case 'past_due': {
      const since = ms(sub.past_due_since) || t;
      const until = since + GRACE_DAYS * DAY;
      return t < until ? { live: true, reason: 'grace', until: new Date(until).toISOString(), graceDay: Math.floor((t - since) / DAY) + 1 } : { live: false, reason: 'grace_over' };
    }
    case 'incomplete': return { live: false, reason: 'unpaid' };
    default: return { live: false, reason: 'canceled' };
  }
}

// What the developer's plan gives right now (all false when not entitled).
export function features(plan, sub, now = Date.now()) {
  const e = entitlement(sub, now);
  const on = !!(plan && e.live);
  return {
    live: on,
    badge: on,
    logoPin: on && !!plan.logoPin,
    sponsoredZones: on ? plan.zones || 0 : 0,
    nearbyBox: on && !!plan.nearbyBox,
    nearbyKm: plan?.nearbyKm || 2,
    reason: e.reason,
  };
}

// Has this developer ever paid a plan period (any of its subscriptions)? A paid period sets
// commitment_end (card + bank) and current_period_start.
export const everPaid = (subs) => (subs || []).some((s) => s.status !== 'incomplete' && (s.commitment_end || s.current_period_start));

// Is a project on the Developments pages (/proyectos, its own page, the developer profile, the
// developments map / search)? Owner 2026-12-07: a project STAYS there when the plan is cancelled,
// ended or unpaid; only the paid extras go (features() above). It is not there when it isn't
// approved, the developer isn't approved (deleted / suspended …), it is paused over the plan limit
// (projects.paused_at), or the developer never paid a plan.
export function projectListed(project, developer, subs) {
  if (!project || project.status !== 'approved' || project.paused_at) return false;
  if (!developer || developer.status !== 'approved') return false;
  return everPaid(subs);
}

// The subscription a developer is on: the open one (incomplete/active/past_due/canceling),
// else the newest. rows = that developer's dev_subscriptions.
export function currentSubscription(rows) {
  const list = [...(rows || [])].sort((a, b) => ms(b.created_at) - ms(a.created_at));
  return list.find((s) => ['active', 'past_due', 'canceling', 'incomplete'].includes(s.status)) || list[0] || null;
}

// ── first payment / renewals ──────────────────────────────────────────────────────────────
// A paid period [start, end) → the patch for dev_subscriptions. The commitment (the longer
// of the term and the plan's minimum) counts from the FIRST paid period's start.
export function paidPatch(sub, { periodStart, periodEnd }, now = Date.now()) {
  const start = new Date(ms(periodStart) || ms(now));
  // a 6 / 12-month term is charged up front: one paid period = the whole term
  const end = periodEnd ? new Date(ms(periodEnd)) : addMonths(start, Math.max(1, Number(sub.term_months) || 1));
  const commitMonths = Math.max(Number(sub.term_months) || 1, Number(sub.quote?.commitMonths) || 1, 1);
  const first = !sub.commitment_end;
  const patch = {
    status: sub.status === 'canceling' || sub.cancel_at_period_end ? 'canceling' : 'active',
    current_period_start: start.toISOString(),
    current_period_end: end.toISOString(),
    past_due_since: null,
    extras_off_at: null,
    updated_at: new Date(ms(now)).toISOString(),
  };
  if (first) patch.commitment_end = addMonths(start, commitMonths).toISOString();
  return patch;
}

// Failed payment → past_due (the first failure starts the 7 days; later failures keep it).
export function failedPatch(sub, now = Date.now()) {
  const t = new Date(ms(now)).toISOString();
  return { status: 'past_due', past_due_since: sub.past_due_since || t, updated_at: t };
}

// Which day of the grace period it is (1..7) or null when outside it.
export function graceDay(sub, now = Date.now()) {
  if (sub?.status !== 'past_due' || !sub.past_due_since) return null;
  const d = Math.floor((ms(now) - ms(sub.past_due_since)) / DAY) + 1;
  return d >= 1 && d <= GRACE_DAYS ? d : null;
}

// The minimum commitment: no cancel before commitment_end.
export function canCancel(sub, now = Date.now()) {
  if (!sub || !['active', 'past_due'].includes(sub.status)) return { ok: false, error: 'not_active' };
  if (sub.cancel_at_period_end) return { ok: false, error: 'already_canceling' };
  const end = ms(sub.commitment_end);
  if (end && ms(now) < end) return { ok: false, error: 'min_term', until: new Date(end).toISOString() };
  return { ok: true };
}

// The charge for month n (1-based) of a subscription from its stored quote (lib/devPricing.js
// schedule); after the commitment the last scheduled amount (the term price) carries on.
export function amountForMonth(quote, n) {
  const s = quote?.schedule || [];
  if (!s.length) return null;
  return (s[n - 1] || s[s.length - 1]).amount;
}

// What one charge covers for the billing period that starts at month n: the sum of its months
// (monthly = 1 month; a 6 / 12-month term = the whole term, charged up front).
export function periodAmount(quote, n, months = 1) {
  if (!(quote?.schedule || []).length) return null;
  let sum = 0;
  for (let m = n; m < n + Math.max(1, Number(months) || 1); m++) sum += amountForMonth(quote, m);
  return Math.round(sum * 100) / 100;
}

// ── FUNDADOR ──────────────────────────────────────────────────────────────────────────────
// Spots used in this country = distinct developers with a FUNDADOR subscription that was paid
// at some point (active / past_due / canceling / canceled) or is a checkout still in progress
// (incomplete, created in the last FOUNDING_HOLD_MINUTES).
export function foundingUsed(subs, code, now = Date.now()) {
  const c = String(code || '').toUpperCase();
  const used = new Set();
  for (const s of subs || []) {
    if (String(s.coupon_code || '').toUpperCase() !== c) continue;
    const paidOnce = ['active', 'past_due', 'canceling', 'canceled'].includes(s.status) && (s.status !== 'canceled' || s.current_period_start);
    const holding = s.status === 'incomplete' && ms(now) - ms(s.created_at) < FOUNDING_HOLD_MINUTES * 60000;
    if (paidOnce || holding) used.add(s.developer_id);
  }
  return used.size;
}

// ── limits ────────────────────────────────────────────────────────────────────────────────
// The next plan up that offers more (active first, else the "coming soon" one).
export function upgradeOffer(cfg, planCode, need = 'projects') {
  const plans = cfg?.plans || DEFAULT_PLANS;
  const cur = plans.find((p) => p.code === planCode);
  const key = need === 'units' ? 'maxUnits' : 'maxProjects';
  const cap = (p) => (key === 'maxUnits' ? unitCap(p) : p[key]);
  const better = plans.filter((p) => p.code !== planCode && (!cur || cap(p) > cap(cur))).sort((a, b) => a.priceUsd - b.priceUsd);
  const pick = better.find((p) => p.active && !p.comingSoon) || better[0] || null;
  return pick ? { code: pick.code, name: pick.name, priceUsd: pick.priceUsd, [key]: pick[key], comingSoon: !!pick.comingSoon || !pick.active } : null;
}

// May this developer create one more project? projects = their projects not rejected.
export function checkProjectLimit(cfg, plan, projectCount) {
  if (!plan) return { ok: false, error: 'no_plan' };
  if (projectCount >= plan.maxProjects) return { ok: false, error: 'project_limit', limit: plan.maxProjects, upgrade: upgradeOffer(cfg, plan.code, 'projects') };
  return { ok: true, limit: plan.maxProjects, left: plan.maxProjects - projectCount };
}

// May `adding` units be added to a project that has `unitCount` already?
export function checkUnitLimit(cfg, plan, unitCount, adding = 1) {
  if (!plan) return { ok: false, error: 'no_plan' };
  const cap = unitCap(plan);
  if (cap === Infinity) return { ok: true, limit: null, left: null, unlimited: true };
  if (unitCount + adding > cap) return { ok: false, error: 'unit_limit', limit: cap, left: Math.max(0, cap - unitCount), upgrade: upgradeOffer(cfg, plan.code, 'units') };
  return { ok: true, limit: cap, left: cap - unitCount - adding };
}

// ── units = listings ──────────────────────────────────────────────────────────────────────
// A unit's listing is on the site when its project and developer are approved and it isn't
// sold — independent of the plan (a lapsed plan keeps the units listed as normal listings).
// paused = the project is paused over the plan limit (projects.paused_at): its units go off too.
export function unitListed({ projectStatus, developerStatus, availability, paused = false }) {
  return projectStatus === 'approved' && developerStatus === 'approved' && availability !== 'sold' && !paused;
}
export const unitAdminStatus = (x) => (unitListed(x) ? 'active' : 'inactive');

// ── zones ─────────────────────────────────────────────────────────────────────────────────
export const normZone = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Rotate a list so the n shown change over time: start at seed % length, wrap around.
export function rotate(items, n, seed = 0) {
  const list = items || [];
  if (list.length <= n) return list.slice();
  const s = ((Math.floor(seed) % list.length) + list.length) % list.length;
  return Array.from({ length: n }, (_, i) => list[(s + i) % list.length]);
}
export const rotationSeed = (now = Date.now()) => Math.floor(ms(now) / (ROTATE_MINUTES * 60000));

// The zone a search is about (barrio, picked place, or the typed text) → normalized or ''.
export function searchZone({ barrio, place, q } = {}) {
  if (barrio) return normZone(barrio);
  if (place && (place.neighborhood || place.name)) return normZone(place.neighborhood || place.name);
  if (q) return normZone(q);
  return '';
}

// Sponsored projects for a zone: live projects whose plan has a sponsored zone equal to the
// searched zone (or whose city is the zone when the plan's zone is the city). Stable order
// (oldest subscription first), then rotated, max SPONSORED_SLOTS.
// projects: [{ id, sponsorZones: ['villa morra', …], sponsorSince }]
export function topSponsored(projects, zone, { n = SPONSORED_SLOTS, seed = 0 } = {}) {
  const z = normZone(zone);
  if (!z) return [];
  const inZone = (projects || [])
    .filter((p) => (p.sponsorZones || []).some((x) => normZone(x) === z))
    .sort((a, b) => (ms(a.sponsorSince) || 0) - (ms(b.sponsorSince) || 0) || String(a.id).localeCompare(String(b.id)));
  return rotate(inZone, n, seed);
}

// ── distance ──────────────────────────────────────────────────────────────────────────────
export function haversineKm(a, b) {
  if (!a || !b || [a.lat, a.lng, b.lat, b.lng].some((v) => v == null || !Number.isFinite(Number(v)))) return Infinity;
  const R = 6371;
  const rad = (d) => (Number(d) * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// "Proyectos nuevos cerca" on a resale listing: projects with the nearby box on, within their
// plan's km, nearest first, max 3. projects: [{ id, lat, lng, nearbyBox, nearbyKm }]
export function nearbyProjects(listing, projects, { max = 3 } = {}) {
  if (!listing || listing.projectId) return [];   // not on a unit of a project
  const here = { lat: listing.lat, lng: listing.lng };
  return (projects || [])
    .filter((p) => p.nearbyBox)
    .map((p) => ({ p, km: haversineKm(here, { lat: p.lat, lng: p.lng }) }))
    .filter((x) => x.km <= (x.p.nearbyKm || 2))
    .sort((a, b) => a.km - b.km)
    .slice(0, max)
    .map((x) => ({ ...x.p, km: Math.round(x.km * 100) / 100 }));
}

// ── WhatsApp ──────────────────────────────────────────────────────────────────────────────
export const digits = (s) => String(s || '').replace(/\D/g, '');

// Round robin over the developer's sales numbers (plan.maxWhatsapp of them): Roland's directive
// "When a project has several sales numbers, leads rotate round-robin between them" (owner 2026-12-07).
export function pickWaNumber(numbers, rotation = 0, max = 5) {
  const list = (numbers || []).map(digits).filter((n) => n.length >= 8).slice(0, Math.max(1, max));
  if (!list.length) return { number: null, next: rotation };
  const i = ((Number(rotation) || 0) % list.length + list.length) % list.length;
  return { number: list[i], index: i, next: (Number(rotation) || 0) + 1 };
}

// The ready message: names the project and, when the tap came from a unit, the unit.
export function waMessage({ projectName, unit, url }) {
  const what = unit
    ? `la unidad ${[unit.label, unit.type, unit.m2 ? `${unit.m2} m²` : null].filter(Boolean).join(' · ')} de ${projectName}`
    : `el proyecto ${projectName}`;
  return `Hola, vi ${what} en Casa-Libre y quiero más información.${url ? ` ${url}` : ''}`;
}
export const waUrl = (number, text) => `https://wa.me/${digits(number)}?text=${encodeURIComponent(text)}`;

// ── stages / slugs ────────────────────────────────────────────────────────────────────────
export const STAGE_DB_TO_UI = { preventa: 'presale', construccion: 'construction', entrega_inmediata: 'ready' };
export const STAGE_UI_TO_DB = { presale: 'preventa', construction: 'construccion', ready: 'entrega_inmediata' };
export const slugify = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
