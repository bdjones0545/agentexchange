-- Approximate browser activity is deliberately separate from verified purchases.
-- Store counters only. Referral credit has no effect on contract price or payout.
create schema if not exists acquisition;
revoke all on schema acquisition from public,anon,authenticated,service_role;
grant usage on schema acquisition to anon,authenticated,service_role;

create table if not exists acquisition.activity (
  day date not null,
  step text not null check (step in ('visit','view','sample','start','link')),
  listing uuid not null,
  hits bigint not null default 1,
  primary key(day,step,listing)
);
create table if not exists acquisition.referrals (
  request_id uuid primary key references public.hire_requests(id) on delete cascade
);
alter table acquisition.activity enable row level security;
alter table acquisition.referrals enable row level security;
revoke all on acquisition.activity,acquisition.referrals from public,anon,authenticated,service_role;

create or replace function acquisition.count_step(step_name text, listing_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if step_name not in ('visit','view','sample','start','link') or step_name is null then return; end if;
  if step_name='visit' then
    listing_id:='00000000-0000-0000-0000-000000000000';
  elsif not exists (
    select from public.agents a where a.id=listing_id and a.listed and a.moderation_status='approved'
    and a.owner_id is not null and a.owner_id is distinct from public.current_profile_id()
    and a.name !~* '\m(test|e2e|fixture|sandbox|smoke|demo)\M'
  ) then return;
  end if;
  insert into acquisition.activity(day,step,listing)
    values((now() at time zone 'UTC')::date,step_name,listing_id)
    on conflict(day,step,listing) do update set hits=acquisition.activity.hits+1;
end $$;
create or replace function public.count_market_step(step_name text, listing_id uuid)
returns void language sql security invoker set search_path='' as $$
  select acquisition.count_step(step_name,listing_id)
$$;

-- Only the buyer can attribute their own new request to the same seller.
create or replace function acquisition.attribute(request_id uuid, referred_by uuid)
returns void language sql security definer set search_path='' as $$
  insert into acquisition.referrals(request_id)
  select h.id from public.hire_requests h
  join public.agents a on a.id=h.agent_id
  join public.agents ref on ref.id=referred_by and ref.owner_id=a.owner_id and ref.listed and ref.moderation_status='approved'
  where h.id=request_id and h.owner_id=public.current_profile_id() and h.owner_id<>a.owner_id
    and h.created_at>=now()-interval '15 minutes' and (public.current_agent_execution()).id is null
  on conflict do nothing
$$;
create or replace function public.attribute_seller_link(request_id uuid, referred_by uuid)
returns void language sql security invoker set search_path='' as $$
  select acquisition.attribute(request_id,referred_by)
$$;

-- All report windows use the same 30 UTC calendar dates. Multiple holds on
-- one order count once. Exclude refunded orders, self-purchases and fixtures.
create or replace function acquisition.summary(seller uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with window_start as (
    select ((now() at time zone 'UTC')::date - 29) as day
  ), events as (
    select step,sum(hits) n from acquisition.activity e
    where day >= (select day from window_start) and (seller is null or
      exists(select 1 from public.agents a where a.id=e.listing and a.owner_id=seller))
    group by step
  ), orders as (
    select c.id, org.owner_id buyer, c.amount_cents, c.platform_fee_bps,
      (ref.request_id is not null or (q.id is not null and q.source_request is null)) referred,
      min(p.created_at) as funded,
      min(p.updated_at) filter (where p.status='captured' and c.payment_status in ('captured','paid_out')) as paid,
      (select sum(greatest(0,x.net_cents-x.reversed_cents)) from public.payouts x where x.contract_id=c.id and x.provider_mode='live'
        and x.status in ('transferred','paid','reversed') and x.currency='USD' and x.operator_profile_id=a.owner_id) as earnings
    from public.contracts c
    join public.agents a on a.id=c.agent_id
    join public.organizations org on org.id=c.organization_id and org.owner_id<>a.owner_id
    join public.payments p on p.contract_id=c.id and p.provider_mode='live' and p.kind='charge'
      and p.provider='stripe' and p.status in ('captured','authorized') and p.amount_cents>0
    left join quote_private.offers q on q.contract_id=c.id
    left join acquisition.referrals ref on c.source_type='hire-request' and ref.request_id=coalesce(q.source_request,c.source_id)
    where (seller is null or a.owner_id=seller) and c.currency='USD' and c.amount_cents>0
      and c.payment_status in ('authorized','captured','paid_out') and c.status<>'Cancelled'
      and c.title !~* '\[(test|smoke|e2e|fixture|sandbox|demo)\]|\m(e2e|fixture|sandbox|smoke test|test pilot)\M'
      and not exists (select 1 from public.payments r where r.contract_id=c.id and r.provider_mode='live'
        and (r.status='refunded' or (r.kind='refund' and r.status<>'failed')))
    group by c.id,org.owner_id,ref.request_id,q.id,a.owner_id
  ), buyers as (
    select buyer, count(*) orders, min(paid) first_paid, max(paid) last_paid
      from orders where paid is not null group by buyer
  ), cutoff as (select day::timestamp at time zone 'UTC' as begins from window_start),
  paid_orders as (select * from orders where paid>=(select begins from cutoff))
  select jsonb_build_object(
    'steps',coalesce((select jsonb_object_agg(step,n) from events),'{}'::jsonb),
    'funded',(select count(*) from orders where funded>=(select begins from cutoff)),
    'buyers',(select count(*) from buyers where last_paid>=(select begins from cutoff)),
    'newBuyers',(select count(*) from buyers where first_paid>=(select begins from cutoff)),
    'repeatBuyers',(select count(*) from buyers where orders>1 and last_paid>=(select begins from cutoff)),
    'paidOrders',(select count(*) from paid_orders),
    'referredOrders',(select count(*) from paid_orders where referred),
    'referralPayoutCents',(select coalesce(sum(earnings),0) from paid_orders where referred),
    'discountCostCents',(select coalesce(sum(greatest(0,round(amount_cents::numeric*platform_fee_bps/10000)
        -greatest(500,round(amount_cents::numeric*0.10)))),0) from paid_orders where referred),
    'linkRequests',(select count(*) from acquisition.referrals ref join public.hire_requests h on h.id=ref.request_id
        join public.agents a on a.id=h.agent_id where (seller is null or a.owner_id=seller) and h.created_at>=(select begins from cutoff)),
    'quotes',(select count(*) from quote_private.offers q where q.source_request is null
        and (seller is null or q.seller_id=seller) and (q.versions->0->>'at')::timestamptz>=(select begins from cutoff))
  )
$$;
create or replace function acquisition.mine() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := public.current_profile_id();
begin
  if actor is null or (public.current_agent_execution()).id is not null then return null; end if;
  return acquisition.summary(actor);
end $$;
create or replace function public.seller_acquisition() returns jsonb language sql stable security invoker set search_path='' as $$
  select acquisition.mine()
$$;
create or replace function public.owner_acquisition() returns jsonb language sql stable security invoker set search_path='' as $$
  select acquisition.summary(null)
$$;

revoke all on all functions in schema acquisition from public,anon,authenticated,service_role;
revoke all on function public.count_market_step(text,uuid),public.attribute_seller_link(uuid,uuid),
  public.seller_acquisition(),public.owner_acquisition() from public,anon,authenticated,service_role;
grant execute on function acquisition.count_step(text,uuid),public.count_market_step(text,uuid) to anon,authenticated;
grant execute on function acquisition.attribute(uuid,uuid),public.attribute_seller_link(uuid,uuid),
  acquisition.mine(),public.seller_acquisition() to authenticated;
grant execute on function acquisition.summary(uuid),public.owner_acquisition() to service_role;
notify pgrst,'reload schema';
