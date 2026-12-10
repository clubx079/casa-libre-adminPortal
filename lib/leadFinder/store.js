// Lead Finder data in the CONTROL DB (migrations/control/005_lead_finder.sql). Server-only.
// Leads are written by the lender lead engine's sync script; the admin only reads them and saves the
// sales team's status / note per lead.
import 'server-only';
import { LIST_COLUMNS, validStatus } from './view.js';

let _ctrl = null;
async function ctrl() {
  if (!process.env.CONTROL_DB_URL || !process.env.CONTROL_DB_KEY) throw new Error('Control DB not configured');
  if (!_ctrl) { const { makeClient } = await import('../db.js'); _ctrl = makeClient(process.env.CONTROL_DB_URL, process.env.CONTROL_DB_KEY); }
  return _ctrl;
}
const enc = encodeURIComponent;
export const isMissingTable = (e) => ['42P01', 'PGRST205', 'PGRST204'].includes(e?.code) || /does not exist|schema cache|Could not find the table/i.test(String(e?.message || ''));
const MAX_ROWS = 5000;

/** Every lead (list columns only) + the synced runs. */
export async function listLeads() {
  const db = await ctrl();
  const [leads, runs] = await Promise.all([
    db.select('lender_leads', `select=${LIST_COLUMNS.join(',')}&order=points.desc.nullslast&limit=${MAX_ROWS}`),
    db.select('lender_lead_runs', 'select=name,run_at,states,lenders,grade_a,grade_b,grade_c,blocked,synced_at&order=synced_at.desc&limit=100'),
  ]);
  return { leads: leads || [], runs: runs || [] };
}

/** One lead with the full engine record. */
export async function getLead(id) {
  const db = await ctrl();
  const rows = await db.select('lender_leads', `select=*&id=eq.${enc(id)}&limit=1`);
  return rows?.[0] || null;
}

/** Leads for the CSV export (with the engine's csv row). ids: optional list to export only those. */
export async function exportLeads(ids = null) {
  const db = await ctrl();
  const cols = [...LIST_COLUMNS, 'csv'].join(',');
  if (ids && ids.length) {
    const out = [];
    for (let i = 0; i < ids.length; i += 150) {
      const part = ids.slice(i, i + 150).map((x) => `"${String(x).replace(/"/g, '')}"`).join(',');
      out.push(...((await db.select('lender_leads', `select=${cols}&id=in.(${enc(part)})&limit=${MAX_ROWS}`)) || []));
    }
    return out;
  }
  return (await db.select('lender_leads', `select=${cols}&limit=${MAX_ROWS}`)) || [];
}

/** Save the sales status / note of one lead. */
export async function saveSales(id, { status, note }, by) {
  const patch = { sales_updated_at: new Date().toISOString(), sales_updated_by: by || null };
  if (status !== undefined) {
    if (!validStatus(status)) throw Object.assign(new Error('unknown status'), { status: 400 });
    patch.sales_status = status;
  }
  if (note !== undefined) patch.sales_note = String(note || '').slice(0, 2000) || null;
  const db = await ctrl();
  await db.update('lender_leads', `id=eq.${enc(id)}`, patch, { returning: 'minimal' });
  return patch;
}
