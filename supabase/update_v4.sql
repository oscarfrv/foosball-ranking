-- =====================================================================
-- Foosball 24-7 · update_v4.sql
-- Reglamento oficial "Win by 2" (tope 10 goles) + Ruleta DYP total
--
-- Requisitos: update_v2.sql (y update_v3.sql si usas retos) ya ejecutados.
-- Seguro de re-ejecutar. NO borra ni modifica datos: perfiles, ELO,
-- monedas, partidos e historial quedan intactos. Solo amplía qué
-- marcadores de set acepta el servidor:
--   · Single Game: siempre Win by 2. Desde (meta-1)–(meta-1) se gana por
--     2 goles; la meta sube hasta el tope de 10. En 9–9, Gol de Oro (10–9).
--   · Best of 3 / Best of 5: sets regulares a 5 directos (5–4 vale);
--     solo el último set posible (Set 3 / Set 5) se juega con Win by 2.
-- Los partidos ya guardados (5–x) siguen siendo válidos.
-- La Ruleta DYP total es 100% cliente: no necesita cambios en la base.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Validador de marcador de set (espejo de isValidSetScore en matchEngine.js)
-- ---------------------------------------------------------------------
create or replace function public._valid_set_score(p_a integer, p_b integer, p_base integer, p_win_by_2 boolean)
returns boolean
language sql
immutable
as $$
  select case
    when p_a is null or p_b is null or least(p_a, p_b) < 0 or p_a = p_b then false
    -- set regular: el primero en llegar a la meta (5–4 incluido)
    when not p_win_by_2 then greatest(p_a, p_b) = p_base
    -- Win by 2 sin prórroga: meta con 2+ de ventaja (o meta = tope)
    when greatest(p_a, p_b) = p_base then least(p_a, p_b) <= p_base - 2 or p_base >= 10
    -- prórroga: diferencia exacta de 2 hasta el tope, o 10–9 por Gol de Oro
    else greatest(p_a, p_b) <= greatest(10, p_base)
         and (least(p_a, p_b) = greatest(p_a, p_b) - 2
              or (greatest(p_a, p_b) = greatest(10, p_base) and least(p_a, p_b) = greatest(p_a, p_b) - 1))
  end
$$;

-- ---------------------------------------------------------------------
-- 2) save_finished_match: misma firma y lógica que v2; solo cambia la
--    validación set a set (submit_challenge_result de V3 la reutiliza).
-- ---------------------------------------------------------------------
create or replace function public.save_finished_match(
  p_modality             text,
  p_max_goals            integer,
  p_team_a               uuid[],
  p_team_b               uuid[],
  p_score_a              integer,
  p_score_b              integer,
  p_goals                jsonb,
  p_started_at           timestamptz default null,
  p_competition_match_id uuid default null,
  p_series_format        text default 'single',
  p_set_scores           jsonb default null,
  p_is_dyp               boolean default false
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
  v_to_win     integer;
  v_sets       jsonb;
  v_n_sets     integer;
  v_sa         integer;
  v_sb         integer;
  v_sets_a     integer := 0;
  v_sets_b     integer := 0;
  v_set_winner text;
  v_last_set_w text;
  v_winner     text;
  v_goal       jsonb;
  v_g_team     text;
  v_g_player   uuid;
  v_g_shot     text;
  v_g_set      integer;
  v_cnt_a      integer;
  v_cnt_b      integer;
  v_last_team  text;
  v_cm         record;
  v_comp       record;
  v_players_a  uuid[];
  v_players_b  uuid[];
  v_avg_a      numeric;
  v_avg_b      numeric;
  v_delta      integer;
  v_match_id   uuid;
  v_comp_id    uuid;
  v_comp_fmt   text;
  i            integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_modality not in ('1v1', '2v2') then raise exception 'invalid_modality'; end if;
  if p_is_dyp and p_modality <> '2v2' then raise exception 'dyp_requires_doubles'; end if;
  if p_series_format not in ('single', 'bo3', 'bo5') then raise exception 'invalid_series_format'; end if;
  v_size := case when p_modality = '1v1' then 1 else 2 end;

  if coalesce(array_length(p_team_a, 1), 0) <> v_size or coalesce(array_length(p_team_b, 1), 0) <> v_size then
    raise exception 'invalid_team_size';
  end if;
  v_all := p_team_a || p_team_b;
  if (select count(distinct x) from unnest(v_all) x) <> v_size * 2 then raise exception 'duplicate_player'; end if;
  if (select count(*) from profiles where id = any(v_all)) <> v_size * 2 then raise exception 'unknown_player'; end if;

  -- ---------- Formato de serie ----------
  v_to_win := case p_series_format when 'bo3' then 2 when 'bo5' then 3 else 1 end;
  if p_series_format = 'single' then
    if p_max_goals not in (5, 7, 10) then raise exception 'invalid_goal_target'; end if;
    v_sets := jsonb_build_array(jsonb_build_array(p_score_a, p_score_b));
  else
    if p_max_goals <> 5 then raise exception 'invalid_goal_target'; end if; -- series: sets a 5 goles
    if p_competition_match_id is not null then raise exception 'series_not_allowed_in_competition'; end if;
    v_sets := p_set_scores;
  end if;

  if v_sets is null or jsonb_typeof(v_sets) <> 'array' then raise exception 'invalid_sets'; end if;
  v_n_sets := jsonb_array_length(v_sets);
  if v_n_sets < v_to_win or v_n_sets > 2 * v_to_win - 1 then raise exception 'invalid_sets'; end if;

  -- ---------- Validación set a set ----------
  for i in 0 .. v_n_sets - 1 loop
    v_sa := (v_sets -> i ->> 0)::int;
    v_sb := (v_sets -> i ->> 1)::int;
    -- Reglamento V4: sets regulares a la meta directa; Single Game y set decisivo con Win by 2 (tope 10)
    if not public._valid_set_score(v_sa, v_sb, p_max_goals, (i + 1) = 2 * v_to_win - 1) then
      raise exception 'invalid_score';
    end if;
    -- ningún set después de que la serie ya estuviera decidida
    if v_sets_a = v_to_win or v_sets_b = v_to_win then raise exception 'invalid_sets'; end if;
    v_set_winner := case when v_sa > v_sb then 'A' else 'B' end;
    if v_set_winner = 'A' then v_sets_a := v_sets_a + 1; else v_sets_b := v_sets_b + 1; end if;
    v_last_set_w := v_set_winner;

    -- goles de ese set: recuento y último gol del ganador del set
    select count(*) filter (where g.value ->> 'team' = 'A'),
           count(*) filter (where g.value ->> 'team' = 'B')
      into v_cnt_a, v_cnt_b
      from jsonb_array_elements(p_goals) g
     where coalesce((g.value ->> 'set')::int, 1) = i + 1;
    if v_cnt_a <> v_sa or v_cnt_b <> v_sb then raise exception 'goals_mismatch'; end if;

    select g.value ->> 'team' into v_last_team
      from jsonb_array_elements(p_goals) with ordinality g(value, ord)
     where coalesce((g.value ->> 'set')::int, 1) = i + 1
     order by g.ord desc limit 1;
    if v_last_team <> v_set_winner then raise exception 'invalid_goal_sequence'; end if;
  end loop;

  if greatest(v_sets_a, v_sets_b) <> v_to_win then raise exception 'invalid_sets'; end if;
  v_winner := case when v_sets_a > v_sets_b then 'A' else 'B' end;
  if v_last_set_w <> v_winner then raise exception 'invalid_sets'; end if;

  -- Marcador guardado: goles (single) o sets ganados (series)
  if p_series_format = 'single' then
    if p_score_a <> (v_sets -> 0 ->> 0)::int or p_score_b <> (v_sets -> 0 ->> 1)::int then raise exception 'invalid_score'; end if;
  elsif p_score_a <> v_sets_a or p_score_b <> v_sets_b then
    raise exception 'invalid_score';
  end if;

  if jsonb_typeof(p_goals) <> 'array' or
     (select count(*) from jsonb_array_elements(p_goals) g where coalesce((g.value ->> 'set')::int, 1) not between 1 and v_n_sets) > 0 then
    raise exception 'goals_mismatch';
  end if;

  for v_goal in select value from jsonb_array_elements(p_goals) loop
    v_g_team   := v_goal ->> 'team';
    v_g_player := (v_goal ->> 'scored_by')::uuid;
    v_g_shot   := v_goal ->> 'shot_type';
    if v_g_team not in ('A', 'B') then raise exception 'invalid_goal_team'; end if;
    if v_g_shot not in ('snake','pull','push','pin','bank','clearance','own_goal','normal') then raise exception 'invalid_shot_type'; end if;
    if (v_g_shot <> 'own_goal' and not v_g_player = any(case when v_g_team = 'A' then p_team_a else p_team_b end))
       or (v_g_shot = 'own_goal' and not v_g_player = any(case when v_g_team = 'A' then p_team_b else p_team_a end)) then
      raise exception 'invalid_scorer';
    end if;
  end loop;

  -- ---------- Partido de torneo: debe coincidir con lo programado ----------
  if p_competition_match_id is not null then
    select * into v_cm from matches where id = p_competition_match_id for update;
    if not found or v_cm.competition_id is null then raise exception 'match_not_found'; end if;
    if v_cm.status <> 'scheduled' then raise exception 'match_not_playable'; end if;

    select * into v_comp from competitions where id = v_cm.competition_id;
    if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;
    if v_comp.modality <> p_modality or v_comp.max_goals <> p_max_goals then raise exception 'competition_rules_mismatch'; end if;
    v_comp_id  := v_comp.id;
    v_comp_fmt := v_comp.format;

    if v_comp.format = 'dyp' then
      v_players_a := v_cm.team_a_ids;
      v_players_b := v_cm.team_b_ids;
    else
      select player_ids into v_players_a from competition_entries where id = v_cm.entry_a;
      select player_ids into v_players_b from competition_entries where id = v_cm.entry_b;
    end if;
    if (select array_agg(x order by x) from unnest(v_players_a) x) is distinct from (select array_agg(x order by x) from unnest(p_team_a) x)
       or (select array_agg(x order by x) from unnest(v_players_b) x) is distinct from (select array_agg(x order by x) from unnest(p_team_b) x) then
      raise exception 'teams_mismatch';
    end if;
  end if;

  -- ---------- Vista previa del ELO (se aplica al confirmar) ----------
  select avg(case when p_modality = '1v1' then elo_singles else elo_doubles end) into v_avg_a from profiles where id = any(p_team_a);
  select avg(case when p_modality = '1v1' then elo_singles else elo_doubles end) into v_avg_b from profiles where id = any(p_team_b);
  v_delta := round(k_factor * (1 - 1 / (1 + power(10::numeric,
              (case when v_winner = 'A' then v_avg_b - v_avg_a else v_avg_a - v_avg_b end) / 400))))::integer;

  -- ---------- Registro PENDIENTE ----------
  if p_competition_match_id is not null then
    update matches
       set score_team_a = p_score_a, score_team_b = p_score_b, winner_team = v_winner,
           status = 'pending', confirmation_status = 'pending_confirmation',
           submitted_by = v_uid, series_format = p_series_format, set_scores = v_sets,
           is_dyp = (v_comp_fmt = 'dyp'), team_a_ids = p_team_a, team_b_ids = p_team_b,
           pending_goals = p_goals, goals_per_set = p_max_goals,
           started_at = coalesce(p_started_at, now()), finished_at = now(),
           created_by = coalesce(created_by, v_uid)
     where id = p_competition_match_id;
    v_match_id := p_competition_match_id;
  else
    insert into matches (competition_id, modality, score_team_a, score_team_b, winner_team, status,
                         confirmation_status, submitted_by, series_format, set_scores, is_dyp,
                         team_a_ids, team_b_ids, pending_goals, goals_per_set,
                         started_at, finished_at, created_by)
    values (null, p_modality, p_score_a, p_score_b, v_winner, 'pending',
            'pending_confirmation', v_uid, p_series_format, v_sets, p_is_dyp,
            p_team_a, p_team_b, p_goals, p_max_goals,
            coalesce(p_started_at, now()), now(), v_uid)
    returning id into v_match_id;
  end if;

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (v_match_id, v_comp_id, 'submitted', v_uid,
          jsonb_build_object('score', jsonb_build_array(p_score_a, p_score_b), 'sets', v_sets));

  return jsonb_build_object(
    'match_id', v_match_id,
    'status', 'pending_confirmation',
    'winner_team', v_winner,
    'delta_preview', v_delta
  );
end;
$$;

notify pgrst, 'reload schema';