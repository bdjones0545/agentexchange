-- Extend the campaign allowlist only. Keep the existing tracking grants.
create or replace function acquisition.track(code text,action text,request_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if code is null or length(code)>56 or code !~ '^(direct|seller|search|referral|(partner|workforcio|github)-[0-9]{2})/(home|catalog|developers|pricing|listing|store|competitor-research|spreadsheet-cleanup|supplier-comparison|ai-evaluation-review|seo-audit|website-testing|data-analysis)$'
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
