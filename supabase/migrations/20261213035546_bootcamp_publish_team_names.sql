create or replace function public.bootcamp_live_snapshot(tournament jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'version', 2,
    'draw', tournament->'draw',
    'qualification', public.bootcamp_public_score_records(tournament->'qualification'),
    'elimination', public.bootcamp_public_score_records(tournament->'elimination')
  ) || jsonb_strip_nulls(jsonb_build_object(
    'weights', tournament->'weights',
    'seedOrder', tournament->'seedOrder',
    'teamNames', tournament->'teamNames'
  ));
$$;
