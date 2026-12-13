-- Only the review API may read the published snapshot. Raw link credentials stay in the browser.
create table if not exists public.client_report_links (
  link_hash text primary key check (link_hash ~ '^[0-9a-f]{64}$'),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  published bigint not null,
  expires_at bigint not null check (expires_at > published),
  version integer not null default 1 check (version > 0),
  report jsonb not null,
  reply jsonb
);
alter table public.client_report_links enable row level security;
revoke all on table public.client_report_links from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.client_report_links to service_role;
create index if not exists client_report_expiry on public.client_report_links (expires_at);
create index if not exists client_report_owner on public.client_report_links (owner_id);
create index if not exists client_report_org on public.client_report_links (organization_id);
