-- =====================================================================
-- Foosball 24-7 · Fase 2 · Guardado transaccional de partidos
-- Ejecutar en Supabase > SQL Editor (una sola vez; es idempotente).
--
-- Por qué una función y no inserts desde el navegador:
--   * Todo ocurre en UNA transacción real: si algo falla, no se guarda nada.
--   * El ELO se recalcula en el servidor con los valores actuales (bloqueando
--     las filas), así nadie puede inventarse puntos desde la consola.
--   * Las políticas RLS de `profiles` siguen prohibiendo UPDATE desde el cliente.
--
-- Valores usados (texto):
--   matches.modality / elo_history.modality : '1v1' | '2v2'
--   matches.winner_team, *.team             : 'A' | 'B'
--   matches.status                          : 'finished'
--   match_goals.shot_type                   : snake | pull | push | pin | bank |
--                                             clearance | own_goal | normal
--   match_goals.team = equipo que SUMA el gol. En un autogol, scored_by es
--   un jugador del equipo contrario.
-- =====================================================================

create or replace function public.save_finished_match(
  p_modality   text,
  p_max_goals  integer,
  p_team_a     uuid[],
  p_team_b     uuid[],
  p_score_a    integer,
  p_score_b    integer,
  p_goals      jsonb,
  p_started_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k_factor     constant integer := 32;
  v_uid        uuid := auth.uid();
  v_size       integer;
  v_all        uuid[];
  v_winner     text;
  v_avg_a      numeric;
  v_avg_b      numeric;
  v_exp_winner numeric;
  v_delta      integer;
  v_match_id   uuid;
  v_goal       jsonb;
  v_idx        integer := 0;
  v_count_a    integer := 0;
  v_count_b    integer := 0;
  v_last_team  text;
  v_g_team     text;
  v_g_player   uuid;
  v_g_shot     text;
  v_pid        uuid;
  v_team       text;
  v_before     integer;
  v_after      integer;
  v_change     integer;
  v_changes    jsonb := '[]'::jsonb;
begin
  -- ---------- Validaciones ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_modality not in ('1v1', '2v2') then
    raise exception 'invalid_modality';
  end if;
  v_size := case when p_modality = '1v1' then 1 else 2 end;

  if coalesce(array_length(p_team_a, 1), 0) <> v_size
     or coalesce(array_length(p_team_b, 1), 0) <> v_size then
    raise exception 'invalid_team_size';
  end if;

  v_all := p_team_a || p_team_b;
  if (select count(distinct x) from unnest(v_all) as x) <> v_size * 2 then
    raise exception 'duplicate_player';
  end if;

  if (select count(*) from profiles where id = any(v_all)) <> v_size * 2 then
    raise exception 'unknown_player';
  end if;

  if p_max_goals not in (5, 7, 10) then
    raise exception 'invalid_goal_target';
  end if;

  if greatest(p_score_a, p_score_b) <> p_max_goals
     or least(p_score_a, p_score_b) < 0
     or least(p_score_a, p_score_b) >= p_max_goals then
    raise exception 'invalid_score';
  end if;
  v_winner := case when p_score_a > p_score_b then 'A' else 'B' end;

  if jsonb_typeof(p_goals) <> 'array'
     or jsonb_array_length(p_goals) <> p_score_a + p_score_b then
    raise exception 'goals_mismatch';
  end if;

  for v_goal in select value from jsonb_array_elements(p_goals) loop
    v_g_team   := v_goal ->> 'team';
    v_g_player := (v_goal ->> 'scored_by')::uuid;
    v_g_shot   := v_goal ->> 'shot_type';

    if v_g_team not in ('A', 'B') then raise exception 'invalid_goal_team'; end if;
    if v_g_shot not in ('snake','pull','push','pin','bank','clearance','own_goal','normal') then
      raise exception 'invalid_shot_type';
    end if;

    -- Gol normal: lo mete alguien del equipo que suma. Autogol: alguien del rival.
    if (v_g_shot <> 'own_goal' and not v_g_player = any(case when v_g_team = 'A' then p_team_a else p_team_b end))
       or (v_g_shot = 'own_goal' and not v_g_player = any(case when v_g_team = 'A' then p_team_b else p_team_a end)) then
      raise exception 'invalid_scorer';
    end if;

    if v_g_team = 'A' then v_count_a := v_count_a + 1; else v_count_b := v_count_b + 1; end if;
    v_last_team := v_g_team;
  end loop;

  if v_count_a <> p_score_a or v_count_b <> p_score_b then
    raise exception 'goals_mismatch';
  end if;
  -- El gol que cierra el partido tiene que ser del ganador.
  if v_last_team <> v_winner then
    raise exception 'invalid_goal_sequence';
  end if;

  -- ---------- ELO (bloqueando filas para evitar carreras) ----------
  perform 1 from profiles where id = any(v_all) order by id for update;

  select avg(case when p_modality = '1v1' then elo_singles else elo_doubles end)
    into v_avg_a from profiles where id = any(p_team_a);
  select avg(case when p_modality = '1v1' then elo_singles else elo_doubles end)
    into v_avg_b from profiles where id = any(p_team_b);

  if v_winner = 'A' then
    v_exp_winner := 1 / (1 + power(10::numeric, (v_avg_b - v_avg_a) / 400));
  else
    v_exp_winner := 1 / (1 + power(10::numeric, (v_avg_a - v_avg_b) / 400));
  end if;
  v_delta := round(k_factor * (1 - v_exp_winner))::integer;

  -- ---------- matches ----------
  insert into matches (competition_id, modality, score_team_a, score_team_b,
                       winner_team, status, started_at, finished_at, created_by)
  values (null, p_modality, p_score_a, p_score_b,
          v_winner, 'finished', coalesce(p_started_at, now()), now(), v_uid)
  returning id into v_match_id;

  -- ---------- participantes, historial y perfiles ----------
  foreach v_pid in array v_all loop
    v_team := case when v_pid = any(p_team_a) then 'A' else 'B' end;

    select case when p_modality = '1v1' then elo_singles else elo_doubles end
      into v_before from profiles where id = v_pid;

    v_change := case when v_team = v_winner then v_delta else -v_delta end;
    v_after  := v_before + v_change;

    insert into match_participants (match_id, player_id, team, elo_before, elo_after)
    values (v_match_id, v_pid, v_team, v_before, v_after);

    insert into elo_history (player_id, match_id, modality, elo_before, elo_after, change_amount)
    values (v_pid, v_match_id, p_modality, v_before, v_after, v_change);

    if p_modality = '1v1' then
      update profiles set elo_singles = v_after where id = v_pid;
    else
      update profiles set elo_doubles = v_after where id = v_pid;
    end if;

    v_changes := v_changes || jsonb_build_object(
      'player_id', v_pid, 'team', v_team,
      'elo_before', v_before, 'elo_after', v_after, 'delta', v_change
    );
  end loop;

  -- ---------- goles ----------
  for v_goal in select value from jsonb_array_elements(p_goals) loop
    v_idx := v_idx + 1;
    insert into match_goals (match_id, scored_by, team, shot_type, goal_order)
    values (v_match_id,
            (v_goal ->> 'scored_by')::uuid,
            v_goal ->> 'team',
            v_goal ->> 'shot_type',
            v_idx);
  end loop;

  return jsonb_build_object(
    'match_id', v_match_id,
    'winner_team', v_winner,
    'delta', v_delta,
    'changes', v_changes
  );
end;
$$;

-- Solo usuarios con sesión pueden llamarla.
revoke all on function public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz) from public, anon;
grant execute on function public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz) to authenticated;

-- Lectura pública del historial (para futuras vistas de partidos).
alter table public.matches            enable row level security;
alter table public.match_participants enable row level security;
alter table public.match_goals        enable row level security;
alter table public.elo_history        enable row level security;

drop policy if exists "matches_select_public" on public.matches;
create policy "matches_select_public" on public.matches for select using (true);
drop policy if exists "match_participants_select_public" on public.match_participants;
create policy "match_participants_select_public" on public.match_participants for select using (true);
drop policy if exists "match_goals_select_public" on public.match_goals;
create policy "match_goals_select_public" on public.match_goals for select using (true);
drop policy if exists "elo_history_select_public" on public.elo_history;
create policy "elo_history_select_public" on public.elo_history for select using (true);
-- Sin políticas de INSERT/UPDATE: solo la función (security definer) escribe.

notify pgrst, 'reload schema';
