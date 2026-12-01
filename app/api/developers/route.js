// GET /api/developers?view=approvals → { developers, projects, pending: { developers, projects }, mode }
// GET /api/developers?view=accounts  → { developers: [...with subscription, invoices, projects, enquiries], plans, founding, mode }
// Active country only (cookie cl_admin_country). lib/devpackData.js.
import { devpackRoute } from '@/lib/devpackHttp';
import { loadApprovals, loadAccounts } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = devpackRoute(async ({ req, country }) => {
  const view = new URL(req.url).searchParams.get('view');
  return view === 'accounts' ? loadAccounts(country) : loadApprovals(country);
});
