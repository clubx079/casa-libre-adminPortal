// PATCH /api/developers/subscriptions/<id> { zone, zoneCity } → the subscription's sponsored zone
// ("Patrocinado" top 3 in that zone's searches). Empty zone clears it. → { ok, subscription, revalidate }
import { devpackRoute } from '@/lib/devpackHttp';
import { setSubscriptionZone } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const PATCH = devpackRoute(({ country, params, body }) => setSubscriptionZone(country, { subscriptionId: params.id, zone: body.zone, zoneCity: body.zoneCity ?? body.zone_city }));
