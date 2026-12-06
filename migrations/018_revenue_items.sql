-- Earnings → revenue that is NOT in `payments` (admin /earnings, lib/revenueItems.js):
-- service-partner ads (flat monthly fee, e.g. a cleaning company's ad), developer marketing
-- packages, bulk-portfolio listing fees billed by hand, Casa-Libre Pro subscriptions, anything
-- else. Entered by an admin on the Earnings page; never seeded.
--
-- Run ONCE in EACH COUNTRY DB (PY, BO, UY, VE, SV — the same DBs that hold `payments`), NOT in
-- the control DB. Safe to run more than once. Until it runs, the Earnings page shows the
-- automatic payments only, with a notice naming this file.
--
--   billing   monthly  → counts once per month from start_date until end_date (renewal / end) or today
--             one_time → counts once, in start_date's month (end_date optional)
--   status    paid / pending / overdue / cancelled. A pending entry whose due date has passed is
--             SHOWN as overdue by the page (computed; the stored value is not changed).
--   ad_campaign_id  the partner's ad in ad_campaigns (buyer-portal migration 031). No foreign key
--             so this runs even where 031 hasn't.

create table if not exists public.revenue_items (
  id uuid primary key default gen_random_uuid(),
  customer text not null,
  product_type text not null,
  package text,
  amount_usd numeric(12,2) not null check (amount_usd > 0),
  billing text not null default 'one_time' check (billing in ('monthly', 'one_time')),
  start_date date not null,
  end_date date,
  status text not null default 'pending' check (status in ('paid', 'pending', 'overdue', 'cancelled')),
  ad_campaign_id uuid,
  user_id uuid,
  notes text,
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint revenue_items_dates_chk check (end_date is null or end_date >= start_date)
);

create index if not exists revenue_items_start_idx on public.revenue_items (start_date desc);
create index if not exists revenue_items_status_idx on public.revenue_items (status);
create index if not exists revenue_items_ad_idx on public.revenue_items (ad_campaign_id) where ad_campaign_id is not null;

-- Only the admin server reads and writes it (secret key); the public site never sees it.
alter table public.revenue_items enable row level security;
