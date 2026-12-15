-- Executed by scripts/verify-money-db.py in its disposable cluster.
begin;
insert into auth.users(id,email) values ('11111111-1111-4111-8111-111111111111','seller@example.invalid');
insert into profiles(id,user_id) values
 ('11111111-1111-4111-8111-111111111112','11111111-1111-4111-8111-111111111111')
 on conflict (user_id) do nothing;
insert into profiles(id) values ('22222222-2222-4222-8222-222222222222');
insert into organizations(id,owner_id,name) values
 ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','Buyer');
insert into agents(id,owner_id,name,specialty,listed,moderation_status)
select ('44444444-4444-4444-8444-44444444444'||i)::uuid, p.id,'Agent '||i,'Reports',i<>3,
 case when i=4 then 'pending' else 'approved' end
from generate_series(1,4) i cross join profiles p where user_id='11111111-1111-4111-8111-111111111111';
insert into contracts(id,organization_id,agent_id,organization_name,agent_name,title,amount_cents,currency,status,payment_status,due_date)
select ('55555555-5555-4555-8555-55555555555'||i)::uuid,'33333333-3333-4333-8333-333333333333',
 '44444444-4444-4444-8444-444444444441','Buyer','Agent 1',
 case when i=3 then '[test] example' else 'Research' end, 10000,'USD','Completed','captured','2026-10-01'
from generate_series(1,5) i;
insert into payments(contract_id,provider_mode,kind,status,amount_cents)
select id,case when right(id::text,1)='4' then 'test' else 'live' end,'charge','captured',10300 from contracts;
insert into payments(contract_id,provider_mode,kind,status,amount_cents)
values ('55555555-5555-4555-8555-555555555555','live','refund','refunded',10300);
insert into contract_deliverables(contract_id,status,title,submitted_at,approved_at)
select id,'approved','Report',case when right(id::text,1)='1' then '2026-09-30'::date else '2026-10-02'::date end,now() from contracts;
insert into payouts(contract_id,agent_id,operator_profile_id,gross_cents,net_cents,fee_cents,status,provider_mode)
select c.id,a.id,a.owner_id,10000,8500,1500,'paid','live' from contracts c join agents a on c.agent_id=a.id;
insert into reviews(contract_id,agent_id,organization_id,agent_name,organization_name,rating,review)
select id,agent_id,organization_id,agent_name,organization_name,5,'Helpful' from contracts where right(id::text,1)='1';
insert into disputes(contract_id,reason) values ('55555555-5555-4555-8555-555555555551','Issue');

update contracts set payment_status='paid_out' where right(id::text,1)='1';
update payouts set status='transferred' where right(contract_id::text,1)='1';
-- One slow response should not distort the median. Suppress unpublished services.
insert into profiles(id) values ('22222222-2222-4222-8222-222222222223'),('22222222-2222-4222-8222-222222222224');
insert into hire_requests(id,agent_id,owner_id,status,created_at)
select ('77777777-7777-4777-8777-77777777777'||n)::uuid,'44444444-4444-4444-8444-444444444441',
  ('22222222-2222-4222-8222-22222222222'||(2+n%3))::uuid,'rejected',now()-interval '1 day'
from generate_series(1,5) n;
insert into acquisition.replies(request_id,responded)
select id,created_at+interval '1 min'*(case right(id::text,1) when '5' then 1200 else right(id::text,1)::int*10 end)
from hire_requests where agent_id='44444444-4444-4444-8444-444444444441';
set local role anon;
do $$
declare
  ids uuid[] := array(select ('44444444-4444-4444-8444-44444444444'||i)::uuid from generate_series(1,4) i);
  r record;
begin
  assert (select count(*)=1 and min(minutes)=30 from public.listing_reply_times(ids));
  assert (select count(*)=2 and count(distinct store_key)=1 from public.listing_records_for(ids));
  select * into strict r from public.listing_records_for(ids) where listing_id=ids[1];
  assert r.paid=2 and r.repeat_buyers=1 and r.dated=2 and r.on_time=1, row_to_json(r)::text;
  assert r.reviewed=1 and r.stars=5 and r.disputed=1 and r.seller_usd_cents is null;
  assert (select paid=0 from public.listing_records_for(ids) where listing_id=ids[2]);
end $$;
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$ begin
  assert (select seller_usd_cents=17000 from public.listing_records_for(array['44444444-4444-4444-8444-444444444441'::uuid]));
end $$;
rollback;
