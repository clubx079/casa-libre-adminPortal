// New development leads (owner 2026-12-06): reads the active country's dev_leads + dev_clicks
// (migrations 030 + 037 in the buyer repo) and shapes them with lib/devLeadsCore.js.
// A DB without the tables answers { pending } instead of failing (same as the other developer pages).
import 'server-only';
import { dbFor } from './db';
import { selectAll, selectIn } from './selectAll';
import { isMissingTable } from './automationDb';
import { BUYER_ORIGIN } from './buyerSite';
import { buildLeadsView } from './devLeadsCore';

const DAYS = 180;   // what the page loads (newest first)

export async function loadDevLeads(cc, now = Date.now()) {
  const db = dbFor(cc);
  const since = encodeURIComponent(new Date(now - DAYS * 864e5).toISOString());
  const missing = { leads: false, clicks: false };
  const safe = (key, p) => p.catch((e) => { if (isMissingTable(e)) { missing[key] = true; return []; } throw e; });
  const [leads, clicks, projects, developers] = await Promise.all([
    safe('leads', selectAll(db, 'dev_leads', `select=*&created_at=gte.${since}&order=created_at.desc,id.asc`)),
    safe('clicks', selectAll(db, 'dev_clicks', `select=*&created_at=gte.${since}&order=created_at.desc,id.asc`)),
    safe('leads', selectAll(db, 'projects', 'select=id,name,city,slug,city_slug,developer_id&order=id.asc')),
    safe('leads', selectAll(db, 'developers', 'select=id,brand&order=id.asc')),
  ]);
  const ids = (rows, col) => [...new Set(rows.map((r) => r[col]).filter(Boolean))];
  const sel = (t, q) => db.select(t, q);
  const [users, units] = await Promise.all([
    selectIn(sel, 'users', 'id,email,full_name,first_name', 'id', ids([...leads, ...clicks], 'user_id')).catch(() => []),
    selectIn(sel, 'properties', 'id,unit_label', 'id', ids([...leads, ...clicks], 'property_id')).catch(() => []),
  ]);
  const view = buildLeadsView({ leads, clicks, projects, developers, users, units, origin: BUYER_ORIGIN[cc] || BUYER_ORIGIN.py, now });
  return {
    country: cc, days: DAYS,
    pending: missing.leads,                          // no dev_leads table: migration 030/037 not run in this country
    trackingPending: !missing.leads && missing.clicks, // dev_leads there but no dev_clicks: run 037
    ...view,
  };
}
