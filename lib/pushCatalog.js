// Every AUTOMATIC app notification, its built-in settings, and what the admin can change
// (admin → Notifications → Settings; table push_settings, migration 035). The website reads
// the saved settings on every run (loadPushSettings); a kind with no saved row uses these
// defaults, so nothing changes until someone saves a setting.
// IDENTICAL copy of the buyer portal's lib/pushCatalog.js — change both together.
//
//   enabled   on / off
//   title     the notification's title  ┐ templates: {listing}, {n}, {place}… (vars). Empty =
//   body      the notification's text   ┘ the built-in text. Buyer kinds: Spanish phones only
//                                          (English / Portuguese phones keep the built-in text)
//   config    numbers (send hours, how many a day, days…) — limits in CONFIG_LIMITS

export const PUSH_DEFAULTS = {
  // ---- listing owners (lib/ownerPushes.js) ----
  owner: { enabled: true, config: { hourFrom: 9, hourTo: 21 } },
  contact: {
    enabled: true, vars: ['listing'],
    title: '¡Alguien se interesó en tu propiedad!',
    body: 'Una persona quiere saber más de {listing}. Fijate en tu WhatsApp y tus llamadas.',
    config: {},
  },
  views: {
    enabled: true, vars: ['listing', 'n'],
    title: '¡Tu propiedad está llamando la atención!',
    body: '{listing} ya pasó las {n} visitas en Casa Libre. ¡Vamos bien!',
    config: {},
  },
  promo: {
    enabled: true, vars: ['listing'],
    title: 'Tu destacado termina mañana',
    body: 'El destacado de {listing} termina mañana. Si querés que siga arriba, renovalo desde Mis publicaciones.',
    config: {},
  },
  drafts: {
    enabled: true, vars: ['listing'],
    title: 'Tu publicación te está esperando',
    body: 'Te falta poquito para publicar {listing}. Terminala cuando quieras desde Mis publicaciones.',
    config: { minDays: 1, maxDays: 7 },
  },
  // ---- buyers, guests included (lib/buyerPushes.js) ----
  buyer: { enabled: true, config: { hourFrom: 10, hourTo: 20, maxPerDay: 1, minGapHours: 4, repeatDays: 2, listingRepeatDays: 30 } },
  buyer_price_drop: { enabled: true, vars: ['type', 'place', 'price', 'before'], title: null, body: null, config: { days: 3 } },
  buyer_saved_gone: { enabled: true, vars: ['n', 'place'], title: null, body: null, config: {} },
  buyer_new_in_area: { enabled: true, vars: ['n', 'place', 'type', 'price'], title: null, body: null, config: { days: 7 } },
  buyer_similar: { enabled: true, vars: ['type', 'place', 'price'], title: null, body: null, config: { days: 7 } },
  buyer_comeback: { enabled: true, vars: ['n', 'place'], title: null, body: null, config: { days: 7 } },
  buyer_home_of_day: { enabled: true, vars: ['city', 'type', 'beds', 'price'], title: null, body: null, config: {} },
  buyer_market_fact: { enabled: true, vars: ['place', 'avg', 'n'], title: null, body: null, config: { minListings: 5 } },
  // ---- every phone, the moment its notifications are turned ON (lib/welcomePush.js) ----
  welcome: {
    enabled: true, vars: [],
    title: '¡Bienvenido a Casa-Libre!',
    body: 'Las notificaciones están activadas. Te avisaremos de propiedades nuevas, bajas de precio y novedades de las que guardes, y cuando alguien se interese en tu publicación.',
    config: {},
  },
};
export const PUSH_SETTING_KINDS = Object.keys(PUSH_DEFAULTS);

// [min, max] for every config number
export const CONFIG_LIMITS = {
  hourFrom: [0, 23], hourTo: [1, 24], maxPerDay: [1, 5], minGapHours: [0, 24], repeatDays: [0, 14],
  listingRepeatDays: [1, 90], days: [1, 30], minDays: [0, 30], maxDays: [1, 60], minListings: [2, 50],
};

// rows: push_settings rows → { kind: { enabled, title, body, config } } for EVERY kind
export function mergeSettings(rows = []) {
  const byKind = new Map((rows || []).map((r) => [r.kind, r]));
  const out = {};
  for (const [kind, d] of Object.entries(PUSH_DEFAULTS)) {
    const r = byKind.get(kind) || {};
    const txt = (v, dflt) => (typeof v === 'string' && v.trim() ? v.trim() : dflt);
    out[kind] = {
      enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
      title: txt(r.title, d.title),
      body: txt(r.body, d.body),
      custom: !!((typeof r.title === 'string' && r.title.trim()) || (typeof r.body === 'string' && r.body.trim())),
      config: { ...d.config, ...pickConfig(d.config, r.config) },
    };
  }
  return out;
}

function pickConfig(defaults = {}, raw = {}) {
  const out = {};
  for (const k of Object.keys(defaults)) {
    const v = Number(raw?.[k]);
    const [lo, hi] = CONFIG_LIMITS[k] || [-Infinity, Infinity];
    if (raw && raw[k] != null && raw[k] !== '' && Number.isFinite(v)) out[k] = Math.min(hi, Math.max(lo, Math.round(v)));
  }
  return out;
}

// Validate what the admin saves for one kind → { ok, row } or { ok: false, errors }
export function cleanSettingsPatch(kind, patch = {}) {
  const d = PUSH_DEFAULTS[kind];
  if (!d) return { ok: false, errors: { kind: 'Unknown notification' } };
  const errors = {};
  const row = { kind };
  if (typeof patch.enabled === 'boolean') row.enabled = patch.enabled;
  for (const f of ['title', 'body']) {
    if (patch[f] === undefined) continue;
    const s = patch[f] == null ? '' : String(patch[f]).trim();
    if (s.length > (f === 'title' ? 120 : 400)) errors[f] = `At most ${f === 'title' ? 120 : 400} characters`;
    const bad = (s.match(/\{(\w+)\}/g) || []).map((m) => m.slice(1, -1)).filter((v) => !(d.vars || []).includes(v));
    if (bad.length) errors[f] = `Unknown placeholder: {${bad[0]}}. Use: ${(d.vars || []).map((v) => `{${v}}`).join(' ') || 'none'}`;
    row[f] = s || null;
  }
  if (patch.config && typeof patch.config === 'object') {
    const cfg = {};
    for (const k of Object.keys(d.config || {})) {
      if (patch.config[k] === undefined) continue;
      const v = Number(patch.config[k]);
      const [lo, hi] = CONFIG_LIMITS[k] || [0, 1e6];
      if (!Number.isFinite(v) || v < lo || v > hi) errors[`config.${k}`] = `Between ${lo} and ${hi}`;
      else cfg[k] = Math.round(v);
    }
    if (cfg.hourFrom != null && cfg.hourTo != null && cfg.hourFrom >= cfg.hourTo) errors['config.hourTo'] = 'Must be after the start hour';
    if (cfg.minDays != null && cfg.maxDays != null && cfg.minDays >= cfg.maxDays) errors['config.maxDays'] = 'Must be more than the minimum';
    row.config = cfg;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, row };
}

// "{listing} ya pasó las {n} visitas" + vars → text (unknown placeholders are left out)
export const fill = (tpl, vars = {}) => String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k]))).replace(/\s{2,}/g, ' ').trim();

// The saved settings of a country DB (all defaults when the table is missing — before migration 035).
export async function loadPushSettings(db) {
  try { return mergeSettings(await db.select('push_settings', 'select=kind,enabled,title,body,config')); }
  catch { return mergeSettings([]); }
}
