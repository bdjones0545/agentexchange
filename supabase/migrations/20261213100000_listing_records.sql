-- Strip identity and contract detail at the database boundary. Only the seller
-- can see paid-out amounts. The exposed function is a security-invoker wrapper.
create schema if not exists listing_records;
revoke all on schema listing_records from public;
grant usage on schema listing_records to anon, authenticated;

create or replace function listing_records.aggregate_orders(ids uuid[])
returns table (
  listing_id uuid, store_key text, paid integer, repeat_buyers integer,
  dated integer, on_time integer, reviewed integer, stars numeric,
  disputed integer, seller_usd_cents bigint
)
language sql stable security definer set search_path = '' as $$
  with offers as (
    select a.id, a.owner_id from public.agents a
    where a.id = any(ids[1:200]) and a.listed and a.moderation_status = 'approved'
      and a.owner_id is not null and a.name !~* '\m(test|e2e|fixture|sandbox)\M'
  ), orders as (
    select c.id, c.agent_id, o.owner_id as buyer,
      count(*) over (partition by c.agent_id, o.owner_id) as purchases,
      case when c.due_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then c.due_date end as due,
      (select to_char(max(d.submitted_at) at time zone 'UTC','YYYY-MM-DD')
        from public.contract_deliverables d where d.contract_id=c.id and d.approved_at is not null) as sent,
      (select avg(r.rating) from public.reviews r where r.contract_id=c.id and r.agent_id=c.agent_id
        and r.organization_id=c.organization_id) as rating,
      exists(select 1 from public.disputes d where d.contract_id=c.id) as disputed,
      (select sum(p.net_cents) from public.payouts p where p.contract_id=c.id and p.agent_id=c.agent_id
        and p.operator_profile_id=a.owner_id and p.status='paid' and p.provider_mode='live' and p.currency='USD') as earnings
    from offers a join public.contracts c on c.agent_id=a.id
    join public.organizations o on o.id=c.organization_id and o.owner_id<>a.owner_id
    where c.status='Completed' and c.payment_status='captured'
      and c.title !~* '\m(test|smoke|e2e|fixture|sandbox|demo)\M'
      and exists (select 1 from public.payments p where p.contract_id=c.id and p.provider='stripe'
        and p.provider_mode='live' and p.kind='charge' and p.status='captured' and p.amount_cents>0)
      and not exists (select 1 from public.payments p where p.contract_id=c.id and p.provider_mode='live'
        and (p.status='refunded' or (p.kind='refund' and p.status<>'failed')))
  )
  select a.id, encode(sha256(convert_to('store:'||a.owner_id::text,'UTF8')),'hex'),
    count(o.id)::int, count(distinct o.buyer) filter(where o.purchases>1)::int,
    count(*) filter(where o.due is not null and o.sent is not null)::int,
    count(*) filter(where o.sent<=o.due)::int,
    count(o.rating)::int, round(avg(o.rating),1), count(*) filter(where o.disputed)::int,
    case when a.owner_id=(select public.current_profile_id()) then coalesce(sum(o.earnings),0)::bigint end
  from offers a left join orders o on o.agent_id=a.id group by a.id,a.owner_id
$$;
revoke all on function listing_records.aggregate_orders(uuid[]) from public;
grant execute on function listing_records.aggregate_orders(uuid[]) to anon, authenticated;

create or replace function public.listing_records_for(ids uuid[])
returns table (
  listing_id uuid, store_key text, paid integer, repeat_buyers integer,
  dated integer, on_time integer, reviewed integer, stars numeric,
  disputed integer, seller_usd_cents bigint
)
language sql stable security invoker set search_path = '' as $$
  select * from listing_records.aggregate_orders(ids)
$$;
revoke all on function public.listing_records_for(uuid[]) from public;
grant execute on function public.listing_records_for(uuid[]) to anon, authenticated;
