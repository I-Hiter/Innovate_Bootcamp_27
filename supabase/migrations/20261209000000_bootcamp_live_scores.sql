begin;

create table if not exists public.bootcamp_referees (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.bootcamp_referee_state (
  id text primary key check (id = 'bootcamp-27'),
  revision integer not null default 0 check (revision >= 0),
  state jsonb not null check (coalesce(
    jsonb_typeof(state) = 'object'
    and state->'version' = '2'::jsonb
    and jsonb_typeof(state->'draw') = 'array'
    and jsonb_typeof(state->'qualification') = 'object'
    and jsonb_typeof(state->'elimination') = 'object',
    false
  ))
);

create table if not exists public.bootcamp_live_results (
  id text primary key check (id = 'bootcamp-27'),
  revision integer not null default 0 check (revision >= 0),
  state jsonb not null
);

alter table public.bootcamp_referees enable row level security;
alter table public.bootcamp_referee_state enable row level security;
alter table public.bootcamp_live_results enable row level security;

revoke all on public.bootcamp_referees, public.bootcamp_referee_state, public.bootcamp_live_results
  from public, anon, authenticated;
grant select on public.bootcamp_live_results to anon, authenticated;
grant select, update(state) on public.bootcamp_referee_state to authenticated;

create or replace function public.bootcamp_is_referee()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.bootcamp_referees where user_id = (select auth.uid())
  );
$$;

revoke all on function public.bootcamp_is_referee() from public, anon, authenticated;
grant execute on function public.bootcamp_is_referee() to authenticated;

drop policy if exists bootcamp_referee_reads_state on public.bootcamp_referee_state;
create policy bootcamp_referee_reads_state on public.bootcamp_referee_state
  for select to authenticated using ((select public.bootcamp_is_referee()));

drop policy if exists bootcamp_referee_updates_state on public.bootcamp_referee_state;
create policy bootcamp_referee_updates_state on public.bootcamp_referee_state
  for update to authenticated
  using ((select public.bootcamp_is_referee()))
  with check ((select public.bootcamp_is_referee()));

drop policy if exists bootcamp_viewers_read_results on public.bootcamp_live_results;
create policy bootcamp_viewers_read_results on public.bootcamp_live_results
  for select to anon, authenticated using (id = 'bootcamp-27');

create or replace function public.bootcamp_submitted_records(records jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key, jsonb_build_object(
    'teams', value->'teams',
    'rounds', value->'rounds',
    'submitted', true,
    'tieWinner', value->'tieWinner'
  )), '{}'::jsonb)
  from jsonb_each(records)
  where value->'submitted' = 'true'::jsonb;
$$;

create or replace function public.bootcamp_bump_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;

create or replace function public.bootcamp_publish_results()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  published jsonb;
begin
  published := jsonb_build_object(
    'version', 2,
    'draw', new.state->'draw',
    'qualification', public.bootcamp_submitted_records(new.state->'qualification'),
    'elimination', public.bootcamp_submitted_records(new.state->'elimination')
  );
  update public.bootcamp_live_results
    set state = published, revision = new.revision
    where id = new.id and state is distinct from published;
  return new;
end;
$$;

revoke all on function public.bootcamp_submitted_records(jsonb), public.bootcamp_bump_revision(),
  public.bootcamp_publish_results() from public, anon, authenticated;

drop trigger if exists bootcamp_referee_revision on public.bootcamp_referee_state;
create trigger bootcamp_referee_revision before update of state on public.bootcamp_referee_state
  for each row execute function public.bootcamp_bump_revision();

drop trigger if exists bootcamp_results_publication on public.bootcamp_referee_state;
create trigger bootcamp_results_publication after update of state on public.bootcamp_referee_state
  for each row execute function public.bootcamp_publish_results();

insert into public.bootcamp_referee_state (id, state)
values ('bootcamp-27', '{"version":2,"draw":[],"qualification":{},"elimination":{}}')
on conflict (id) do nothing;

insert into public.bootcamp_live_results (id, revision, state)
select id, revision, jsonb_build_object(
  'version', 2,
  'draw', state->'draw',
  'qualification', public.bootcamp_submitted_records(state->'qualification'),
  'elimination', public.bootcamp_submitted_records(state->'elimination')
) from public.bootcamp_referee_state
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'bootcamp_live_results'
  ) then
    alter publication supabase_realtime add table public.bootcamp_live_results;
  end if;
end;
$$;

commit;
