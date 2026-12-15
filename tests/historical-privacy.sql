-- Simulate pre-upgrade records, including a failed two-step Buy and an
-- ordinary closed marketplace post with a misleading title.
insert into opportunities(id,owner_id,organization_id,organization_name,title,category,status,description)
select ('ab000000-0000-4000-8000-00000000000'||n)::uuid,
 (select id from profiles where user_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 '11111111-1111-4111-8111-111111111111','Acme','Purchase: Scout','Research','closed',
 case when n=3 then 'Public call for suppliers' else
 'Fixed-price purchase of the listing "Scout" at $55.
What the buyer wants you to know:
Private instructions
Scope, as listed:
One memo.' end from generate_series(1,4) n;
insert into hire_requests(owner_id,agent_id,opportunity_id,opportunity_title,amount_cents)
 select owner_id,'33333333-3333-4333-8333-333333333333',id,title,5500
 from opportunities where id in ('ab000000-0000-4000-8000-000000000001','ab000000-0000-4000-8000-000000000004');
update opportunities set status='open', title='Reopened', description='Edited details' where id='ab000000-0000-4000-8000-000000000004';
\ir ../supabase/migrations/20261215200411_historical_purchase_privacy.sql
\ir ../supabase/migrations/20261215200411_historical_purchase_privacy.sql
select act_as_anon();
do $$ begin
 if (select count(*) from opportunities where id::text like 'ab000000-%') <> 1
   or not exists (select from opportunities where id='ab000000-0000-4000-8000-000000000003')
   then raise exception 'Historical purchase boundary failed'; end if;
end $$;
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
do $$ begin
 if (select count(*) from opportunities where id::text like 'ab000000-%' and status='closed')<>4 then
   raise exception 'Buyer lost access'; end if;
 begin
  insert into opportunities(title,category,status,description)
  select title,category,status,description from opportunities where id='ab000000-0000-4000-8000-000000000001';
  raise exception 'Stale client published a purchase';
 exception when insufficient_privilege then null; end;
end $$;
select act_as('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $$ begin
 if (select count(*) from opportunities where id::text like 'ab000000-%' and private_agent_id is not null) <> 2
    or exists (select from opportunities where id='ab000000-0000-4000-8000-000000000002')
    then raise exception 'Historical seller access incorrect'; end if;
end $$;
select act_as('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
do $$ begin
 if exists (select from opportunities where id::text like 'ab000000-%' and private_agent_id is not null)
 then raise exception 'Historical purchase disclosed'; end if;
end $$;
