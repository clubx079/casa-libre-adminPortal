// Ads — server reads/writes on the active country's DB (ad_campaigns, ad_events, ad_stats_daily;
// buyer-portal migration 031). A DB without the migration throws a missing-table error, which
// adsRoute (lib/adsHttp.js) answers as { pending: true }.
import 'server-only';
import { dbFor } from './db';
import { validateAd, summarizeStats, areaOptions } from './adsAdmin';

export class AdError extends Error {
  constructor(code, status = 400, extra = {}) { super(code); this.code = code; this.status = status; Object.assign(this, extra); }
}
// Before migration 032 the whatsapp_url column doesn't exist: save the rest and say so.
const noWaColumn = (e) => /whatsapp_url/i.test(String(e?.message || '')) || ['42703', 'PGRST204'].includes(e?.code);
async function saveRow(fn, input) {
  // link_url is NOT NULL in 031: a WhatsApp-only ad stores '' (the website shows no website button)
  const row = { ...input, ...('link_url' in input ? { link_url: input.link_url ?? '' } : {}) };
  try { return { ad: (await fn(row))[0], waSaved: true }; } catch (e) {
    if (!('whatsapp_url' in row) || !noWaColumn(e)) throw e;
    const { whatsapp_url, ...rest } = row;
    return { ad: (await fn(rest))[0], waSaved: !whatsapp_url };
  }
}
const isId = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ''));

export async function listAds(country) {
  return dbFor(country).select('ad_campaigns', 'select=*&order=created_at.desc&limit=500');
}

export async function createAd(country, body, by) {
  const { row, errors } = validateAd(body, { country });
  if (errors.length) throw new AdError('invalid', 400, { errors });
  const { ad, waSaved } = await saveRow((r) => dbFor(country).insert('ad_campaigns', [r]), { ...row, created_by: by, updated_by: by });
  return { ok: true, ad, ...(waSaved ? {} : { warning: 'wa_needs_032' }) };
}

export async function updateAd(country, id, body, by) {
  if (!isId(id)) throw new AdError('not_found', 404);
  // status-only toggle (Pause / Activate buttons) keeps the rest as it is
  if (body && Object.keys(body).length === 1 && 'status' in body) {
    const status = body.status === 'active' ? 'active' : 'paused';
    const [ad] = await dbFor(country).update('ad_campaigns', `id=eq.${id}`, { status, updated_by: by, updated_at: new Date().toISOString() });
    if (!ad) throw new AdError('not_found', 404);
    return { ok: true, ad };
  }
  const { row, errors } = validateAd(body, { country });
  if (errors.length) throw new AdError('invalid', 400, { errors });
  const { ad, waSaved } = await saveRow((r) => dbFor(country).update('ad_campaigns', `id=eq.${id}`, r), { ...row, updated_by: by, updated_at: new Date().toISOString() });
  if (!ad) throw new AdError('not_found', 404);
  return { ok: true, ad, ...(waSaved ? {} : { warning: 'wa_needs_032' }) };
}

export async function deleteAd(country, id) {
  if (!isId(id)) throw new AdError('not_found', 404);
  await dbFor(country).remove('ad_campaigns', `id=eq.${id}`);
  return { ok: true };
}

// City + neighbourhood of the active listings, cached 10 min per country.
const AREA_CACHE = new Map();
export async function listAreas(country) {
  const hit = AREA_CACHE.get(country);
  if (hit && Date.now() - hit.at < 600e3) return hit.areas;
  const db = dbFor(country);
  const rows = [];
  for (let from = 0; from < 60000; from += 10000) {
    const page = await db.select('properties', `select=city,neighborhood&admin_status=eq.active&city=not.is.null&offset=${from}&limit=10000`);
    rows.push(...page);
    if (page.length < 10000) break;
  }
  const areas = areaOptions(rows);
  AREA_CACHE.set(country, { at: Date.now(), areas });
  return areas;
}

// Performance: last `days` days (0 = everything), from the ad_stats_daily view.
export async function adStats(country, days = 30) {
  const db = dbFor(country);
  const since = days > 0 ? new Date(Date.now() - (days - 1) * 86400e3).toISOString().slice(0, 10) : null;
  const [ads, rows] = await Promise.all([
    listAds(country),
    db.select('ad_stats_daily', `select=*${since ? `&day=gte.${since}` : ''}&limit=100000`),
  ]);
  return { since, ...summarizeStats(rows, ads), list: ads };
}
