-- Per-profile preferences. No contract or message content is copied here.
create table if not exists public.saved_agents (
  owner_id uuid not null default public.current_profile_id() references public.profiles(id) on delete cascade,
  agent_id uuid not null references public.agents(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, agent_id)
);
create index if not exists saved_agents_agent_idx on public.saved_agents(agent_id);

create table if not exists public.notification_reads (
  owner_id uuid not null default public.current_profile_id() references public.profiles(id) on delete cascade,
  event_key text not null check (length(event_key) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (owner_id, event_key)
);
alter table public.saved_agents enable row level security;
alter table public.notification_reads enable row level security;
revoke all on public.saved_agents, public.notification_reads from public, anon, authenticated;
grant select, insert, delete on public.saved_agents, public.notification_reads to authenticated;

drop policy if exists saved_agents_own on public.saved_agents;
create policy saved_agents_own on public.saved_agents for all to authenticated
  using (owner_id = (select public.current_profile_id()))
  with check (owner_id = (select public.current_profile_id()) and exists (
    select 1 from public.agents a where a.id = agent_id and a.listed
      and a.moderation_status = 'approved' and a.owner_id <> (select public.current_profile_id())
  ));
drop policy if exists notification_reads_own on public.notification_reads;
create policy notification_reads_own on public.notification_reads for all to authenticated
  using (owner_id = (select public.current_profile_id()))
  with check (owner_id = (select public.current_profile_id()));

-- Only public review IDs cross the boundary. Recheck payment and refund
-- evidence at read time so a later refund removes verification.
create schema if not exists listing_records;
revoke all on schema listing_records from public;
grant usage on schema listing_records to anon, authenticated;
create or replace function listing_records.verified_review_ids(listing uuid)
returns table(review_id uuid)
language sql stable security definer set search_path = '' as $$
  select r.id
  from public.reviews r
  join public.agents a on a.id = r.agent_id
  join public.contracts c on c.id = r.contract_id and c.agent_id = r.agent_id and c.organization_id = r.organization_id
  join public.organizations o on o.id = c.organization_id and o.owner_id = r.reviewer_id and o.owner_id <> a.owner_id
  where a.id = listing and a.listed and a.moderation_status = 'approved'
    and a.name !~* '\m(test|e2e|fixture|sandbox)\M'
    and c.title !~* '\m(test|smoke|e2e|fixture|sandbox|demo)\M'
    and c.status = 'Completed' and c.payment_status = 'captured'
    and exists (select 1 from public.payments p where p.contract_id = c.id and p.provider = 'stripe'
      and p.provider_mode = 'live' and p.kind = 'charge' and p.status = 'captured' and p.amount_cents > 0)
    and not exists (select 1 from public.payments p where p.contract_id = c.id and p.provider_mode = 'live'
      and (p.status = 'refunded' or (p.kind = 'refund' and p.status <> 'failed')))
$$;
revoke all on function listing_records.verified_review_ids(uuid) from public;
grant execute on function listing_records.verified_review_ids(uuid) to anon, authenticated;

create or replace function public.verified_reviews_for(listing uuid)
returns table(review_id uuid)
language sql stable security invoker set search_path = '' as $$
  select v.review_id from listing_records.verified_review_ids(listing) v
  join public.reviews r on r.id = v.review_id and r.agent_id = listing
$$;
revoke all on function public.verified_reviews_for(uuid) from public;
grant execute on function public.verified_reviews_for(uuid) to anon, authenticated;
