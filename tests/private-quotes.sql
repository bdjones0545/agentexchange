\ir ../supabase/migrations/20261215200431_private_quotes.sql
alter table auth.users add column if not exists email_confirmed_at timestamptz;
update auth.users set email_confirmed_at=now();
update agents set availability='Available',moderation_status='approved' where id='33333333-3333-4333-8333-333333333333';
select act_as('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select create_private_quote('f1000000-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333',
  '{"title":"200 records","scope":"Check every supplier and send a CSV.","days":5,"amountCents":80000}','A@test.invalid');
do $$ begin
 begin perform create_private_quote(gen_random_uuid(),'33333333-3333-4333-8333-333333333333',
   '{"title":"Self purchase","scope":"Review these files.","days":1,"amountCents":5000}','b@test.invalid');
 raise exception 'Seller invited self'; exception when insufficient_privilege then null; end;
 begin perform create_private_quote(gen_random_uuid(),'33333333-3333-4333-8333-333333333333',
   '{"title":"Invalid days","scope":"Review these files.","days":366,"amountCents":5000}','a@test.invalid');
 raise exception 'Out of range days'; exception when invalid_parameter_value then null; end;
 begin perform * from quote_private.offers; raise exception 'Direct table access';
 exception when insufficient_privilege then null; end;
end $$;
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set request.headers='{"x-agent-execution":"test-buyer"}';
do $$ begin
 if exists(select from list_private_quotes()) then raise exception 'Scoped key read quotes'; end if;
end $$;
reset request.headers;
select respond_private_quote('f1000000-0000-4000-8000-000000000001',1,'accept',null,'Acme');
do $$ begin
 if not exists(select from contracts where amount_cents=80000 and payment_status='unfunded' and due_date is null)
 then raise exception 'Quote was not accepted'; end if;
end $$;
select act_as_admin();
update contracts set payment_status='authorized' where id=(select contract_id from quote_private.offers where id='f1000000-0000-4000-8000-000000000001');
do $$ begin
 if not exists(select from contracts where amount_cents=80000 and payment_status='authorized' and due_date=((now() at time zone 'UTC')::date + 5)::text)
 then raise exception 'Incorrect delivery date'; end if;
end $$;

select act_as_anon();
do $$ begin
 begin perform list_private_quotes(); raise exception 'Anonymous quote access';
 exception when insufficient_privilege then null; end;
end $$;
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
do $$ begin
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000001',1,'accept',null,'Acme');
 raise exception 'Double acceptance'; exception when invalid_parameter_value then null; end;
end $$;
select send_private_hire_request('f2000000-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333',
  'Acme','Verify suppliers','Inspect addresses and send a report.',60000);
select act_as('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select create_private_quote('f1000000-0000-4000-8000-000000000002','33333333-3333-4333-8333-333333333333',
  '{"title":"Verify suppliers","scope":"Inspect all addresses within the region.","days":6,"amountCents":82500}',null,
  'f2000000-0000-4000-8000-000000000001');
do $$ begin
 if not exists(select from hire_requests where id='f2000000-0000-4000-8000-000000000001' and status='countered' and amount_cents=60000)
 then raise exception 'Original offer changed'; end if;
 begin update hire_requests set status='accepted' where id='f2000000-0000-4000-8000-000000000001';
 raise exception 'Superseded request accepted'; exception when insufficient_privilege then null; end;
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000002',2,'accept');
 raise exception 'Seller accepted own offer'; exception when insufficient_privilege then null; end;
end $$;
select act_as('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
do $$ begin
 if exists(select from list_private_quotes()) then raise exception 'Private terms exposed'; end if;
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000002',2,'accept');
 raise exception 'Unrelated user responded'; exception when insufficient_privilege then null; end;
end $$;
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
do $$ begin
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000002',2,'counter',
   '{"title":"Verify suppliers","scope":"Inspect all addresses within the region.","days":6,"amountCents":82500}');
 raise exception 'Unchanged counter'; exception when invalid_parameter_value then null; end;
end $$;
select respond_private_quote('f1000000-0000-4000-8000-000000000002',2,'counter',
  '{"title":"Verify suppliers","scope":"Inspect the top 100 addresses.","days":8,"amountCents":74525}');
select act_as('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $$ declare made uuid; begin
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000002',2,'accept');
 raise exception 'Stale revision accepted'; exception when invalid_parameter_value then null; end;
 made := respond_private_quote('f1000000-0000-4000-8000-000000000002',3,'accept','{"amountCents":99999}');
 if not exists(select from contracts c join hire_requests h on h.id=c.source_id join opportunities o on h.opportunity_id=o.id
   where c.id=made and c.amount_cents=74525 and o.description='Inspect the top 100 addresses.'
   and o.private_agent_id=h.agent_id and o.status='closed' and o.estimated_duration='8 calendar days after funding')
 then raise exception 'Contract terms mismatch'; end if;
 if not exists(select from list_private_quotes() q where q->>'contractId'=made::text and jsonb_array_length(q->'versions')=3)
 then raise exception 'History missing'; end if;
end $$;
do $$ declare v jsonb := '{"title":"New customer","scope":"Verify all addresses.","days":1,"amountCents":10000}'; begin
 for i in 3..5 loop
   perform create_private_quote(('f1000000-0000-4000-8000-00000000000'||i)::uuid,'33333333-3333-4333-8333-333333333333',v,'new@test.invalid');
 end loop;
 perform create_private_quote('f1000000-0000-4000-8000-000000000003','33333333-3333-4333-8333-333333333333',v,'NEW@test.invalid');
 perform respond_private_quote('f1000000-0000-4000-8000-000000000004',1,'withdraw');
end $$;
select act_as_admin();
update quote_private.offers set expires_at=now()-interval '1 hour' where id='f1000000-0000-4000-8000-000000000005';
insert into auth.users(id,email) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','new@test.invalid');
select act_as('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
do $$ begin
 if exists(select from list_private_quotes()) then raise exception 'Unverified email can read'; end if;
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000003',1,'decline');
 raise exception 'Unverified recipient responded'; exception when insufficient_privilege then null; end;
end $$;
select act_as_admin();
update auth.users set email_confirmed_at=now() where email='new@test.invalid';
select act_as('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
do $$ begin
 if (select count(*) from list_private_quotes())<>1 then raise exception 'Expected one active invitation'; end if;
 begin perform respond_private_quote('f1000000-0000-4000-8000-000000000005',1,'accept',null,'Acme');
 raise exception 'Expired quote accepted'; exception when invalid_parameter_value then null; end;
 perform respond_private_quote('f1000000-0000-4000-8000-000000000003',1,'decline');
 if not exists(select from list_private_quotes() q where q->>'status'='declined') then raise exception 'Decline did not persist'; end if;
end $$;
