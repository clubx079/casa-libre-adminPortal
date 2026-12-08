// GET  /api/developers/sales-leads → { leads } — the "Contact sales for pricing" form on the website's
//      /para-desarrolladores page (buyer migration 042, table dev_sales_leads), newest first, active country.
// PATCH { id, status } → set new | contacted | won | lost | spam.
// DELETE { id } → remove the lead for good (owner 2026-12-08).
// Page: /developers/sales-leads. Without migration 042 → { pending: true } (devpackRoute).
import { devpackRoute } from '@/lib/devpackHttp';
import { dbFor } from '@/lib/db';
import { DevpackError } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SALES_STATUSES = ['new', 'contacted', 'won', 'lost', 'spam'];
const COLS = 'id,created_at,name,company,email,phone,tier,lang,page_url,is_bot,bot_reasons,emailed_team,followed_up,status,note';

export const GET = devpackRoute(async ({ country }) => {
  const leads = await dbFor(country).select('dev_sales_leads', `select=${COLS}&order=created_at.desc&limit=1000`);
  return { leads: leads || [] };
});

export const PATCH = devpackRoute(async ({ country, body }) => {
  const id = String(body.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DevpackError('bad_id', 400);
  const patch = {};
  if (body.status !== undefined) { if (!SALES_STATUSES.includes(body.status)) throw new DevpackError('bad_status', 400); patch.status = body.status; }
  if (body.note !== undefined) patch.note = String(body.note || '').slice(0, 1000) || null;
  await dbFor(country).update('dev_sales_leads', `id=eq.${id}`, patch, { returning: 'minimal' });
  return { ok: true };
});

export const DELETE = devpackRoute(async ({ country, body }) => {
  const id = String(body.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DevpackError('bad_id', 400);
  await dbFor(country).remove('dev_sales_leads', `id=eq.${id}`);
  return { ok: true };
});
