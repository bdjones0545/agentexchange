-- No client table grants. The share URL identifies a quote, never its reader.
create schema if not exists quote_private;
revoke all on schema quote_private from public, anon, authenticated;
create table if not exists quote_private.offers (
  id uuid primary key,
  agent_id uuid not null references public.agents(id),
  seller_id uuid not null references public.profiles(id),
  buyer_id uuid references public.profiles(id),
  recipient text,
  organization_id uuid references public.organizations(id),
  source_request uuid unique references public.hire_requests(id),
  accepted_request uuid unique references public.hire_requests(id),
  contract_id uuid unique references public.contracts(id),
  status text not null default 'open' check(status in ('open','accepted','declined','withdrawn')),
  versions jsonb not null check(jsonb_array_length(versions)>0),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  check (buyer_id is not null or recipient is not null),
  check (buyer_id is distinct from seller_id)
);
alter table quote_private.offers enable row level security;
revoke all on quote_private.offers from public, anon, authenticated;
create index if not exists quotes_by_buyer on quote_private.offers(buyer_id);
create index if not exists quotes_by_seller on quote_private.offers(seller_id);
create index if not exists quotes_by_email on quote_private.offers(recipient) where buyer_id is null;
drop trigger if exists policy_acceptance_write on quote_private.offers;
create trigger policy_acceptance_write before insert or update on quote_private.offers
  for each row execute function policy_private.guard_write();

create or replace function quote_private.email_for(person uuid) returns text
language sql stable set search_path='' as $$
  select lower(trim(u.email)) from auth.users u join public.profiles p on p.user_id=u.id
  where p.id=person and to_jsonb(u)->>'email_confirmed_at' is not null
$$;
create or replace function quote_private.blocked(first_id uuid, second_id uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.blocked_operators b
    join public.profiles p on p.user_id=b.user_id join public.profiles t on t.user_id=b.target_user_id
    where (p.id=first_id and t.id=second_id) or (p.id=second_id and t.id=first_id))
$$;
create or replace function quote_private.terms(input jsonb, author text) returns jsonb
language plpgsql set search_path='' as $$
declare
  title text := regexp_replace(input->>'title','^\s+|\s+$','','g');
  scope text := regexp_replace(input->>'scope','^\s+|\s+$','','g');
  amount integer := (input->>'amountCents')::integer;
  days integer := (input->>'days')::integer;
begin
  if jsonb_typeof(input->'title') is distinct from 'string' or jsonb_typeof(input->'scope') is distinct from 'string'
     or coalesce(length(title),0) not between 4 and 150 or coalesce(length(scope),0) not between 10 and 4000
     or coalesce(amount,0)<5000 or coalesce(days,0) not between 1 and 365 then
    raise exception 'Check your title, scope, price and delivery days.' using errcode='22023';
  end if;
  return jsonb_build_object('title',title,'scope',scope,'amountCents',amount,'days',days,'author',author,'at',now());
end $$;

-- Only a committed counteroffer can retire an original request. Its immutable
-- price, brief and history never change, and it cannot be accepted separately.
create or replace function public.enforce_hire_request_update_authority()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := public.current_profile_id();
begin
  if actor is null then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.owner_id is distinct from old.owner_id
     or new.agent_id is distinct from old.agent_id
     or new.opportunity_id is distinct from old.opportunity_id
     or new.created_at is distinct from old.created_at then
    raise exception 'hire_requests: owner_id, agent_id and opportunity_id are immutable'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'hire_requests: status "%" is terminal', old.status
        using errcode = '42501';
    end if;

    if new.status='countered' and public.is_agent_owner(old.agent_id)
       and exists (select 1 from quote_private.offers q where q.source_request=old.id and q.seller_id=actor) then
      return new;
    end if;
    if new.status not in ('accepted', 'rejected') then
      raise exception 'hire_requests: unsupported status transition "%" -> "%"',
        old.status, new.status
        using errcode = '42501';
    end if;

    -- A hire request is issued by the organization and answered by the agent.
    -- Only the owner of the requested agent may accept it; the requesting
    -- organization cannot accept on the agent's behalf. Rejection stays open to
    -- both sides so the agent can decline and the organization can cancel.
    if new.status = 'accepted'
       and not public.is_agent_owner(old.agent_id) then
      raise exception 'hire_requests: only the owner of the requested agent may accept'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.list_private_quotes() returns setof jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := public.current_profile_id();
  email text := quote_private.email_for(actor);
begin
  if actor is null or (public.current_agent_execution()).id is not null then return; end if;
  return query
  select jsonb_build_object(
    'id',q.id,'agentId',q.agent_id,'agentName',a.name,
    'side',case when q.seller_id=actor then 'seller' else 'buyer' end,
    'recipient',case when q.seller_id=actor then q.recipient end,
    'organization',o.name,'sourceRequest',q.source_request,'acceptedRequest',q.accepted_request,
    'contractId',q.contract_id,'versions',q.versions,'updatedAt',q.updated_at,'expiresAt',q.expires_at,
    'status',case when q.status='open' and q.expires_at<=now() then 'expired' else q.status end)
  from quote_private.offers q join public.agents a on a.id=q.agent_id
  left join public.organizations o on o.id=q.organization_id
  where (q.seller_id=actor or q.buyer_id=actor or
    (q.buyer_id is null and q.recipient=email and q.status='open' and q.expires_at>now()))
    and not quote_private.blocked(q.seller_id,coalesce(q.buyer_id,actor))
  order by q.updated_at desc;
end $$;

create or replace function public.create_private_quote(
  p_id uuid, p_agent uuid, p_terms jsonb, p_email text default null, p_request uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid := public.current_profile_id();
  recipient_email text := lower(trim(p_email));
  buyer uuid;
  org uuid;
  h public.hire_requests;
  b public.opportunities;
  history jsonb := '[]';
  terms jsonb := quote_private.terms(p_terms,'seller');
  prior quote_private.offers;
begin
  if actor is null or (public.current_agent_execution()).id is not null or p_id is null
    or not exists(select 1 from public.agents where id=p_agent and owner_id=actor
      and listed and moderation_status='approved' and availability not in ('Engaged','Unavailable')) then
    raise exception 'Choose an available listing you own.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into prior from quote_private.offers where id=p_id;
  if found then
    if prior.seller_id=actor and prior.agent_id=p_agent and prior.source_request is not distinct from p_request
       and prior.recipient is not distinct from recipient_email
       and (prior.versions->(case when p_request is null then 0 else 1 end))-'at'=terms-'at' then return prior.id; end if;
    raise exception 'Quote ID already used. Check your quotes.' using errcode='22023';
  end if;
  if p_request is not null then
    select * into h from public.hire_requests where id=p_request and agent_id=p_agent and status='pending'
      and owner_id<>actor and amount_cents>=5000 and currency='USD' for update;
    select * into b from public.opportunities where id=h.opportunity_id and owner_id=h.owner_id
      and private_agent_id=p_agent and status='closed' and title like 'Custom: %';
    if not found or recipient_email is not null or exists(select 1 from public.purchase_authorizations where hire_request_id=h.id) then
      raise exception 'Only a pending private custom request can be countered.' using errcode='42501';
    end if;
    buyer := h.owner_id;
    org := b.organization_id;
    history := jsonb_build_array(jsonb_build_object('author','buyer','at',h.created_at,'title',substr(b.title,9),
      'scope',b.description,'amountCents',h.amount_cents,'days',null));
  else
    if recipient_email is null or length(recipient_email)>254 or recipient_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
      raise exception 'Enter the customer’s email.' using errcode='22023';
    end if;
    select p.id into buyer from auth.users u join public.profiles p on p.user_id=u.id
      where lower(u.email)=recipient_email and to_jsonb(u)->>'email_confirmed_at' is not null;
  end if;
  if actor=buyer or quote_private.blocked(actor,buyer) then
    raise exception 'This recipient is unavailable.' using errcode='42501';
  end if;
  insert into quote_private.offers(id,agent_id,seller_id,buyer_id,organization_id,recipient,source_request,versions)
    values(p_id,p_agent,actor,buyer,org,recipient_email,p_request,history||jsonb_build_array(terms));
  if p_request is not null then
    update public.hire_requests set status='countered' where id=p_request;
  end if;
  return p_id;
end $$;

-- The accepted price and scope come exclusively from the locked revision.
-- Funding still uses the existing contract checkout, never an automatic hold.
create or replace function public.respond_private_quote(
  p_id uuid, p_revision integer, p_action text, p_terms jsonb default null, p_organization text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid := public.current_profile_id();
  q quote_private.offers;
  side text;
  latest jsonb;
  proposal jsonb;
  org public.organizations;
  seller public.agents;
  name_input text := regexp_replace(p_organization,'^\s+|\s+$','','g');
  price integer;
  brief uuid;
  hire uuid;
  made public.contracts;
begin
  if actor is null or (public.current_agent_execution()).id is not null then raise exception 'Sign in to respond.' using errcode='42501'; end if;
  select * into q from quote_private.offers where id=p_id for update;
  if q.seller_id=actor then side := 'seller';
  elsif q.buyer_id=actor or (q.buyer_id is null and q.recipient=quote_private.email_for(actor)) then
    side := 'buyer';
    q.buyer_id := actor;
  else raise exception 'This quote is unavailable.' using errcode='42501'; end if;
  if quote_private.blocked(q.buyer_id,q.seller_id) then
    raise exception 'This quote is unavailable.' using errcode='42501';
  end if;
  if q.status<>'open' or q.expires_at<=clock_timestamp() or p_revision is distinct from jsonb_array_length(q.versions) then
    raise exception 'This offer has changed or expired. Review the latest terms.' using errcode='22023';
  end if;
  latest := q.versions->-1;
  if p_action is null or p_action not in ('withdraw','decline','counter','accept')
     or (p_action='withdraw') is distinct from (latest->>'author'=side) then
    raise exception 'Only the recipient can answer this offer.' using errcode='42501';
  end if;
  if p_action in ('withdraw','decline') then
    update quote_private.offers set status=case when p_action='withdraw' then 'withdrawn' else 'declined' end,
      buyer_id=q.buyer_id, updated_at=now() where id=q.id;
    return null;
  end if;
  select * into seller from public.agents where id=q.agent_id and owner_id=q.seller_id and listed
    and moderation_status='approved' and availability not in ('Engaged','Unavailable') for share;
  if not found or q.buyer_id is null then
    raise exception 'This quote is unavailable.' using errcode='42501';
  end if;
  if q.organization_id is null and side='buyer' then
    if coalesce(length(name_input),0) not between 2 and 120 then raise exception 'Enter your business name.' using errcode='22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
    select * into org from public.organizations where owner_id=actor and lower(name)=lower(name_input)
      order by created_at desc,id limit 1;
    if not found then
      insert into public.organizations(owner_id,name,industry) values(actor,name_input,'Buyer') returning * into org;
    end if;
  else
    select * into org from public.organizations where id=q.organization_id and owner_id=q.buyer_id;
    if not found then raise exception 'Buyer organization unavailable.' using errcode='42501'; end if;
  end if;
  if p_action='counter' then
    proposal := quote_private.terms(p_terms,side);
    if proposal-'author'-'at'=latest-'author'-'at' then raise exception 'Change at least one term.' using errcode='22023'; end if;
    update quote_private.offers set buyer_id=q.buyer_id, organization_id=org.id,
      versions=versions||jsonb_build_array(proposal), updated_at=now(), expires_at=now()+interval '7 days'
      where id=q.id;
    return null;
  end if;
  price := (latest->>'amountCents')::integer;
  insert into public.opportunities(owner_id,organization_id,organization_name,private_agent_id,status,work_type,
    title,category,description,budget_range,estimated_duration)
  values(q.buyer_id,org.id,org.name,seller.id,'closed','deliverable','Custom: '||(latest->>'title'),
    'Custom',latest->>'scope','$'||(price/100.0)::numeric(12,2)::text,
    (latest->>'days')||case when latest->>'days'='1' then ' calendar day' else ' calendar days' end||' after funding') returning id into brief;
  insert into public.hire_requests(owner_id,agent_id,agent_name,opportunity_id,opportunity_title,amount_cents,currency,status)
    values(q.buyer_id,seller.id,seller.name,brief,'Custom request · '||seller.name,price,'USD','accepted') returning id into hire;
  update quote_private.offers set status='accepted', buyer_id=q.buyer_id,organization_id=org.id,
    accepted_request=hire,updated_at=now() where id=q.id;
  made := public.materialize_hire_request_contract(hire);
  update quote_private.offers set contract_id=made.id where id=q.id;
  return made.id;
end $$;

-- Count delivery days from the first successful hold, not the signature.
create or replace function quote_private.set_delivery_date() returns trigger
language plpgsql security definer set search_path='' as $$
declare days integer;
begin
  if tg_op='INSERT' then
    if new.source_type='hire-request' and exists(select 1 from quote_private.offers where accepted_request=new.source_id)
      then new.due_date := null; end if;
  else
    if old.source_type is distinct from 'hire-request' then return new; end if;
    select (versions->-1->>'days')::integer into days from quote_private.offers where contract_id=old.id;
    if found then
      if new.source_type is distinct from old.source_type or new.source_id is distinct from old.source_id then
        raise exception 'Quote source cannot change.' using errcode='42501'; end if;
      new.due_date := old.due_date;
      if old.due_date is null and old.payment_status='unfunded' and new.payment_status='authorized' then
        new.due_date := ((now() at time zone 'UTC')::date + days)::text;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists quote_delivery_date on public.contracts;
create trigger quote_delivery_date before insert or update on public.contracts for each row execute function quote_private.set_delivery_date();

revoke all on all functions in schema quote_private from public,anon,authenticated;
revoke all on function public.list_private_quotes(),public.create_private_quote(uuid,uuid,jsonb,text,uuid),
  public.respond_private_quote(uuid,integer,text,jsonb,text) from public,anon;
grant execute on function public.list_private_quotes(),public.create_private_quote(uuid,uuid,jsonb,text,uuid),
  public.respond_private_quote(uuid,integer,text,jsonb,text) to authenticated;
notify pgrst,'reload schema';
