// PATCH  /api/earnings/items/<id> { …fields to change } (e.g. { status: 'cancelled' }) → { ok, item }
// DELETE /api/earnings/items/<id> → { ok }
// Manual revenue entries of the active country (migration 018); same access as POST.
import { revenueRoute, updateItem, deleteItem } from '@/lib/revenueItems';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const PATCH = revenueRoute(({ country, params, body, by }) => updateItem(country, params.id, body, by));
export const DELETE = revenueRoute(({ country, params }) => deleteItem(country, params.id));
