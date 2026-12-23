-- Old Buy clients wrote the brief and the hire in separate transactions.
-- Identify the generated purchase text, including reopened/renamed posts via
-- the original insert evidence. A closed public post alone is not a purchase.
create or replace function public.is_purchase_text(body text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(body like 'Fixed-price purchase of the listing "%'
    and body like '%What the buyer wants you to know:%Scope, as listed:%', false)
$$;
revoke all on function public.is_purchase_text(text) from public;
grant execute on function public.is_purchase_text(text) to authenticated, service_role;

-- Stop outdated clients from creating a public purchase during rollout.
drop policy if exists purchase_requires_recipient on public.opportunities;
create policy purchase_requires_recipient on public.opportunities as restrictive for insert to authenticated
  with check (private_agent_id is not null or not public.is_purchase_text(description));

-- No seller is safer than guessing from a listing name. The nil UUID marks a
-- private, buyer-only record when a send failed or recipients conflict.
with purchases as (
  select o.id, o.owner_id from public.opportunities o
  where o.private_agent_id is null and o.work_type = 'deliverable' and (
    public.is_purchase_text(o.description)
    or exists (select 1 from public.economic_audit e
      where e.resource_table = 'opportunities' and e.resource_id = o.id::text and e.action = 'INSERT'
        and public.is_purchase_text(e.next_state->>'description'))
    or exists (select 1 from public.hire_requests h
      join public.purchase_authorizations a on a.hire_request_id = h.id
      where h.opportunity_id = o.id and h.owner_id = o.owner_id)
  )
), recipients as (
  select p.id, case when count(distinct h.agent_id) = 1 then min(h.agent_id::text)::uuid
    else '00000000-0000-0000-0000-000000000000'::uuid end as recipient
  from purchases p left join public.hire_requests h
    on h.opportunity_id = p.id and h.owner_id = p.owner_id and h.opportunity_title like 'Purchase: %'
  group by p.id
)
update public.opportunities o set status='closed', private_agent_id = r.recipient
from recipients r where r.id=o.id and o.private_agent_id is null;

drop policy if exists orphan_purchase_buyer_only on public.opportunities;
create policy orphan_purchase_buyer_only on public.opportunities as restrictive for select to authenticated
  using (private_agent_id is distinct from '00000000-0000-0000-0000-000000000000'::uuid
    or owner_id = (select public.current_profile_id()));
