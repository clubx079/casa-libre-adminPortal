// Developer Packages, Phase 1: price quote for the plan & payment screen (front-end only).
// Pure functions, no imports, so tests can run them directly.
//
// Rules (all amounts in US$, rounded to cents) — Roland's directive: "Prepay: 6 months = 10% off,
// 12 months = 15% off, charged up front" (owner 2026-12-07: it was billed month by month before):
//  - The plan's list price is per month (plan.priceUsd).
//  - Monthly (1 month): charged every month at the list price; the plan's minimum (Destacado: 3
//    months) is a commitment billed month by month.
//  - 6 / 12 months: the whole period is CHARGED UP FRONT at the term price (list − 10% / −15% per
//    month) and renews every 6 / 12 months at the same up-front price.
//  - The commitment is never shorter than the plan's minimum (plan.minMonths).
//  - Coupon FUNDADOR (Roland: "50% off for 3 months. It needs a 6-month term"): 50% off the LIST
//    price for the first 3 months, with a commitment of at least founding.minTerm (6) months.
//    Monthly + FUNDADOR = a 6-month commitment billed month by month (owner 2026-12-07, Roland's
//    acceptance check: "pays US$399 with FUNDADOR, and is charged US$199.50"). On a 6 / 12-month
//    up-front term the coupon replaces the term discount in its 3 months (they don't stack: 50% >
//    10%/15%), as a one-time discount on the first charge.
//
// Acceptance example (Roland): Destacado (US$399), Monthly, FUNDADOR
//   months 1-3: 399 × 0.5 = 199.50 each (charged today: 199.50), months 4-6: 399 each;
//   6-month commitment (cancel blocked until then), then month to month at 399.
// Up-front example: Destacado, 6-month term, FUNDADOR
//   charged today: 3 × 199.50 + 3 × 359.10 = 1675.80 (covers 6 months), then 2154.60 every 6 months.
//
// quote() → { schedule (month by month), billingMonths (1 / 6 / 12: months one charge covers),
//   upfront, today (the first charge), periodPrice (each later charge), total (the commitment),
//   termPrice (per month), couponPrice, commitMonths, coupon, error, valid }

export const cents = (n) => Math.round(n * 100) / 100;
export const usd = (n) => `US$${cents(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * @param plan     one of PLANS
 * @param prepay   one of PREPAY ({ months, pct })
 * @param code     coupon text typed by the user ('' = none)
 * @param founding FOUNDING ({ code, pct, months, minTerm, perCountry, used })
 */
export function quote(plan, prepay, code, founding) {
  const typed = String(code || '').trim().toUpperCase();
  const out = { plan, prepay, list: plan.priceUsd, commitMonths: Math.max(prepay.months, plan.minMonths), coupon: null, error: null, schedule: [], today: 0, total: 0 };
  if (plan.comingSoon) out.error = 'unavailable';

  let couponOn = false;
  if (typed) {
    if (!founding || typed !== founding.code) out.error = out.error || 'unknown';
    else if (founding.used >= founding.perCountry) out.error = out.error || 'soldOut';
    else { couponOn = true; out.coupon = founding; }
  }
  // FUNDADOR "needs a 6-month term": on Monthly that is a 6-month commitment, billed month by month
  if (couponOn) out.commitMonths = Math.max(out.commitMonths, Number(founding.minTerm) || 0);

  const termPrice = cents(plan.priceUsd * (1 - prepay.pct / 100));
  const couponPrice = couponOn ? cents(plan.priceUsd * (1 - founding.pct / 100)) : null;
  // On an up-front term the coupon is a one-time discount on the first charge, so it can only cover
  // the months that charge pays for (the admin also keeps coupon months ≤ 6).
  const couponMonths = couponOn ? (prepay.months > 1 ? Math.min(Number(founding.months) || 0, prepay.months) : Number(founding.months) || 0) : 0;
  for (let m = 1; m <= out.commitMonths; m++) {
    const useCoupon = couponOn && m <= couponMonths && couponPrice < termPrice;
    out.schedule.push({ month: m, amount: useCoupon ? couponPrice : termPrice, kind: useCoupon ? 'coupon' : prepay.pct ? 'term' : 'list' });
  }
  // one charge covers `billingMonths` months: 1 = monthly, 6 / 12 = up front
  out.billingMonths = Math.max(1, Number(prepay.months) || 1);
  out.upfront = out.billingMonths > 1;
  out.today = cents(out.schedule.slice(0, out.billingMonths).reduce((s, r) => s + r.amount, 0));
  out.periodPrice = cents(termPrice * out.billingMonths);
  out.total = cents(out.schedule.reduce((s, r) => s + r.amount, 0));
  out.termPrice = termPrice;
  out.couponPrice = couponPrice;
  out.valid = !out.error;
  return out;
}

// Group consecutive months with the same charge: [{ from, to, amount, kind }]
export function scheduleRanges(schedule) {
  const out = [];
  for (const r of schedule) {
    const last = out[out.length - 1];
    if (last && last.amount === r.amount && last.kind === r.kind) last.to = r.month;
    else out.push({ from: r.month, to: r.month, amount: r.amount, kind: r.kind });
  }
  return out;
}
