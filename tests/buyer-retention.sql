select act_as_anon();
select market_channel('workforcio-01/seo-audit','visit',null);
select market_channel('partner-05/home','retry',null);
select market_channel('arbitrary text','visit',null);
select market_channel('direct/home','private draft',null);
do $$ begin
  begin perform owner_growth(); raise exception 'Anonymous report read'; exception when insufficient_privilege then null; end;
  begin perform 1 from seller_inbox_signal; raise exception 'Anonymous inbox read'; exception when insufficient_privilege then null; end;
  if exists(select from listing_reply_times(array['33333333-3333-4333-8333-333333333333'::uuid])) then raise exception 'Insufficient reply history'; end if;
end $$;
select act_as('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
select market_channel('partner-05/home','request','f2000000-0000-4000-8000-000000000001');
do $$ begin
  if exists(select from seller_inbox_signal where seller<>'cccccccc-cccc-4ccc-8ccc-cccccccccccc') then raise exception 'Signal visible to third party'; end if;
  begin perform acquisition.growth(); raise exception 'Private report accessible'; exception when insufficient_privilege then null; end;
  begin perform owner_growth(); raise exception 'Public report accessible'; exception when insufficient_privilege then null; end;
end $$;
select act_as('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $$ begin
  if not exists(select from seller_inbox_signal) then raise exception 'No signal for owner'; end if;
  begin delete from seller_inbox_signal; raise exception 'Signal writable'; exception when insufficient_privilege then null; end;
end $$;
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select market_channel('workforcio-01/seo-audit','request','f2000000-0000-4000-8000-000000000001');
select market_channel('partner-05/home','request','f2000000-0000-4000-8000-000000000001');
select act_as_admin();
do $$ begin
  if (select count(*) from acquisition.channel_steps)<>2 then raise exception 'Bad steps'; end if;
  if not exists(select from acquisition.replies where request_id='f2000000-0000-4000-8000-000000000001') then raise exception 'Missing seller counter'; end if;
end $$;
set role service_role;
do $$ declare g jsonb:=owner_growth(); begin
  if not (g->'month'->'totals' @> '{"visit":1,"retry":1,"requests":1,"converted":1,"paid":2,"first":1,"repeatOrders":1}')
    or not (g->'month'->'rows' @> '[{"channel":"workforcio-01/seo-audit","requests":1,"paid":1},{"channel":"quote","paid":1}]')
    or g->'week'->'totals'<>'{}'::jsonb then raise exception 'Attribution or time boundary %',g; end if;
end $$;
select act_as_admin();

-- A capture today for a request last week affects two different windows.
begin;
update hire_requests set created_at=now()-interval '2 days' where id='f2000000-0000-4000-8000-000000000001';
do $$ declare w jsonb:=owner_growth()->'week'->'totals'; begin
  if not (w @> '{"converted":1,"requests":1}') or w ? 'paid' then raise exception 'Cohort and capture windows mixed %',w; end if;
end $$;
rollback;

begin;
select act_as_anon();
select market_channel('github-01/catalog','visit',null);
select market_channel('github-03/developers','visit',null);
select market_channel('github-04/pricing','visit',null);
select market_channel('github-100/catalog','visit',null);
select market_channel('github-01/private','visit',null);
select act_as_admin();
do $$ begin
  if (select count(*) from acquisition.channel_steps where channel like 'github-%')<>3
    or exists(select from acquisition.channel_steps where channel like 'github-%'
      and channel not in ('github-01/catalog','github-03/developers','github-04/pricing'))
    then raise exception 'GitHub channel validation failed'; end if;
end $$;
rollback;
