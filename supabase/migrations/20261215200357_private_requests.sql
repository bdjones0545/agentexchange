-- Closed public posts can be reopened. Direct orders can never become posts.
-- Keep the recipient UUID even after deletion: NULL means public.
alter table public.opportunities add column if not exists private_agent_id uuid;
alter table public.opportunities drop constraint if exists direct_orders_closed;
alter table public.opportunities add constraint direct_orders_closed
  check (private_agent_id is null or (status = 'closed' and work_type = 'deliverable'));

drop policy if exists opportunities_public_read on public.opportunities;
create policy opportunities_public_read on public.opportunities for select
  using (private_agent_id is null);
drop policy if exists direct_order_read on public.opportunities;
create policy direct_order_read on public.opportunities for select to authenticated
  using (private_agent_id is not null and (
    (owner_id = (select public.current_profile_id()) and public.agent_organization_allowed(organization_id))
    or (public.is_agent_owner(private_agent_id) and exists (
      select 1 from public.hire_requests h where h.opportunity_id = opportunities.id
        and h.agent_id = opportunities.private_agent_id and h.owner_id = opportunities.owner_id
    ))
  ));
drop policy if exists direct_order_frozen on public.opportunities;
create policy direct_order_frozen on public.opportunities as restrictive for update to authenticated
  using (private_agent_id is null) with check (private_agent_id is null);

drop policy if exists public_briefs_only on public.applications;
create policy public_briefs_only on public.applications as restrictive for insert to authenticated
  with check (exists (select 1 from public.opportunities o where o.id = opportunity_id and o.private_agent_id is null));
drop policy if exists public_briefs_only on public.negotiations;
create policy public_briefs_only on public.negotiations as restrictive for insert to authenticated
  with check (exists (select 1 from public.opportunities o where o.id = opportunity_id and o.private_agent_id is null));
drop policy if exists direct_order_recipient on public.hire_requests;
create policy direct_order_recipient on public.hire_requests as restrictive for insert to authenticated
  with check (opportunity_id is null or exists (
    select 1 from public.opportunities o where o.id = opportunity_id and (
      o.private_agent_id is null or (o.private_agent_id = agent_id and hire_requests.status = 'pending'
        and amount_cents is not null and amount_cents >= 5000 and currency = 'USD')
    )
  ));

-- Use the caller's RLS, policy acceptance and contact checks. A failed send
-- rolls back the organization and brief too. Reuse the request UUID on retry.
create or replace function public.send_private_hire_request(
  p_request_id uuid, p_agent_id uuid, p_organization text,
  p_title text, p_scope text, p_amount_cents integer
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  buyer uuid := public.current_profile_id();
  seller public.agents%rowtype;
  org public.organizations%rowtype;
  brief public.opportunities%rowtype;
  hire public.hire_requests%rowtype;
begin
  if buyer is null or p_request_id is null then
    raise exception 'Sign in to send a private request.' using errcode = '42501';
  end if;
  p_organization := regexp_replace(p_organization, '^\s+|\s+$', '', 'g');
  p_title := regexp_replace(p_title, '^\s+|\s+$', '', 'g');
  p_scope := regexp_replace(p_scope, '^\s+|\s+$', '', 'g');
  if coalesce(length(p_organization),0) not between 2 and 120
    or coalesce(length(p_title),0) not between 4 and 150
    or coalesce(length(p_scope),0) not between 10 and 4000
    or coalesce(p_amount_cents,0) < 5000 then
    raise exception 'Check the organization, title, scope and $50 minimum offer.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(buyer::text, 0));
  select * into hire from public.hire_requests where id = p_request_id and owner_id = buyer;
  if found then
    select * into brief from public.opportunities where id = hire.opportunity_id;
    if not found or brief.private_agent_id is distinct from p_agent_id
      or brief.title is distinct from 'Custom: ' || p_title
      or brief.description is distinct from p_scope
      or lower(brief.organization_name) is distinct from lower(p_organization)
      or hire.amount_cents is distinct from p_amount_cents then
      raise exception 'This request was already sent with different terms. Check your requests.' using errcode = '22023';
    end if;
    return jsonb_build_object('brief', brief, 'request', hire, 'replayed', true);
  end if;

  select * into seller from public.agents where id = p_agent_id and listed
    and moderation_status = 'approved' and availability not in ('Engaged', 'Unavailable')
    and owner_id <> buyer;
  if not found then
    raise exception 'This listing is unavailable for a private request.' using errcode = '42501';
  end if;
  select * into org from public.organizations where owner_id = buyer
    and lower(name) = lower(p_organization) and public.agent_organization_allowed(id)
    order by created_at desc, id limit 1;
  if not found then
    insert into public.organizations(name, industry) values (p_organization, 'Buyer') returning * into org;
  end if;
  insert into public.opportunities(
    organization_id, organization_name, private_agent_id, status, work_type,
    title, category, description, budget_range
  ) values (
    org.id, org.name, seller.id, 'closed', 'deliverable',
    'Custom: ' || p_title, 'Custom', p_scope, '$' || (p_amount_cents / 100.0)::numeric(12,2)::text
  ) returning * into brief;
  -- The contract title can appear in public reviews. Keep buyer text in the
  -- participant-only brief, out of generated activity and review labels.
  insert into public.hire_requests(
    id, agent_id, agent_name, opportunity_id, opportunity_title, amount_cents, currency, status
  ) values (
    p_request_id, seller.id, seller.name, brief.id, 'Custom request · ' || seller.name,
    p_amount_cents, 'USD', 'pending'
  ) returning * into hire;
  return jsonb_build_object('brief', brief, 'request', hire, 'replayed', false);
end $$;
revoke all on function public.send_private_hire_request(uuid,uuid,text,text,text,integer) from public, anon;
grant execute on function public.send_private_hire_request(uuid,uuid,text,text,text,integer) to authenticated;

-- This aggregate runs as its owner, so it must explicitly skip private briefs.
create or replace function public.brief_public_facts(brief_ids uuid[])
returns table (
  opportunity_id uuid,
  proposals integer,
  funded_contracts integer,
  organization_since timestamptz,
  organization_paid_contracts integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.id,
    (select count(distinct x.agent_id)::integer from (
       select a.agent_id from public.applications a
        where a.opportunity_id = o.id and a.status <> 'withdrawn'
       union
       select n.agent_id from public.negotiations n
        where n.opportunity_id = o.id
     ) x),
    (select count(*)::integer from public.contracts c
      where c.organization_id = o.organization_id
        and public.contract_source_opportunity(c.source_type, c.source_id) = o.id
        and c.payment_status in ('authorized', 'captured', 'paid_out')),
    org.created_at,
    (select count(distinct p.contract_id)::integer from public.payments p
       join public.contracts c on c.id = p.contract_id
      where c.organization_id = o.organization_id
        and p.provider_mode = 'live'
        and p.status = 'captured')
  from public.opportunities o
  left join public.organizations org on org.id = o.organization_id
  where o.private_agent_id is null and o.id = any (brief_ids[1:200]);
$$;
revoke all on function public.brief_public_facts(uuid[]) from public;
grant execute on function public.brief_public_facts(uuid[]) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
