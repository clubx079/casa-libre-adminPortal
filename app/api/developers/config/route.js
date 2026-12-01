// GET /api/developers/config → { config (normalized), row, spots: [{ country, code, perCountry, used, left }] }
// PUT /api/developers/config { mode, allowEmails, plans: [{ code, priceUsd, … }], prepay: { 6: pct, 12: pct },
//                              founding: { code, pct, months, minTerm, perCountry, badgeMonths, active } }
//     → validated (numbers ≥ 0, pct 0–100), saved with updated_by/updated_at, website revalidated.
//     → { ok, config, row, revalidate } | 400 { error: 'invalid', errors: [field…] }
import { devpackRoute } from '@/lib/devpackHttp';
import { readConfigRow, saveConfig, foundingSpots } from '@/lib/devpackData';
import { normalizeConfig } from '@/lib/devpackCore';
import { dbFor } from '@/lib/db';
import { canAccessCountry } from '@/lib/adminCountry';
import { COUNTRY_CODES } from '@/lib/devpackAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = devpackRoute(async ({ country }) => {
  const row = await readConfigRow(dbFor(country));
  const spots = await foundingSpots(COUNTRY_CODES.filter((c) => canAccessCountry(c)));
  return { country, config: normalizeConfig(row), row, spots };
});

export const PUT = devpackRoute(({ country, body, by }) => saveConfig(country, body, by));
