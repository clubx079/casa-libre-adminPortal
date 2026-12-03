// Wrapper for /api/ads/*: admin session → active country → handler. AdError → its status;
// a country DB without migration 031 → { pending: true }.
import 'server-only';
import { NextResponse } from 'next/server';
import { getSession } from './auth';
import { activeCountry } from './adminCountry';
import { isMissingTable } from './automationDb';
import { AdError } from './adsData';

export function adsRoute(handler) {
  return async (req, ctx) => {
    const session = getSession();
    if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const country = activeCountry();
    let body = {};
    if (req.method !== 'GET' && req.method !== 'DELETE' && !(req.headers.get('content-type') || '').includes('multipart/form-data')) body = await req.json().catch(() => ({}));
    try {
      const out = await handler({ req, params: ctx?.params || {}, session, country, by: String(session.email || session.name || 'admin').slice(0, 120), body });
      return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
    } catch (e) {
      if (e instanceof AdError) {
        const { code, status, message, stack, ...extra } = e;
        return NextResponse.json({ error: code, ...extra }, { status });
      }
      if (isMissingTable(e)) return NextResponse.json({ pending: true, error: 'migration_pending', country }, { status: 200 });
      return NextResponse.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 });
    }
  };
}
