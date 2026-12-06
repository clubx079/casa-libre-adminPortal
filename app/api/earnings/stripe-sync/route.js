// POST /api/earnings/stripe-sync → pull new Stripe payments of the Stripe-linked plans now
// (lib/stripeRevenue.js). Same access as editing Earnings.
import { revenueRoute, syncStripe } from '@/lib/revenueItems';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = revenueRoute(async ({ country }) => ({ ok: true, ...(await syncStripe(country, { force: true })) }));
