// GET /api/leads/agencies → the Leads page's "Agency websites" tab: the leads of the active
// country grouped one row per agency (lib/agencySites.js), with the website check results
// (data/agencySiteChecks.json, written by the site checker) and whether each one is already
// on Casa-Libre (an account or a listing with the same phone / email / email domain).
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { dbFor } from '@/lib/db';
import { activeCountry } from '@/lib/adminCountry';
import { groupAgencies, matchCasaLibre } from '@/lib/agencySites';
import { isBusinessLead } from '@/lib/businessLeads';
// Website check results — bundled into the build: by website host, and by "key:<country>:<agency key>" for
// agencies without their own site (network office pages). Nov 25 site checker + Dec 1 agency re-check.
import SITE_CHECKS from '@/data/agencySiteChecks.json';
// The same agency under two keys, merged after a person's review (2026-12-01), per country.
import MERGES from '@/data/agencyMerges.json';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function selectAll(select, table, query, size = 1000) {
  const out = [];
  for (let off = 0; off < 100000; off += size) {
    const rows = await select(table, `${query}&limit=${size}&offset=${off}`);
    out.push(...rows);
    if (rows.length < size) break;
  }
  return out;
}

const siteChecks = async () => SITE_CHECKS || {};

export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const country = activeCountry();
  const { select } = dbFor(country);
  let rows;
  try {
    rows = (await selectAll(select, 'potential_leads', 'select=id,name,legal_name,category,phone,whatsapp,email,location,source,source_url&order=name.asc'))
      .filter((r) => !isBusinessLead(r));   // Businesses tab rows are not agencies
  } catch (e) {
    return NextResponse.json({ agencies: [], pending: true, detail: String(e.message || e), country });
  }
  const { agencies, independent } = groupAgencies(rows, { merges: MERGES[country] || {} });
  const [users, listings, checks] = await Promise.all([
    selectAll(select, 'users', 'select=phone,email&order=id.asc').catch(() => []),
    selectAll(select, 'properties', 'select=contact_phone&origin=eq.user&status=eq.published&contact_phone=not.is.null&order=id.asc').catch(() => []),
    siteChecks(),
  ]);
  matchCasaLibre(agencies, { users, listings });
  for (const a of agencies) {
    const c = (a.host && checks[a.host]) || checks[`key:${country}:${a.key}`] || null;
    a.site = c ? { checkedAt: c.checkedAt, ok: !!c.ok, listings: c.listings ?? null, page: c.page || null, status: c.status || 0 } : null;
  }
  return NextResponse.json({ agencies, independent, leads: rows.length, country, checkedSites: Object.keys(checks).length });
}
