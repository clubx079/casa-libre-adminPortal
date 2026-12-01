// POST /api/developers/invoices { developerId, note? } → a bank-transfer invoice for the developer's
// open subscription: amount = core.amountForMonth(sub.quote, paid invoices + 1), number
// CL-DEV-<year>-NNNN (sequential in this country), due in 7 days; emailed to the developer.
// → { ok, invoice, month, email }
import { devpackRoute } from '@/lib/devpackHttp';
import { createBankInvoice } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = devpackRoute(({ country, body, by }) => createBankInvoice(country, { developerId: body.developerId, note: body.note, by }));
