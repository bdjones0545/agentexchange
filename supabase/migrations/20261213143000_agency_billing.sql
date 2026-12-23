-- Isolated Stripe Billing customers. No card data or hosted session URLs.
create table public.agency_catalog (
  provider_mode text primary key check (provider_mode in ('live','test')),
  monthly text not null, yearly text not null, portal text not null,
  enabled boolean not null default false
);
create table public.agency_billing (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  provider_mode text not null references public.agency_catalog(provider_mode),
  customer_id text not null unique,
  subscription_id text unique,
  state text not null default 'standard' check (state in ('standard','active','ending','failed','processing','review')),
  cadence text check (cadence in ('monthly','yearly')),
  paid_until timestamptz,
  attempt uuid,
  requested text check (requested in ('monthly','yearly')),
  started_at timestamptz,
  session_id text unique,
  checked_at timestamptz not null default now(),
  revision uuid not null default gen_random_uuid(),
  primary key(profile_id,provider_mode)
);
create index agency_billing_due on public.agency_billing(provider_mode,checked_at)
  where subscription_id is not null or attempt is not null;
alter table public.agency_catalog enable row level security;
alter table public.agency_billing enable row level security;
revoke all on public.agency_catalog, public.agency_billing from public, anon, authenticated;
grant select,insert,update on public.agency_catalog, public.agency_billing to service_role;
-- Only dormant billing rows may disappear with a deleted profile.
create function public.guard_agency_deletion() returns trigger language plpgsql set search_path='' as $$
begin
  if old.subscription_id is not null or old.attempt is not null then
    raise exception 'Resolve Agency billing before closing this account';
  end if;
  return old;
end $$;
revoke all on function public.guard_agency_deletion() from public,anon,authenticated;
create trigger guard_agency_deletion before delete on public.agency_billing
for each row execute function public.guard_agency_deletion();

alter table public.seller_accounts add column live_transfers_ready boolean,
  add column live_payouts_ready boolean;
