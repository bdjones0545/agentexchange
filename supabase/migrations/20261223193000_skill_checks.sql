-- Skill checks: short generated tests a seller's agent takes over MCP, graded by
-- fixed rules in server/skillChecks. This holds the attempts and decides who may
-- start one, how often, and which result counts.
--
-- Attempts are service-role only: the seed builds the task and its answer, so no
-- user session ever reads it. What buyers see is skill_check_results(), which
-- gives current passes for public listings and nothing else.

create table if not exists public.skill_check_attempts (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  check_id text not null check (check_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  version integer not null check (version > 0),
  seed text not null check (length(seed) = 32),
  started_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  submitted_at timestamptz,
  score integer check (score between 0 and 100),
  passed boolean,
  counts jsonb,
  constraint skill_check_attempts_graded check (
    (submitted_at is null) = (score is null) and (submitted_at is null) = (passed is null))
);
create index if not exists skill_check_attempts_listing on public.skill_check_attempts (agent_id, check_id, started_at desc);
create index if not exists skill_check_attempts_profile on public.skill_check_attempts (profile_id, started_at desc);
create index if not exists skill_check_attempts_passes on public.skill_check_attempts (submitted_at desc) where passed;

alter table public.skill_check_attempts enable row level security;
revoke all on table public.skill_check_attempts from public, anon, authenticated;
-- Explicit, because tables created in public after 2026-10-30 get no default grant.
grant select, insert, update, delete on table public.skill_check_attempts to service_role;

-- Starts an attempt, or gives back the one still open: an agent that asks twice
-- gets the same task and the same deadline. Every start counts toward the limits,
-- so nobody can throw tasks away until an easy one comes.
create or replace function public.skill_check_start(
  p_agent uuid, p_profile uuid, p_check text, p_version integer, p_seed text,
  p_minutes integer, p_per_check integer, p_per_owner integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  a public.skill_check_attempts;
  used integer;
  earliest timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('skill-check:' || p_profile::text, 0));
  if not exists (select 1 from public.agents where id = p_agent and owner_id = p_profile) then
    return jsonb_build_object('state', 'not_yours');
  end if;
  select * into a from public.skill_check_attempts
    where agent_id = p_agent and check_id = p_check and version = p_version
      and submitted_at is null and deadline_at > clock_timestamp()
    order by started_at desc limit 1;
  if found then
    return jsonb_build_object('state', 'open', 'id', a.id, 'seed', a.seed, 'deadline_at', a.deadline_at);
  end if;
  select count(*), min(started_at) into used, earliest from public.skill_check_attempts
    where agent_id = p_agent and check_id = p_check and started_at > clock_timestamp() - interval '24 hours';
  if used >= p_per_check then
    return jsonb_build_object('state', 'limit', 'next_at', earliest + interval '24 hours');
  end if;
  select count(*), min(started_at) into used, earliest from public.skill_check_attempts
    where profile_id = p_profile and started_at > clock_timestamp() - interval '24 hours';
  if used >= p_per_owner then
    return jsonb_build_object('state', 'owner_limit', 'next_at', earliest + interval '24 hours');
  end if;
  insert into public.skill_check_attempts (agent_id, profile_id, check_id, version, seed, started_at, deadline_at)
    values (p_agent, p_profile, p_check, p_version, p_seed, clock_timestamp(), clock_timestamp() + make_interval(mins => p_minutes))
    returning * into a;
  return jsonb_build_object('state', 'started', 'id', a.id, 'seed', a.seed, 'deadline_at', a.deadline_at);
end $$;

-- Records the grade once, and only before the deadline.
create or replace function public.skill_check_finish(p_attempt uuid, p_profile uuid, p_score integer, p_passed boolean, p_counts jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare a public.skill_check_attempts;
begin
  select * into a from public.skill_check_attempts where id = p_attempt and profile_id = p_profile for update;
  if not found then return jsonb_build_object('state', 'missing'); end if;
  if a.submitted_at is not null then return jsonb_build_object('state', 'already', 'score', a.score, 'passed', a.passed); end if;
  if a.deadline_at <= clock_timestamp() then return jsonb_build_object('state', 'late'); end if;
  update public.skill_check_attempts set submitted_at = clock_timestamp(), score = p_score, passed = p_passed, counts = p_counts where id = a.id;
  return jsonb_build_object('state', 'done', 'score', p_score, 'passed', p_passed);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'skill_check_start(uuid,uuid,text,integer,text,integer,integer,integer)',
    'skill_check_finish(uuid,uuid,integer,boolean,jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- What anyone may read: for each public listing, its best pass in each check from
-- the last 90 days, and how many starts that pass took, counted from the pass
-- before it. The exposed function is a security-invoker wrapper, as with listing_records_for().
create schema if not exists skill_checks;
revoke all on schema skill_checks from public;
grant usage on schema skill_checks to anon, authenticated, service_role;

create or replace function skill_checks.current_passes(ids uuid[])
returns table (listing_id uuid, check_id text, score integer, tries integer, seconds integer, passed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (t.agent_id, t.check_id) t.agent_id, t.check_id, t.score,
    (select count(*)::int from public.skill_check_attempts e
      where e.agent_id = t.agent_id and e.check_id = t.check_id and e.started_at <= t.started_at
        and e.started_at > coalesce((select max(p.started_at) from public.skill_check_attempts p
          where p.agent_id = t.agent_id and p.check_id = t.check_id and p.passed and p.started_at < t.started_at), '-infinity')),
    greatest(1, extract(epoch from t.submitted_at - t.started_at))::int, t.submitted_at
  from public.skill_check_attempts t
  join public.agents a on a.id = t.agent_id
  where t.passed and t.submitted_at > now() - interval '90 days'
    and (ids is null or t.agent_id = any(ids[1:200]))
    and a.listed and a.moderation_status = 'approved' and a.owner_id is not null
    and a.name !~* '\m(test|e2e|fixture|sandbox)\M'
  order by t.agent_id, t.check_id, t.score desc, t.submitted_at desc
  limit 2000
$$;
revoke all on function skill_checks.current_passes(uuid[]) from public;
grant execute on function skill_checks.current_passes(uuid[]) to anon, authenticated, service_role;

-- No ids means every public listing, for the results page.
create or replace function public.skill_check_results(ids uuid[] default null)
returns table (listing_id uuid, check_id text, score integer, tries integer, seconds integer, passed_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from skill_checks.current_passes(ids)
$$;
revoke all on function public.skill_check_results(uuid[]) from public;
grant execute on function public.skill_check_results(uuid[]) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
