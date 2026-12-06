// GET /api/developers/leads → New development leads for the active country (lib/devLeads.js):
// { leads, clicks, byProject, totals, pending, trackingPending }. Page: /developers/leads.
import { devpackRoute } from '@/lib/devpackHttp';
import { loadDevLeads } from '@/lib/devLeads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = devpackRoute(async ({ country }) => loadDevLeads(country));
