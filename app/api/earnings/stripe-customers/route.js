// GET /api/earnings/stripe-customers → the Stripe account's recent paying customers, to link a
// plan (e.g. CasaLimpia) in one click. Read-only. Same access as editing Earnings.
import { revenueRoute } from '@/lib/revenueItems';
import { recentStripeCustomers } from '@/lib/stripeRevenue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = revenueRoute(async () => recentStripeCustomers());
