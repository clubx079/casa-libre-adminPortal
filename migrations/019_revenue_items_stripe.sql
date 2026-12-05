-- Earnings ↔ Stripe (admin /earnings, lib/stripeRevenue.js). Run ONCE in EACH COUNTRY DB (PY, BO,
-- UY, VE, SV — where migration 018 created revenue_items), NOT in the control DB. Safe to re-run.
--   stripe_customer  on a PLAN row (e.g. CasaLimpia US$49 monthly): the Stripe customer id (cus_…)
--                    or the email they pay with. Every successful Stripe payment of that customer
--                    is then added automatically as its own row.
--   stripe_ref       on an automatic PAYMENT row: the Stripe charge id — one row per payment, never twice.
--   parent_id        on an automatic PAYMENT row: the plan it pays.
alter table public.revenue_items add column if not exists stripe_customer text;
alter table public.revenue_items add column if not exists stripe_ref text;
alter table public.revenue_items add column if not exists parent_id uuid;
create unique index if not exists revenue_items_stripe_ref_idx on public.revenue_items (stripe_ref) where stripe_ref is not null;
create index if not exists revenue_items_parent_idx on public.revenue_items (parent_id) where parent_id is not null;
