-- =====================================================================
-- Foosball 24-7 · Fase 4 · Torneos (Liga y Eliminación Directa)
-- Ejecutar COMPLETO en Supabase > SQL Editor (es idempotente).
--
-- Qué hace:
--   1. Añade columnas a `competitions` y `matches`.
--   2. Crea `competition_entries` (inscritos: 1 jugador en 1v1, pareja en 2v2).
--   3. create_tournament(...)          → crea torneo + inscritos + calendario en 1 transacción.
--   4. advance_bracket_winner(match)   → propaga ganador / cierra torneo (idempotente).
--   5. save_finished_match(...)        → MISMA función de la Fase 2 + parámetro opcional
--                                        p_competition_match_id para jugar un partido del torneo.
--
-- Valores:
--   competitions.format : 'league' | 'knockout'
--   competitions.status : 'active' | 'finished'
--   matches.status      : 'waiting' (llave sin rivales aún) | 'scheduled' | 'finished'
-- =====================================================================

-- ---------- 1) Columnas nuevas ----------
alter table public.competitions add column if not exists created_by uuid references auth.users(id);
alter table public.competitions add column if not exists champion_entry_id uuid;
alter table public.competitions add column if not exists finished_at timestamptz;

alter table public.matches add column if not exists round integer;
alter table public.matches add column if not exists bracket_slot integer;

-- Los partidos programados aún no tienen marcador ni fechas
alter table public.matches alter column score_team_a drop not null;
alter table public.matches alter column score_team_b drop not null;
alter table public.matches alter column winner_team  drop not null;
alter table public.matches alter column started_at   drop not null;
alter table public.matches alter column finished_at  drop not null;

-- Si existía un CHECK de status solo con 'finished', se amplía
alter table public.matches drop constraint if exists matches_status_check;
alter table public.matches add constraint matches_status_check
  check (status in ('waiting', 'scheduled', 'in_progress', 'finished', 'cancelled'));

-- ---------- 2) Inscritos ----------
create table if not exists public.competition_entries (
  id             uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions(id) on delete cascade,
  seed           integer not null,
  name           text,
  player_ids     uuid[] not null,
  created_at     timestamptz not null default now(),
  unique (competition_id, seed)
);

alter table public.matches add column if not exists entry_a uuid references public.competition_entries(id) on delete cascade;
alter table public.matches add column if not exists entry_b uuid references public.competition_entries(id) on delete cascade;

create index if not exists matches_competition_idx on public.matches (competition_id, round, bracket_slot);
create index if not exists competition_entries_comp_idx on public.competition_entries (competition_id, seed);

-- ---------- Lectura pública ----------
alter table public.competitions        enable row level security;
alter table public.competition_entries enable row level security;

drop policy if exists "competitions_select_public" on public.competitions;
create policy "competitions_select_public" on public.competitions for select using (true);
drop policy if exists "competition_entries_select_public" on public.competition_entries;
create policy "competition_entries_select_public" on public.competition_entries for select using (true);
-- Sin INSERT/UPDATE directos: solo las funciones security definer escriben.


-- =====================================================================
-- 3) create_tournament
--    p_entries  : [{ "seed": 0, "name": "Ana & Beto", "player_ids": ["uuid", ...] }, ...]
--    p_fixtures : [{ "round": 1, "slot": 0, "a": 0, "b": 7 }, ...]   (a/b = seed o null)
-- =====================================================================
create or replace function public.create_tournament(
  p_name      text,
  p_format    text,
  p_modality  text,
  p_max_goals integer,
  p_entries   jsonb,
  p_fixtures  jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_name       text := btrim(coalesce(p_name, ''));
  v_team_size  integer;
  v_n          integer;
  v_rounds     integer;
  v_comp_id    uuid;
  v_entry      jsonb;
  v_fix        jsonb;
  v_entry_ids  uuid[] := '{}';
  v_new_id     uuid;
  v_all        uuid[] := '{}';
  v_players    uuid[];
  v_a          integer;
  v_b          integer;
  v_round      integer;
  v_slot       integer;
  v_status     text;
  r            integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if length(v_name) < 3 or length(v_name) > 60 then raise exception 'invalid_name'; end if;
  if p_format not in ('league', 'knockout') then raise exception 'invalid_format'; end if;
  if p_modality not in ('1v1', '2v2') then raise exception 'invalid_modality'; end if;
  if p_max_goals not in (5, 7, 10) then raise exception 'invalid_goal_target'; end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_typeof(p_fixtures) <> 'array' then raise exception 'invalid_payload'; end if;

  v_team_size := case when p_modality = '1v1' then 1 else 2 end;
  v_n := jsonb_array_length(p_entries);

  if p_format = 'league' and (v_n < 3 or v_n > 16) then raise exception 'invalid_entry_count'; end if;
  if p_format = 'knockout' and v_n not in (4, 8, 16) then raise exception 'invalid_entry_count'; end if;

  -- Inscritos: seeds 0..n-1, tamaño de equipo correcto, jugadores únicos y existentes
  for r in 0 .. v_n - 1 loop
    v_entry := p_entries -> r;
    if (v_entry ->> 'seed')::integer <> r then raise exception 'invalid_seed_order'; end if;
    select array_agg(x::uuid) into v_players from jsonb_array_elements_text(v_entry -> 'player_ids') as x;
    if coalesce(array_length(v_players, 1), 0) <> v_team_size then raise exception 'invalid_team_size'; end if;
    v_all := v_all || v_players;
  end loop;

  if (select count(distinct x) from unnest(v_all) as x) <> v_n * v_team_size then raise exception 'duplicate_player'; end if;
  if (select count(*) from profiles where id = any(v_all)) <> v_n * v_team_size then raise exception 'unknown_player'; end if;

  -- Calendario
  if p_format = 'league' then
    if jsonb_array_length(p_fixtures) <> v_n * (v_n - 1) / 2 then raise exception 'invalid_fixtures'; end if;
    if exists (
      select 1 from jsonb_array_elements(p_fixtures) f
      where (f ->> 'a') is null or (f ->> 'b') is null
         or (f ->> 'a')::int = (f ->> 'b')::int
         or (f ->> 'a')::int not between 0 and v_n - 1
         or (f ->> 'b')::int not between 0 and v_n - 1
    ) then raise exception 'invalid_fixtures'; end if;
    if (select count(distinct (least((f ->> 'a')::int, (f ->> 'b')::int), greatest((f ->> 'a')::int, (f ->> 'b')::int)))
        from jsonb_array_elements(p_fixtures) f) <> v_n * (v_n - 1) / 2 then
      raise exception 'invalid_fixtures';
    end if;
  else
    v_rounds := round(ln(v_n) / ln(2))::integer;
    if jsonb_array_length(p_fixtures) <> v_n - 1 then raise exception 'invalid_fixtures'; end if;
    for r in 1 .. v_rounds loop
      if (select count(*) from jsonb_array_elements(p_fixtures) f where (f ->> 'round')::int = r)
         <> v_n / power(2, r)::int then raise exception 'invalid_fixtures'; end if;
      if (select count(distinct (f ->> 'slot')::int) from jsonb_array_elements(p_fixtures) f
          where (f ->> 'round')::int = r and (f ->> 'slot')::int between 0 and v_n / power(2, r)::int - 1)
         <> v_n / power(2, r)::int then raise exception 'invalid_fixtures'; end if;
    end loop;
    -- Rondas posteriores: siempre vacías (se llenan con advance_bracket_winner)
    if exists (select 1 from jsonb_array_elements(p_fixtures) f
               where (f ->> 'round')::int > 1 and ((f ->> 'a') is not null or (f ->> 'b') is not null)) then
      raise exception 'invalid_fixtures';
    end if;
    -- Primera ronda: cada inscrito exactamente una vez
    if (select count(distinct s) from (
          select (f ->> 'a')::int as s from jsonb_array_elements(p_fixtures) f where (f ->> 'round')::int = 1
          union all
          select (f ->> 'b')::int from jsonb_array_elements(p_fixtures) f where (f ->> 'round')::int = 1
        ) q where s between 0 and v_n - 1) <> v_n then
      raise exception 'invalid_fixtures';
    end if;
  end if;

  -- Inserciones
  insert into competitions (name, format, modality, max_goals, status, created_by)
  values (v_name, p_format, p_modality, p_max_goals, 'active', v_uid)
  returning id into v_comp_id;

  for r in 0 .. v_n - 1 loop
    v_entry := p_entries -> r;
    select array_agg(x::uuid) into v_players from jsonb_array_elements_text(v_entry -> 'player_ids') as x;
    insert into competition_entries (competition_id, seed, name, player_ids)
    values (v_comp_id, r, nullif(btrim(coalesce(v_entry ->> 'name', '')), ''), v_players)
    returning id into v_new_id;
    v_entry_ids := v_entry_ids || v_new_id;
  end loop;

  for v_fix in select value from jsonb_array_elements(p_fixtures) loop
    v_round := (v_fix ->> 'round')::int;
    v_slot  := (v_fix ->> 'slot')::int;
    v_a     := (v_fix ->> 'a')::int;
    v_b     := (v_fix ->> 'b')::int;
    v_status := case when v_a is not null and v_b is not null then 'scheduled' else 'waiting' end;

    insert into matches (competition_id, modality, status, round, bracket_slot, entry_a, entry_b, created_by)
    values (v_comp_id, p_modality, v_status, v_round, v_slot,
            case when v_a is null then null else v_entry_ids[v_a + 1] end,
            case when v_b is null then null else v_entry_ids[v_b + 1] end,
            v_uid);
  end loop;

  return v_comp_id;
end;
$$;


-- =====================================================================
-- 4) advance_bracket_winner (idempotente)
--    Liga: cierra el torneo y fija campeón cuando no quedan partidos.
--    Eliminación: coloca al ganador en la siguiente llave o lo corona.
-- =====================================================================
create or replace function public.advance_bracket_winner(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m          record;
  v_comp       record;
  v_winner     uuid;
  v_max_round  integer;
  v_next_id    uuid;
  v_champion   uuid;
begin
  select * into v_m from matches where id = p_match_id;
  if not found or v_m.competition_id is null or v_m.status <> 'finished' then
    return jsonb_build_object('advanced', false);
  end if;

  select * into v_comp from competitions where id = v_m.competition_id for update;
  v_winner := case when v_m.winner_team = 'A' then v_m.entry_a else v_m.entry_b end;

  if v_comp.format = 'league' then
    if not exists (select 1 from matches where competition_id = v_comp.id and status <> 'finished') then
      with res as (
        select entry_a as e, score_team_a as gf, score_team_b as gc, (winner_team = 'A')::int as w
          from matches where competition_id = v_comp.id and status = 'finished'
        union all
        select entry_b, score_team_b, score_team_a, (winner_team = 'B')::int
          from matches where competition_id = v_comp.id and status = 'finished'
      ), agg as (
        select e, sum(w) * 3 as pts, sum(gf) - sum(gc) as dg, sum(gf) as gf from res group by e
      )
      select a.e into v_champion
        from agg a join competition_entries ce on ce.id = a.e
       order by a.pts desc, a.dg desc, a.gf desc,
                (select avg(case when v_comp.modality = '1v1' then p.elo_singles else p.elo_doubles end)
                   from profiles p where p.id = any(ce.player_ids)) desc
       limit 1;

      update competitions set status = 'finished', finished_at = now(), champion_entry_id = v_champion
       where id = v_comp.id;
      return jsonb_build_object('advanced', true, 'finished', true, 'champion_entry_id', v_champion);
    end if;
    return jsonb_build_object('advanced', true, 'finished', false);
  end if;

  -- Eliminación directa
  select max(round) into v_max_round from matches where competition_id = v_comp.id;

  if v_m.round >= v_max_round then
    update competitions set status = 'finished', finished_at = now(), champion_entry_id = v_winner
     where id = v_comp.id;
    return jsonb_build_object('advanced', true, 'finished', true, 'champion_entry_id', v_winner);
  end if;

  select id into v_next_id from matches
   where competition_id = v_comp.id and round = v_m.round + 1 and bracket_slot = v_m.bracket_slot / 2
   for update;

  if v_m.bracket_slot % 2 = 0 then
    update matches set entry_a = v_winner where id = v_next_id;
  else
    update matches set entry_b = v_winner where id = v_next_id;
  end if;

  update matches set status = 'scheduled'
   where id = v_next_id and status = 'waiting' and entry_a is not null and entry_b is not null;

  return jsonb_build_object('advanced', true, 'finished', false, 'next_match_id', v_next_id);
end;
$$;


-- =====================================================================
-- 5) save_finished_match (Fase 2 + torneos)
-- =====================================================================
drop function if exists public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz);

create or replace function public.save_finished_match(
  p_modality             text,
  p_max_goals            integer,
  p_team_a               uuid[],
  p_team_b               uuid[],
  p_score_a              integer,
  p_score_b              integer,
  p_goals                jsonb,
  p_started_at           timestamptz default null,
  p_competition_match_id uuid default null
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
  v_cm         record;
  v_comp       record;
  v_players_a  uuid[];
  v_players_b  uuid[];
  v_advance    jsonb := null;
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
  if v_last_team <> v_winner then
    raise exception 'invalid_goal_sequence';
  end if;

  -- ---------- Partido de torneo: debe coincidir con lo programado ----------
  if p_competition_match_id is not null then
    select * into v_cm from matches where id = p_competition_match_id for update;
    if not found or v_cm.competition_id is null then raise exception 'match_not_found'; end if;
    if v_cm.status <> 'scheduled' then raise exception 'match_not_playable'; end if;

    select * into v_comp from competitions where id = v_cm.competition_id;
    if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;
    if v_comp.modality <> p_modality or v_comp.max_goals <> p_max_goals then raise exception 'competition_rules_mismatch'; end if;

    select player_ids into v_players_a from competition_entries where id = v_cm.entry_a;
    select player_ids into v_players_b from competition_entries where id = v_cm.entry_b;
    if (select array_agg(x order by x) from unnest(v_players_a) x) is distinct from (select array_agg(x order by x) from unnest(p_team_a) x)
       or (select array_agg(x order by x) from unnest(v_players_b) x) is distinct from (select array_agg(x order by x) from unnest(p_team_b) x) then
      raise exception 'teams_mismatch';
    end if;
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
  if p_competition_match_id is not null then
    update matches
       set score_team_a = p_score_a,
           score_team_b = p_score_b,
           winner_team  = v_winner,
           status       = 'finished',
           started_at   = coalesce(p_started_at, now()),
           finished_at  = now(),
           created_by   = coalesce(created_by, v_uid)
     where id = p_competition_match_id;
    v_match_id := p_competition_match_id;
  else
    insert into matches (competition_id, modality, score_team_a, score_team_b,
                         winner_team, status, started_at, finished_at, created_by)
    values (null, p_modality, p_score_a, p_score_b,
            v_winner, 'finished', coalesce(p_started_at, now()), now(), v_uid)
    returning id into v_match_id;
  end if;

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

  -- ---------- torneo: avance automático en la misma transacción ----------
  if p_competition_match_id is not null then
    v_advance := advance_bracket_winner(v_match_id);
  end if;

  return jsonb_build_object(
    'match_id', v_match_id,
    'winner_team', v_winner,
    'delta', v_delta,
    'changes', v_changes,
    'competition', v_advance
  );
end;
$$;

-- ---------- Permisos ----------
revoke all on function public.create_tournament(text, text, text, integer, jsonb, jsonb) from public, anon;
grant execute on function public.create_tournament(text, text, text, integer, jsonb, jsonb) to authenticated;

revoke all on function public.advance_bracket_winner(uuid) from public, anon;
grant execute on function public.advance_bracket_winner(uuid) to authenticated;

revoke all on function public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz, uuid) from public, anon;
grant execute on function public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz, uuid) to authenticated;

notify pgrst, 'reload schema';
