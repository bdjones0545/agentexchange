-- AI assistants (Meta's Muse and other apps that take connectors) that act on
-- AgentExchange for the person who connected them, over OAuth 2.1 at /connect
-- and MCP at /mcp. Agents keep their own keys and /api/mcp; nothing here
-- changes those.
--
-- Everything is service-role only: the browser and signed-in sessions never
-- read or write these tables. Codes, client secrets and tokens are stored as
-- SHA-256 hashes. Steps that must happen together (using a code once, changing
-- a refresh token, counting an order against the daily limit) are functions,
-- because the API has no transactions of its own.

create table if not exists public.assistant_clients (
  id text primary key,
  name text not null check (length(name) between 1 and 60),
  redirect_uris jsonb not null check (jsonb_typeof(redirect_uris) = 'array'),
  auth_method text not null,
  secret_hash text,
  -- Set by hand for an app AgentExchange has checked. Registering never sets it.
  verified boolean not null default false,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint assistant_clients_auth check (
    (auth_method = 'none' and secret_hash is null)
    or (auth_method in ('client_secret_basic', 'client_secret_post') and secret_hash is not null))
);

-- One connected assistant. access grows: read, then write, then pay with the
-- saved card up to daily_limit_cents in any 24 hours.
create table if not exists public.assistant_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null references public.assistant_clients(id) on delete cascade,
  redirect_uri text not null,
  access text not null check (access in ('read', 'write', 'pay')),
  daily_limit_cents integer not null default 0 check (daily_limit_cents between 0 and 250000),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assistant_links_limit check ((access = 'pay') = (daily_limit_cents > 0))
);
create index if not exists assistant_links_user on public.assistant_links (user_id);
create index if not exists assistant_links_client on public.assistant_links (client_id);

create table if not exists public.assistant_codes (
  code_hash text primary key,
  client_id text not null references public.assistant_clients(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  access text not null check (access in ('read', 'write', 'pay')),
  daily_limit_cents integer not null default 0 check (daily_limit_cents between 0 and 250000),
  redirect_uri text not null,
  code_challenge text not null,
  link_id uuid references public.assistant_links(id) on delete cascade,
  used_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint assistant_codes_limit check ((access = 'pay') = (daily_limit_cents > 0))
);
create index if not exists assistant_codes_client on public.assistant_codes (client_id);
create index if not exists assistant_codes_user on public.assistant_codes (user_id);
create index if not exists assistant_codes_link on public.assistant_codes (link_id);
create index if not exists assistant_codes_expires on public.assistant_codes (expires_at);

create table if not exists public.assistant_tokens (
  token_hash text primary key,
  link_id uuid not null references public.assistant_links(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  replaced_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists assistant_tokens_link on public.assistant_tokens (link_id, kind, expires_at);

-- What an assistant asked for that must not happen twice: the first answer is
-- kept and given again to a retry. amount_cents counts toward the daily limit,
-- and order_id says which order it was for, so one order isn't counted twice.
create table if not exists public.assistant_requests (
  link_id uuid not null references public.assistant_links(id) on delete cascade,
  request_id uuid not null,
  tool text not null,
  args_hash text not null,
  amount_cents integer not null default 0 check (amount_cents >= 0),
  order_id uuid,
  status text not null default 'started' check (status in ('started', 'done', 'failed')),
  -- How many times it was started without an answer in between.
  attempts integer not null default 1,
  result jsonb,
  started_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (link_id, request_id)
);

create table if not exists public.assistant_rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 0
);

do $$
declare t text;
begin
  foreach t in array array['assistant_clients','assistant_links','assistant_codes','assistant_tokens','assistant_requests','assistant_rate_limits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    -- Explicit, because tables created in public after 2026-10-30 get no default grant.
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $$;

-- True when this call is within p_limit calls per window for the bucket.
create or replace function public.assistant_rate_hit(p_bucket text, p_limit integer, p_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  insert into public.assistant_rate_limits as r (bucket, window_start, hits) values (p_bucket, clock_timestamp(), 1)
  on conflict (bucket) do update set
    hits = case when r.window_start <= clock_timestamp() - make_interval(secs => p_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= clock_timestamp() - make_interval(secs => p_seconds) then clock_timestamp() else r.window_start end
  returning hits into n;
  return n <= p_limit;
end $$;

-- Rows nobody can use any more. The payment job calls this every 5 minutes. An
-- app someone has connected keeps its registration for a year after the last
-- time, because an assistant may register once for everybody who uses it.
create or replace function public.assistant_tidy()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.assistant_rate_limits where window_start < now() - interval '1 day';
  delete from public.assistant_codes where expires_at < now() - interval '1 day';
  delete from public.assistant_requests where created_at < now() - interval '30 days';
  -- A connection with no refresh token left can't be used again.
  delete from public.assistant_links l where l.created_at < now() - interval '1 day'
    and not exists (select 1 from public.assistant_tokens t where t.link_id = l.id and t.kind = 'refresh' and t.expires_at > now());
  delete from public.assistant_clients c where not c.verified
    and case when c.last_used_at is null then c.created_at < now() - interval '90 days' else c.last_used_at < now() - interval '1 year' end
    and not exists (select 1 from public.assistant_links l where l.client_id = c.id);
end $$;

create or replace function public.assistant_store_tokens(p_link uuid, p_access text, p_refresh text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.assistant_tokens where link_id = p_link and expires_at < now();
  -- About two days of hourly refreshes. Older ones no longer work anyway.
  delete from public.assistant_tokens where link_id = p_link and token_hash not in (
    select token_hash from public.assistant_tokens where link_id = p_link order by created_at desc, token_hash limit 98);
  insert into public.assistant_tokens (token_hash, link_id, kind, expires_at, created_at) values
    (p_access, p_link, 'access', now() + interval '1 hour', clock_timestamp()),
    (p_refresh, p_link, 'refresh', now() + interval '60 days', clock_timestamp());
end $$;

-- A code for a connection. It works once: sending it again closes the
-- connection the first one made, because someone else may have read it.
--
-- Connecting the same app again changes the connection the person already has,
-- so the newest choice of access and limit is the only one, earlier tokens stop,
-- and what was already spent still counts. An app is the same when it uses the
-- same registration or the same https address for its answers. Apps on a
-- person's own computer share their addresses, so for those only the
-- registration counts.
create or replace function public.assistant_trade_code(
  p_code text, p_client text, p_challenge text, p_redirect text, p_access text, p_refresh text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare c public.assistant_codes%rowtype; link uuid; kept uuid[]; who uuid;
begin
  -- One at a time for each person, before any row is locked: a code and its
  -- connection are removed together, so two tries at once could block each other.
  select user_id into who from public.assistant_codes where code_hash = p_code and client_id = p_client;
  if not found then return jsonb_build_object('closed', 'code'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assistant_links:' || who::text, 0));
  update public.assistant_codes set used_at = now()
    where code_hash = p_code and client_id = p_client and used_at is null and expires_at > now()
    returning * into c;
  if not found then
    delete from public.assistant_links where id = (
      select link_id from public.assistant_codes where code_hash = p_code and client_id = p_client and used_at is not null);
    return jsonb_build_object('closed', 'code');
  end if;
  if c.code_challenge is distinct from p_challenge then return jsonb_build_object('closed', 'verifier'); end if;
  if p_redirect is not null and p_redirect <> c.redirect_uri then return jsonb_build_object('closed', 'redirect'); end if;
  select array_agg(l.id) into kept from (
    select id from public.assistant_links
    where user_id = c.user_id and (client_id = c.client_id or (redirect_uri = c.redirect_uri and redirect_uri like 'https:%'))
    order by id for update) l;
  if kept is null then
    -- One person keeps at most 20 connections; the longest unused goes first.
    delete from public.assistant_links where id in (
      select id from public.assistant_links where user_id = c.user_id
      order by coalesce(last_used_at, created_at) desc, id offset 19);
    insert into public.assistant_links (user_id, client_id, redirect_uri, access, daily_limit_cents)
      values (c.user_id, c.client_id, c.redirect_uri, c.access, c.daily_limit_cents) returning id into link;
  else
    link := kept[1];
    update public.assistant_requests set link_id = link where link_id = any(kept[2:]);
    delete from public.assistant_links where id = any(kept[2:]);
    delete from public.assistant_tokens where link_id = link;
    delete from public.assistant_codes where link_id = link;
    update public.assistant_links set client_id = c.client_id, redirect_uri = c.redirect_uri, access = c.access,
      daily_limit_cents = c.daily_limit_cents, created_at = now(), updated_at = now() where id = link;
  end if;
  update public.assistant_codes set link_id = link where code_hash = c.code_hash;
  update public.assistant_clients set last_used_at = now() where id = c.client_id;
  perform public.assistant_store_tokens(link, p_access, p_refresh);
  return jsonb_build_object('access', c.access);
end $$;

-- A refresh token for the next pair. An app that lost the answer may ask again
-- with the old token for 60 seconds; after that it is a copied token and the
-- connection is closed. The first use of a token also ends the others at
-- once, with no 60 seconds: only a second holder could still have one of those.
create or replace function public.assistant_trade_refresh(p_token text, p_client text, p_access text, p_refresh text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare link public.assistant_links%rowtype; used timestamptz;
begin
  -- The connection is locked first, so two refreshes at once run one after the other.
  select * into link from public.assistant_links where client_id = p_client and id = (
    select link_id from public.assistant_tokens where token_hash = p_token and kind = 'refresh' and expires_at > now()) for update;
  if not found then return jsonb_build_object('closed', 'ended'); end if;
  select replaced_at into used from public.assistant_tokens where token_hash = p_token and kind = 'refresh' and link_id = link.id;
  if not found then return jsonb_build_object('closed', 'ended'); end if;
  if used is not null and clock_timestamp() - used > interval '60 seconds' then
    delete from public.assistant_links where id = link.id;
    return jsonb_build_object('closed', 'reused');
  end if;
  if used is null then
    update public.assistant_tokens set replaced_at = clock_timestamp() - case when token_hash = p_token then interval '0' else interval '1 hour' end
      where link_id = link.id and kind = 'refresh' and replaced_at is null;
  end if;
  perform public.assistant_store_tokens(link.id, p_access, p_refresh);
  return jsonb_build_object('access', link.access);
end $$;

-- Who an access token acts for. The account is read every time, so a deleted
-- or banned account stops working at once whatever its tokens say.
create or replace function public.assistant_resolve_token(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select l.id, l.user_id, l.access, l.daily_limit_cents, l.last_used_at, c.name, p.id as profile_id, to_jsonb(u) as account
    into r
    from public.assistant_tokens t
    join public.assistant_links l on l.id = t.link_id
    join public.assistant_clients c on c.id = l.client_id
    join auth.users u on u.id = l.user_id
    join public.profiles p on p.user_id = l.user_id
    where t.token_hash = p_token and t.kind = 'access' and t.expires_at > now();
  if not found then return null; end if;
  if (r.account->>'banned_until')::timestamptz > now() or r.account->>'deleted_at' is not null then return null; end if;
  if r.last_used_at is null or r.last_used_at < now() - interval '10 minutes' then
    update public.assistant_links set last_used_at = now() where id = r.id;
  end if;
  return jsonb_build_object('linkId', r.id, 'userId', r.user_id, 'profileId', r.profile_id,
    'access', r.access, 'dailyLimitCents', r.daily_limit_cents, 'assistant', r.name);
end $$;

-- What an assistant has committed on this connection in the last 24 hours.
create or replace function public.assistant_spent(p_link uuid)
returns integer language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(amount_cents), 0)::integer from public.assistant_requests
  where link_id = p_link and status in ('started', 'done') and created_at > now() - interval '24 hours'
$$;

-- Starts a request once. A retry with the same id gets the first answer; the
-- same id with different details is refused; a payment that would pass the daily
-- limit is refused. The connection is locked, so two orders at once can't both
-- fit under a limit that has room for one.
create or replace function public.assistant_begin_request(
  p_link uuid, p_request uuid, p_tool text, p_args text, p_amount integer, p_order uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare link public.assistant_links%rowtype; r public.assistant_requests%rowtype; spent integer;
begin
  select * into link from public.assistant_links where id = p_link for update;
  if not found then return jsonb_build_object('state', 'ended'); end if;
  if link.access = 'read' then return jsonb_build_object('state', 'read_only'); end if;
  delete from public.assistant_requests where link_id = p_link and created_at < now() - interval '30 days';
  select * into r from public.assistant_requests where link_id = p_link and request_id = p_request;
  -- A refused request did nothing, so its id may be used again, also with corrected details.
  if found and r.status <> 'failed' then
    if r.tool <> p_tool or r.args_hash <> p_args then return jsonb_build_object('state', 'conflict'); end if;
    if r.status = 'done' then return jsonb_build_object('state', 'done', 'result', r.result); end if;
    if r.status = 'started' and r.started_at > clock_timestamp() - interval '90 seconds' then return jsonb_build_object('state', 'busy'); end if;
  end if;
  if p_amount > 0 then
    if link.access <> 'pay' then return jsonb_build_object('state', 'no_pay'); end if;
    select public.assistant_spent(p_link) - case when r.status = 'started' and r.created_at > now() - interval '24 hours' then r.amount_cents else 0 end into spent;
    if spent + p_amount > link.daily_limit_cents then
      return jsonb_build_object('state', 'limit', 'limitCents', link.daily_limit_cents, 'leftCents', greatest(0, link.daily_limit_cents - spent));
    end if;
  end if;
  insert into public.assistant_requests as q (link_id, request_id, tool, args_hash, amount_cents, order_id)
    values (p_link, p_request, p_tool, p_args, p_amount, p_order)
    on conflict (link_id, request_id) do update set status = 'started', result = null, tool = excluded.tool, args_hash = excluded.args_hash,
      amount_cents = case when q.status = 'started' then greatest(q.amount_cents, excluded.amount_cents) else excluded.amount_cents end,
      order_id = case when q.status = 'started' then coalesce(excluded.order_id, q.order_id) else excluded.order_id end, attempts = case when q.status = 'started' then q.attempts + 1 else 1 end,
      started_at = clock_timestamp(), created_at = clock_timestamp();
  return jsonb_build_object('state', 'started');
end $$;

-- How a request ended. A refusal gives its amount back only when nothing came
-- before it: if an earlier try stopped without an answer, that try may have paid,
-- so the amount stays counted.
create or replace function public.assistant_finish_request(p_link uuid, p_request uuid, p_ok boolean, p_result jsonb)
returns void language sql security invoker set search_path = '' as $$
  update public.assistant_requests set status = case when p_ok then 'done' when attempts > 1 then 'started' else 'failed' end, result = p_result
  where link_id = p_link and request_id = p_request and status = 'started'
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'assistant_rate_hit(text,integer,integer)', 'assistant_tidy()', 'assistant_store_tokens(uuid,text,text)',
    'assistant_trade_code(text,text,text,text,text,text)', 'assistant_trade_refresh(text,text,text,text)',
    'assistant_resolve_token(text)', 'assistant_spent(uuid)',
    'assistant_begin_request(uuid,uuid,text,text,integer,uuid)', 'assistant_finish_request(uuid,uuid,boolean,jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
