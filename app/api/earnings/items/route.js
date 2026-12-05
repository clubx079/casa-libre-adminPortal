// POST /api/earnings/items { customer, product_type, package?, amount_usd, billing, start_date,
//   end_date?, status?, ad_campaign_id?, notes? } → { ok, item } | 400 { error: 'invalid', errors }
// Manual revenue in the active country's revenue_items (migration 018). Super Admins and admins
// whose page access includes Earnings only (lib/revenueItems.js → revenueRoute).
import { revenueRoute, createItem } from '@/lib/revenueItems';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = revenueRoute(({ country, body, by }) => createItem(country, body, by));
