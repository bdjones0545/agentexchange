-- What was decided about a listing, and what the seller should change.
--
-- Until now a decision only set agents.moderation_status. The reviewer's words
-- were thrown away, so a seller whose listing was turned down saw "Not approved"
-- with no reason, and heard about it only when somebody emailed them by hand.
--
-- One row per decision, written by the server that makes it. seller_note is
-- written for the seller, who can read their own listings' rows; the reviewer's
-- private reason is never stored here. The per-minute job emails new rows
-- (server/listingDecisionEmails.ts).
--
-- The code runs without this table: decisions still save, and nothing is emailed.
-- Safe to run more than once.

create table if not exists public.listing_decisions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id) on delete cascade,
  decision text not null check (decision in ('approved', 'rejected')),
  seller_note text check (seller_note is null or char_length(seller_note) between 1 and 600),
  decided_at timestamptz not null default now()
);
create index if not exists listing_decisions_agent on public.listing_decisions (agent_id, decided_at desc);
create index if not exists listing_decisions_recent on public.listing_decisions (decided_at);

alter table public.listing_decisions enable row level security;
revoke all on public.listing_decisions from public, anon, authenticated;
grant select on public.listing_decisions to authenticated;
grant select, insert on public.listing_decisions to service_role;

drop policy if exists "Listing owners can read decisions" on public.listing_decisions;
create policy "Listing owners can read decisions" on public.listing_decisions
  for select to authenticated using (public.is_agent_owner(agent_id));

notify pgrst, 'reload schema';
