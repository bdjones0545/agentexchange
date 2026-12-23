-- Realtime only carries a wake-up signal. The private request is still read through its own policies.
create table if not exists public.seller_inbox_signal (
  id uuid primary key default gen_random_uuid(),
  seller uuid unique not null references public.profiles(id) on delete cascade,
  touched timestamptz not null default now()
);
alter table public.seller_inbox_signal enable row level security;
revoke all on public.seller_inbox_signal from public,anon,authenticated,service_role;
grant select on public.seller_inbox_signal to authenticated;
drop policy if exists own_signal on public.seller_inbox_signal;
create or replace function acquisition.inbox_owner() returns uuid language sql stable security definer set search_path='' as $$
  select public.current_profile_id() where (public.current_agent_execution()).id is null
$$;
revoke all on function acquisition.inbox_owner() from public,anon,authenticated,service_role;
grant execute on function acquisition.inbox_owner() to authenticated;
create policy own_signal on public.seller_inbox_signal for select to authenticated
using (seller=(select acquisition.inbox_owner()));
do $$ begin
  if exists(select from pg_publication where pubname='supabase_realtime') and
    not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='seller_inbox_signal')
    then alter publication supabase_realtime add table public.seller_inbox_signal; end if;
end $$;
create or replace function acquisition.wake_seller() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.seller_inbox_signal(seller)
  select owner_id from public.agents where id=new.agent_id and owner_id<>new.owner_id
  on conflict(seller) do update set touched=clock_timestamp();
  return new;
end $$;
revoke all on function acquisition.wake_seller() from public,anon,authenticated,service_role;
drop trigger if exists wake_seller on public.hire_requests;
create trigger wake_seller after insert on public.hire_requests for each row
  when (new.status='pending') execute function acquisition.wake_seller();

-- Only seller decisions qualify. A buyer cancellation, expiry or a signed quote
-- inserted as accepted is not a reply. Store the first decision independently of later updates.
create table if not exists acquisition.replies (
  request_id uuid primary key references public.hire_requests(id) on delete cascade,
  responded timestamptz not null
);
alter table acquisition.replies enable row level security;
revoke all on acquisition.replies from public,anon,authenticated,service_role;
create or replace function acquisition.note_reply() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.agents where id=new.agent_id and owner_id=public.current_profile_id() and owner_id<>new.owner_id)
  then insert into acquisition.replies values(new.id,now()) on conflict do nothing; end if;
  return new;
end $$;
revoke all on function acquisition.note_reply() from public,anon,authenticated,service_role;
drop trigger if exists record_seller_reply on public.hire_requests;
create trigger record_seller_reply after update of status on public.hire_requests for each row
  when (old.status='pending' and new.status in ('accepted','countered','rejected')) execute function acquisition.note_reply();
insert into acquisition.replies
  select h.id,h.updated_at from public.hire_requests h
  where h.status in ('accepted','countered') and h.updated_at>h.created_at
    and not exists(select from quote_private.offers q where q.accepted_request=h.id)
on conflict do nothing;

create or replace function acquisition.reply_times(ids uuid[])
returns table(listing_id uuid,minutes int) language sql stable security definer set search_path='' as $$
  select a.id,greatest(1,ceil(percentile_cont(0.5) within group
    (order by extract(epoch from (r.responded-h.created_at))/60)))::int
  from public.agents a join public.hire_requests h on h.agent_id=a.id and h.owner_id<>a.owner_id
  join acquisition.replies r on r.request_id=h.id and r.responded>=h.created_at
  where a.id=any(ids[1:200]) and a.listed and a.moderation_status='approved'
    and h.created_at>=now()-interval '90 days' and coalesce(h.opportunity_title,'') !~* '\[(test|fixture|sandbox|e2e)\]'
  group by a.id having count(*)>=5 and count(distinct h.owner_id)>=3
$$;
create or replace function public.listing_reply_times(ids uuid[])
returns table(listing_id uuid,minutes int) language sql stable security invoker set search_path='' as $$
  select * from acquisition.reply_times(ids)
$$;
revoke all on function acquisition.reply_times(uuid[]),public.listing_reply_times(uuid[]) from public,anon,authenticated,service_role;
grant execute on function acquisition.reply_times(uuid[]),public.listing_reply_times(uuid[]) to anon,authenticated;

-- Bounded campaign codes only. Never keep a referrer, query, browser identifier or draft text.
create table if not exists acquisition.channel_steps (
  day date not null, channel text not null, step text not null, hits bigint not null default 1,
  primary key(day,channel,step)
);
create table if not exists acquisition.channel_requests (
  request_id uuid primary key references public.hire_requests(id) on delete cascade, channel text not null
);
alter table acquisition.channel_steps enable row level security;
alter table acquisition.channel_requests enable row level security;
revoke all on acquisition.channel_steps,acquisition.channel_requests from public,anon,authenticated,service_role;

create or replace function acquisition.track(code text,action text,request_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if code is null or length(code)>56 or code !~ '^(direct|seller|search|referral|(partner|workforcio)-[0-9]{2})/(home|catalog|listing|store|competitor-research|spreadsheet-cleanup|supplier-comparison|ai-evaluation-review|seo-audit|website-testing|data-analysis)$'
    then return; end if;
  if action='request' then
    insert into acquisition.channel_requests
      select h.id,code from public.hire_requests h join public.agents a on a.id=h.agent_id
      where h.id=request_id and h.owner_id=public.current_profile_id() and h.owner_id<>a.owner_id
        and h.created_at>=now()-interval '15 minutes' and (public.current_agent_execution()).id is null
    on conflict do nothing;
  elsif action in ('visit','view','sample','start','card','resume','details','offer','retry') and request_id is null then
    insert into acquisition.channel_steps(day,channel,step) values ((now() at time zone 'UTC')::date,code,action)
      on conflict(day,channel,step) do update set hits=acquisition.channel_steps.hits+1;
  end if;
end $$;
create or replace function public.market_channel(code text,action text,request_id uuid)
returns void language sql security invoker set search_path='' as $$
  select acquisition.track(code,action,request_id)
$$;
revoke all on function acquisition.track(text,text,uuid),public.market_channel(text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function acquisition.track(text,text,uuid),public.market_channel(text,text,uuid) to anon,authenticated;

-- Each capture belongs to one channel, including when a seller countered.
-- Use a deterministic first order so one buyer cannot count as new twice.
create or replace function acquisition.growth() returns jsonb language sql stable security definer set search_path='' as $$
with dates as (
  select (now() at time zone 'UTC')::date today
), windows as (
  select 'month' as period, today-29 as lo, today as hi from dates union all
  select 'week',today-7,today-1 from dates union all
  select 'previous',today-14,today-8 from dates
), sales as (
  select c.id, t.request_id, org.owner_id buyer, p.paid, (p.paid at time zone 'UTC')::date paid_day,
    coalesce(t.channel,case when q.id is not null and q.source_request is null then 'quote'
      when ref.request_id is not null then 'seller/listing' else 'unattributed' end) channel,
    c.amount_cents amount, coalesce(x.fee_cents,greatest(500,round(c.amount_cents::numeric*c.platform_fee_bps/10000))) +
      greatest(0,p.amount_cents-c.amount_cents) fees,
    row_number() over(partition by org.owner_id order by p.paid,c.id) seq
  from public.contracts c
  join public.agents a on a.id=c.agent_id
  join public.organizations org on org.id=c.organization_id and org.owner_id<>a.owner_id
  join lateral (select updated_at paid,amount_cents from public.payments where contract_id=c.id
    and provider_mode='live' and kind='charge' and status='captured' and provider='stripe'
    and amount_cents>0 and currency='USD' order by updated_at,id limit 1) p on true
  left join public.payouts x on x.contract_id=c.id and x.provider_mode='live' and x.currency='USD'
  left join quote_private.offers q on q.contract_id=c.id
  left join acquisition.channel_requests t on c.source_type='hire-request' and t.request_id=coalesce(q.source_request,c.source_id)
  left join acquisition.referrals ref on c.source_type='hire-request' and ref.request_id=coalesce(q.source_request,c.source_id)
  where c.currency='USD' and c.amount_cents>0 and c.payment_status in ('captured','paid_out') and c.status<>'Cancelled'
    and c.title !~* '\[(test|smoke|e2e|fixture|sandbox|demo)\]|\m(e2e|fixture|sandbox|smoke test|test pilot)\M'
    and not exists(select from public.payments r where r.contract_id=c.id and r.provider_mode='live'
      and (r.status='refunded' or (r.kind='refund' and r.status<>'failed')))
), facts as (
  select day,channel,step,hits n from acquisition.channel_steps
  union all select (h.created_at at time zone 'UTC')::date,t.channel,'requests',1
    from acquisition.channel_requests t join public.hire_requests h on h.id=t.request_id
  -- Cohort conversion uses request date, even when capture happened in a later period.
  union all select (h.created_at at time zone 'UTC')::date,t.channel,'converted',1
    from acquisition.channel_requests t join public.hire_requests h on h.id=t.request_id
    where exists(select from sales s where s.request_id=t.request_id)
  union all select paid_day,channel,m.k,m.v from sales
    cross join lateral (values ('paid',1),('first',case when seq=1 then 1 else 0 end),
      ('repeatOrders',case when seq>1 then 1 else 0 end),('volume',amount),('fees',fees)) m(k,v)
), totals as (
  select period,channel,step,sum(n) n from facts join windows on day between lo and hi
  group by grouping sets((period,channel,step),(period,step))
), breakdown as (
  select period,channel,jsonb_object_agg(step,n) metrics from totals group by period,channel
)
select jsonb_object_agg(period,jsonb_build_object('from',lo,'to',hi,
  'totals',coalesce((select metrics from breakdown b where b.period=w.period and channel is null),'{}'::jsonb),
  'rows',coalesce((select jsonb_agg(metrics || jsonb_build_object('channel',channel) order by channel)
    from breakdown b where b.period=w.period and channel is not null),'[]'::jsonb)))
from windows w
$$;
create or replace function public.owner_growth() returns jsonb language sql stable security invoker set search_path='' as $$
  select acquisition.growth()
$$;
revoke all on function acquisition.growth(),public.owner_growth() from public,anon,authenticated,service_role;
grant execute on function acquisition.growth(),public.owner_growth() to service_role;

-- Keep the listing record API stable while including paid-out completions and Connect transfers.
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
      (select sum(greatest(0,p.net_cents-p.reversed_cents)) from public.payouts p where p.contract_id=c.id and p.agent_id=c.agent_id
        and p.operator_profile_id=a.owner_id and p.status in ('paid','transferred','reversed') and p.provider_mode='live' and p.currency='USD') as earnings
    from offers a join public.contracts c on c.agent_id=a.id
    join public.organizations o on o.id=c.organization_id and o.owner_id<>a.owner_id
    where c.status='Completed' and c.payment_status in ('captured','paid_out')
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

notify pgrst,'reload schema';
