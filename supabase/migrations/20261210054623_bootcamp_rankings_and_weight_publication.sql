create or replace function public.bootcamp_live_snapshot(tournament jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'version', 2,
    'draw', tournament->'draw',
    'qualification', public.bootcamp_submitted_records(tournament->'qualification'),
    'elimination', public.bootcamp_submitted_records(tournament->'elimination')
  ) || jsonb_strip_nulls(jsonb_build_object(
    'weights', tournament->'weights',
    'seedOrder', tournament->'seedOrder'
  ));
$$;

revoke all on function public.bootcamp_live_snapshot(jsonb) from public, anon, authenticated;

create or replace function public.bootcamp_publish_results()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  published jsonb := public.bootcamp_live_snapshot(new.state);
begin
  update public.bootcamp_live_results
    set state = published, revision = new.revision
    where id = new.id and state is distinct from published;
  return new;
end;
$$;
