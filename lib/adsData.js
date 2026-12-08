// Ads — server reads/writes on the active country's DB (ad_campaigns, ad_events, ad_stats_daily;
// buyer-portal migration 031). A DB without the migration throws a missing-table error, which
// adsRoute (lib/adsHttp.js) answers as { pending: true }.
import 'server-only';
import { dbFor } from './db';
import { validateAd, summarizeStats, areaOptions, advertiserSlug, summarizeAdvertiser, sourceSplit, sourceOf, keepEvent, dailyRows, COUNTRY_TZ } from './adsAdmin';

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
    const at = new Date().toISOString();
    // un-cancelling clears the cancel stamp (columns from migration 033; skipped before it)
    const [ad] = await dbFor(country).update('ad_campaigns', `id=eq.${id}`, { status, cancelled_at: null, cancelled_by: null, updated_by: by, updated_at: at })
      .catch(() => dbFor(country).update('ad_campaigns', `id=eq.${id}`, { status, updated_by: by, updated_at: at }));
    if (!ad) throw new AdError('not_found', 404);
    return { ok: true, ad };
  }
  const { row, errors } = validateAd(body, { country });
  if (errors.length) throw new AdError('invalid', 400, { errors });
  const { ad, waSaved } = await saveRow((r) => dbFor(country).update('ad_campaigns', `id=eq.${id}`, r), { ...row, updated_by: by, updated_at: new Date().toISOString() });
  if (!ad) throw new AdError('not_found', 404);
  return { ok: true, ad, ...(waSaved ? {} : { warning: 'wa_needs_032' }) };
}

// Cancel: off every listing on the website + app at once (they only show status 'active'), and
// kept with its views / clicks. Before buyer migration 033 the status can't be 'cancelled', so the
// ad is paused and ended today instead — off the website just the same.
export async function cancelAd(country, id, by) {
  if (!isId(id)) throw new AdError('not_found', 404);
  const db = dbFor(country); const at = new Date().toISOString();
  let ad; let cancelled = true;
  try {
    [ad] = await db.update('ad_campaigns', `id=eq.${id}`, { status: 'cancelled', cancelled_at: at, cancelled_by: by, updated_by: by, updated_at: at });
  } catch {
    cancelled = false;
    [ad] = await db.update('ad_campaigns', `id=eq.${id}`, { status: 'paused', ends_on: at.slice(0, 10), updated_by: by, updated_at: at });
  }
  if (!ad) throw new AdError('not_found', 404);
  return { ok: true, ad, ...(cancelled ? {} : { warning: 'cancel_needs_033' }) };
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
    const page = await db.select('properties', `select=city,neighborhood,province&admin_status=eq.active&is_delisted=eq.false&or=(city.not.is.null,province.not.is.null)&offset=${from}&limit=10000`);
    rows.push(...page);
    if (page.length < 10000) break;
  }
  const areas = areaOptions(rows);
  AREA_CACHE.set(country, { at: Date.now(), areas });
  return areas;
}

// Performance: last `days` days (0 = everything). Built from the raw ad_events rows so our own
// team's visits (keepEvent: Pakistan) are left out; before migration 033 (no visitor_country)
// it falls back to the ad_stats_daily view.
async function statsRows(db, since) {
  try {
    const events = await pagedEvents(db, 'ad_id,kind,target,placement,city,barrio,visitor_hash,created_at,visitor_country', since ? `created_at=gte.${since}T00:00:00Z` : 'kind=not.is.null');
    return dailyRows(events.filter(keepEvent));
  } catch {
    return db.select('ad_stats_daily', `select=*${since ? `&day=gte.${since}` : ''}&limit=100000`);
  }
}

export async function adStats(country, days = 30) {
  const db = dbFor(country);
  const since = days > 0 ? new Date(Date.now() - (days - 1) * 86400e3).toISOString().slice(0, 10) : null;
  const [ads, rows] = await Promise.all([listAds(country), statsRows(db, since)]);
  return { since, ...summarizeStats(rows, ads), list: ads };
}

// Advertiser page: every ad of one advertiser + its views / clicks, with who, where and from
// which listing. Raw ad_events rows (visitor columns need buyer migration 033; older databases
// fall back to the 031/032 columns and the page says so).
export const EVENT_COLS = 'id,ad_id,kind,target,placement,property_id,city,barrio,visitor_hash,created_at';
export const VISITOR_COLS = 'ip,visitor_country,visitor_region,visitor_city,user_id,device';
const MAX_EVENTS = 200000;

export async function pagedEvents(db, cols, filter) {
  const out = [];
  for (let offset = 0; offset < MAX_EVENTS;) {
    const page = await db.select('ad_events', `select=${cols}&${filter}&order=created_at.desc&offset=${offset}&limit=10000`);
    out.push(...page);
    // the server may cap a page at 1000 rows: keep going while pages come back full
    if (!page.length || (page.length < 10000 && page.length % 1000 !== 0)) break;
    offset += page.length;
  }
  return out;
}

async function byIds(db, table, cols, ids) {
  const out = [];
  const list = [...new Set(ids.filter((v) => isId(v)))];
  for (let i = 0; i < list.length; i += 150) {
    out.push(...await db.select(table, `select=${cols}&id=in.(${list.slice(i, i + 150).join(',')})&limit=150`).catch(() => []));
  }
  return out;
}

// One advertiser ({ slug }) or one ad ({ adId }). source 'web' | 'app' narrows every number to the
// website or the mobile app; `sources` always compares both.
export async function adReport(country, { slug = null, adId = null, source = 'all' } = {}, days = 30) {
  const db = dbFor(country);
  const all = await listAds(country);
  const ads = adId ? all.filter((a) => a.id === adId) : all.filter((a) => advertiserSlug(a.advertiser) === slug);
  if (!ads.length) throw new AdError('not_found', 404);
  const since = days > 0 ? new Date(Date.now() - (days - 1) * 86400e3).toISOString().slice(0, 10) : null;
  const filter = `ad_id=in.(${ads.map((a) => a.id).join(',')})${since ? `&created_at=gte.${since}T00:00:00Z` : ''}`;
  let events; let visitorData = true;
  try { events = await pagedEvents(db, `${EVENT_COLS},${VISITOR_COLS}`, filter); } catch {
    visitorData = false;   // before migration 033
    try { events = await pagedEvents(db, EVENT_COLS, filter); } catch { events = await pagedEvents(db, EVENT_COLS.replace('target,', ''), filter); }
  }
  events = events.filter(keepEvent);   // never our own team's visits (Pakistan)
  const [props, users] = await Promise.all([
    byIds(db, 'properties', 'id,title,city,neighborhood', events.map((e) => e.property_id)),
    byIds(db, 'users', 'id,full_name,email,phone', events.map((e) => e.user_id)),
  ]);
  const tz = COUNTRY_TZ[country] || COUNTRY_TZ.py;
  const src = ['web', 'app', 'email'].includes(source) ? source : 'all';
  const picked = src === 'all' ? events : events.filter((e) => sourceOf(e) === src);
  return {
    source: src, sources: sourceSplit(events),
    advertiser: ads[0].advertiser, slug: advertiserSlug(ads[0].advertiser), since, visitorData, capped: events.length >= MAX_EVENTS,
    ads,
    ...summarizeAdvertiser(picked, { ads, props, users, since, tz }),
  };
}
