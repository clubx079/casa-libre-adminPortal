// Shared wrapper for the /api/developers/* routes: admin session → active country → handler;
// DevpackError → its HTTP status; a country DB without migration 028 → { pending: true }.
import 'server-only';
import { NextResponse } from 'next/server';
import { getSession } from './auth';
import { activeCountry } from './adminCountry';
import { isMissingTable } from './automationDb';
import { DevpackError } from './devpackData';

export function devpackRoute(handler) {
  return async (req, ctx) => {
    const session = getSession();
    if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const country = activeCountry();
    let body = {};
    if (req.method !== 'GET') body = await req.json().catch(() => ({}));
    try {
      const out = await handler({ req, params: ctx?.params || {}, session, country, by: String(session.email || session.name || 'admin').slice(0, 120), body });
      return NextResponse.json(out);
    } catch (e) {
      if (e instanceof DevpackError) {
        const { code, status, message, stack, ...extra } = e;
        return NextResponse.json({ error: code, ...extra }, { status });
      }
      if (isMissingTable(e)) return NextResponse.json({ pending: true, error: 'migration_pending' }, { status: 200 });
      return NextResponse.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 });
    }
  };
}
