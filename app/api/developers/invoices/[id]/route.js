// POST /api/developers/invoices/<id> { action: 'paid' | 'void' }
//   paid → invoice paid + period; subscription core.paidPatch (period from the last end or now,
//          one month; commitment_end on the first payment); FUNDADOR first activation →
//          developers.founding/founding_until; website revalidated.
//          → { ok, invoice, subscription, developer, period, first, revalidate }
//          reason 'upgrade' (migration 039, created by the website for a bank-transfer upgrade):
//          the plan becomes invoice.plan_code now (previous_plan_code, plan_changed_at, pending
//          downgrade cleared), projects paused for the plan limit come back up to the new limit,
//          website revalidated, developer emailed; the paid period does not move.
//          → { ok, invoice, subscription, upgrade: { from, to }, unpaused, stillPaused, units, revalidate, email }
//   void → { ok, invoice }   (open bank invoices only)
import { devpackRoute } from '@/lib/devpackHttp';
import { markInvoicePaid, voidInvoice, DevpackError } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = devpackRoute(({ country, params, body, by }) => {
  if (body.action === 'paid') return markInvoicePaid(country, { invoiceId: params.id, by });
  if (body.action === 'void') return voidInvoice(country, { invoiceId: params.id });
  throw new DevpackError('unknown_action');
});
