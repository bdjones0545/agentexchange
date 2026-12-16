select act_as_admin();
\ir ../supabase/migrations/20261215211127_buyer_acquisition.sql
\ir ../supabase/migrations/20261215214616_buyer_retention.sql
\ir ../supabase/migrations/20261216185000_github_channels.sql
select act_as_anon();
select count_market_step('visit',null);
select count_market_step('sample','33333333-3333-4333-8333-333333333333');
select count_market_step('link','33333333-3333-4333-8333-333333333333');
select count_market_step('arbitrary',null);
do $$ begin
  begin perform public.owner_acquisition(); raise exception 'anonymous owner read';
  exception when insufficient_privilege then null; end;
  begin perform public.seller_acquisition(); raise exception 'anonymous seller read';
  exception when insufficient_privilege then null; end;
end $$;
select act_as('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
select attribute_seller_link('f2000000-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333');
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select attribute_seller_link('f2000000-0000-4000-8000-000000000001','99999999-9999-4999-8999-999999999999');
select act_as_admin();
do $$ begin
  if exists(select from acquisition.referrals) then raise exception 'Wrong seller or actor'; end if;
end $$;
select act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select attribute_seller_link('f2000000-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333');
select attribute_seller_link('f2000000-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333');
select act_as_admin();
update contracts set payment_status='captured' where id in (select contract_id from quote_private.offers);
insert into payments(contract_id,provider_mode,kind,amount_cents,status)
  select contract_id,'live','charge',80000,'captured' from quote_private.offers where contract_id is not null;
insert into payments(contract_id,provider_mode,kind,amount_cents,status)
  select contract_id,'test','charge',80000,'captured' from quote_private.offers where contract_id is not null;
insert into payouts(contract_id,operator_profile_id,provider_mode,gross_cents,fee_cents,net_cents,status)
  select contract_id,seller_id,'live',80000,12000,68000,'transferred' from quote_private.offers where source_request is null and contract_id is not null;
set role service_role;
do $$ declare r jsonb:=owner_acquisition(); begin
  if not (r @> '{"steps":{"visit":1,"sample":1,"link":1},"linkRequests":1,"funded":2,"paidOrders":2,"buyers":1,"newBuyers":1,"repeatBuyers":1,"referredOrders":2,"discountCostCents":7726,"referralPayoutCents":68000}')
  then raise exception 'Counts incorrect %',r; end if;
end $$;
select act_as('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $$ begin
  begin perform public.owner_acquisition(); raise exception 'Direct owner access';
  exception when insufficient_privilege then null; end;
  begin perform acquisition.summary(null); raise exception 'Owner access via helper';
  exception when insufficient_privilege then null; end;
  if not (seller_acquisition() @> '{"steps":{"link":1},"linkRequests":1,"paidOrders":2}') then raise exception 'Seller report'; end if;
end $$;
select act_as('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
do $$ begin
  if not (seller_acquisition() @> '{"steps":{},"linkRequests":0,"paidOrders":0}') then raise exception 'Cross-seller access'; end if;
end $$;
select act_as_admin();
\ir buyer-retention.sql
insert into payments(contract_id,provider_mode,kind,amount_cents,status)
  select contract_id,'live','refund',80000,'refunded' from quote_private.offers where source_request is not null;
do $$ begin
  if not (owner_acquisition() @> '{"buyers":1,"repeatBuyers":0,"paidOrders":1,"discountCostCents":4000}') then raise exception 'Refund counted'; end if;
  if not (owner_growth()->'month'->'totals' @> '{"paid":1,"volume":80000}') then raise exception 'Growth refund counted'; end if;
end $$;
do $$ begin
  if (owner_growth()->'month'->'totals') ? 'converted' then raise exception 'Refund still counted as conversion'; end if;
end $$;
