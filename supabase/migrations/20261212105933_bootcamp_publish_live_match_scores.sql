create or replace function public.bootcamp_public_score_records(records jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(score_record.key, jsonb_build_object(
    'teams', score_record.value->'teams',
    'rounds', (select jsonb_agg(jsonb_build_object(
      'areas', round_entry.value->'areas',
      'pickup', round_entry.value->'pickup',
      'placement', round_entry.value->'placement',
      'bonus', round_entry.value->'bonus',
      'preparation', round_entry.value->'preparation',
      'timer', round_entry.value->'timer'
    ) order by round_entry.position)
      from jsonb_array_elements(score_record.value->'rounds') with ordinality as round_entry(value, position)),
    'submitted', score_record.value->'submitted',
    'tieWinner', case when score_record.value->'submitted' = 'true'::jsonb then score_record.value->'tieWinner' end
  )), '{}'::jsonb)
  from jsonb_each(records) as score_record;
$$;

revoke all on function public.bootcamp_public_score_records(jsonb) from public, anon, authenticated;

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
    'seedOrder', tournament->'seedOrder'
  ));
$$;

with published as (
  select id, revision, public.bootcamp_live_snapshot(state) as state
  from public.bootcamp_referee_state
)
update public.bootcamp_live_results as results
set state = published.state, revision = published.revision
from published
where results.id = published.id
  and results.revision <= published.revision
  and results.state is distinct from published.state;
