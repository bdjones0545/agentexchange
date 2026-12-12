-- ---------------------------------------------------------------------------
-- One-step Buy: the buyer's consent to a card hold when the seller accepts.
--
-- "Buy for $X" on a fixed-price listing sends a hire request and, in the same
-- visit, records the buyer's agreement that the platform may place a hold of
-- the price plus the service fee on their saved card once the seller accepts.
-- One row per hire request: the card, the exact amounts, and the deadline
-- (24 hours) after which an unanswered order is cancelled. server/purchases.ts
-- places the hold off-session from this row and records the outcome here.
--
-- The service role writes; the buyer can read their own rows. A deleted
-- account takes its rows with it: a consent to hold a card must not outlive
-- the account. The hold itself, once placed, lives in payments as before.
--
-- Additive and safe to run more than once. Apply it before the deploy that
-- uses it: until then the Buy window's consent step fails, the order is not
-- sent, and the buyer is told to try again.
-- ---------------------------------------------------------------------------
create table if not exists public.purchase_authorizations (
  hire_request_id uuid primary key references public.hire_requests(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  payment_method_id text not null,
  card_brand text,
  card_last4 text,
  -- The listed price, which becomes the contract's agreed price.
  amount_cents integer not null check (amount_cents > 0),
  -- What the hold is for: the price plus the buyer's service fee.
  total_cents integer not null check (total_cents >= amount_cents),
  currency text not null default 'USD',
  expires_at timestamptz not null,
  status text not null default 'awaiting_seller'
    check (status in ('awaiting_seller', 'held', 'hold_failed', 'skipped', 'declined', 'expired')),
  contract_id uuid references public.contracts(id) on delete set null,
  payment_intent_id text,
  attempts integer not null default 0,
  failure text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_authorizations_open
  on public.purchase_authorizations (expires_at) where status = 'awaiting_seller';

alter table public.purchase_authorizations enable row level security;
revoke all on public.purchase_authorizations from public, anon, authenticated;
-- Explicit, because tables created in public after 2026-10-30 get no default grant.
grant select on table public.purchase_authorizations to authenticated;
grant select, insert, update on table public.purchase_authorizations to service_role;
drop policy if exists purchase_authorizations_buyer_read on public.purchase_authorizations;
create policy purchase_authorizations_buyer_read on public.purchase_authorizations
  for select to authenticated using (profile_id = public.current_profile_id());
