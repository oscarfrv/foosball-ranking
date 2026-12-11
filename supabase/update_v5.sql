-- =====================================================================
-- Foosball 24-7 · update_v5.sql
-- Grand Masters Elite Circuit · Cooldown anti-farming de 24 h ·
-- Fichas Moradas y Boosts VIP · Corrección del guardado 5–4
--
-- Requisitos: update_v2.sql y update_v3.sql ya ejecutados (update_v4.sql
-- es opcional: este archivo incluye su versión corregida de save_finished_match).
-- Seguro de re-ejecutar. NO borra ni modifica perfiles, ELO, monedas,
-- partidos ni historial existentes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Reglamento de marcadores (corrección 5–4)
--    Se acepta como victoria REAL cualquier marcador del reglamento:
--      · Estándar (sets regulares): 5–0, 5–1, 5–2, 5–3, 5–4
--      · Win by 2: 6–4, 7–5, 8–6, 9–7, 10–8 y la muerte súbita 10–9
--    El marcador en vivo aplica la regla estricta de cada modo; el servidor
--    nunca obliga a "bajar" un 5–4 real a 5–3 (p. ej. si un teléfono tenía
--    en caché una versión anterior de las reglas).
-- ---------------------------------------------------------------------
create or replace function public._valid_set_score(p_a integer, p_b integer, p_base integer, p_win_by_2 boolean)
returns boolean
language sql
immutable
as $$
  select case
    when p_a is null or p_b is null or least(p_a, p_b) < 0 or p_a = p_b then false
    -- victoria estándar: el primero en llegar a la meta (5–4 incluido)
    when greatest(p_a, p_b) = p_base then true
    -- prórroga Win by 2: diferencia exacta de 2 hasta el tope, o 10–9 por Gol de Oro
    else greatest(p_a, p_b) <= greatest(10, p_base)
         and (least(p_a, p_b) = greatest(p_a, p_b) - 2
              or (greatest(p_a, p_b) = greatest(10, p_base) and least(p_a, p_b) = greatest(p_a, p_b) - 1))
  end
$$;

-- ---------------------------------------------------------------------
-- 2) save_finished_match (misma firma y lógica que v2/v4; validación set a set
--    con _valid_set_score). submit_challenge_result la reutiliza.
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

-- ---------------------------------------------------------------------
-- 3) Columnas y tablas de Grand Masters
-- ---------------------------------------------------------------------
alter table public.matches add column if not exists is_grand_masters boolean not null default false;
alter table public.matches add column if not exists gm_result jsonb;
create index if not exists matches_gm_idx on public.matches (is_grand_masters) where is_grand_masters;

create table if not exists public.grand_masters_members (
  user_id        uuid primary key references public.profiles(id) on delete cascade,
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  gm_elo         integer not null default 0,
  purple_coins   integer not null default 0 check (purple_coins >= 0),
  active_boosts  jsonb not null default '{}'::jsonb,
  gm_wins        integer not null default 0,
  gm_losses      integer not null default 0,
  rank_boost_at  timestamptz,               -- desempate del "Salto de Peldaño"
  requested_at   timestamptz not null default now(),
  decided_at     timestamptz,
  decided_by     uuid references auth.users(id),
  joined_at      timestamptz
);

create table if not exists public.gm_purple_ledger (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  amount     integer not null,
  reason     text not null,
  match_id   uuid,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists gm_purple_ledger_user_idx on public.gm_purple_ledger (user_id, created_at desc);

alter table public.grand_masters_members enable row level security;
alter table public.gm_purple_ledger      enable row level security;

-- ¿El usuario es miembro admitido? (security definer: evita recursión en las políticas)
create or replace function public.is_gm_member(p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from grand_masters_members where user_id = p_uid and status = 'approved');
$$;

-- Privacidad: un no-admitido solo ve SU propia fila (para saber si su solicitud está pendiente).
-- Los miembros ven a los demás miembros aprobados; el admin ve todo.
drop policy if exists "gm_members_select" on public.grand_masters_members;
create policy "gm_members_select" on public.grand_masters_members for select
  using (user_id = auth.uid() or public.is_admin() or (status = 'approved' and public.is_gm_member()));

drop policy if exists "gm_ledger_select" on public.gm_purple_ledger;
create policy "gm_ledger_select" on public.gm_purple_ledger for select
  using (user_id = auth.uid() or public.is_admin());
-- Sin INSERT/UPDATE/DELETE directos: todo pasa por funciones security definer.

-- Los partidos del circuito son invisibles para quien no es miembro (nombres, marcadores, retos).
-- Política RESTRICTIVA: se suma (AND) a la política pública de lectura de matches.
drop policy if exists "matches_gm_privacy" on public.matches;
create policy "matches_gm_privacy" on public.matches as restrictive for select
  using (not is_grand_masters or public.is_admin() or public.is_gm_member());

-- ---------------------------------------------------------------------
-- 4) Cooldown anti-farming de 24 h
--    Dos mismos jugadores (1v1) o dos mismas duplas (2v2) no pueden jugar más
--    de 2 series de Grand Masters dentro de una ventana de 24 horas.
--    Se desbloquea antes si TODOS los involucrados completaron al menos una
--    serie oficial de GM contra otros rivales después del último cruce.
-- ---------------------------------------------------------------------
create or replace function public._same_side(p_a uuid[], p_b uuid[])
returns boolean
language sql
immutable
as $$
  select coalesce((select array_agg(x order by x) from unnest(p_a) x) = (select array_agg(x order by x) from unnest(p_b) x), false);
$$;

create or replace function public._gm_same_pair(p_m matches, p_team_a uuid[], p_team_b uuid[])
returns boolean
language sql
immutable
as $$
  select (_same_side(p_m.team_a_ids, p_team_a) and _same_side(p_m.team_b_ids, p_team_b))
      or (_same_side(p_m.team_a_ids, p_team_b) and _same_side(p_m.team_b_ids, p_team_a));
$$;

create or replace function public._gm_pair_status(p_team_a uuid[], p_team_b uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_times   timestamptz[];
  v_n       integer;
  v_last    timestamptz;
  v_unblock timestamptz;
  v_alt     boolean := true;
  v_p       uuid;
begin
  select array_agg(t order by t desc) into v_times
    from (
      select coalesce(m.finished_at, m.accepted_at, m.started_at, now()) as t
        from matches m
       where m.is_grand_masters
         and m.status in ('in_progress', 'pending', 'finished')
         and coalesce(m.confirmation_status, '') <> 'rejected'
         and _gm_same_pair(m, p_team_a, p_team_b)
    ) s
   where t > now() - interval '24 hours';

  v_n := coalesce(array_length(v_times, 1), 0);
  if v_n < 2 then
    return jsonb_build_object('allowed', true, 'recent', v_n);
  end if;

  -- Rotación: cada jugador jugó al menos una serie contra OTROS rivales tras el último cruce
  v_last := v_times[1];
  foreach v_p in array (p_team_a || p_team_b) loop
    if not exists (
      select 1 from matches m
       where m.is_grand_masters
         and m.status in ('pending', 'finished')
         and coalesce(m.confirmation_status, '') <> 'rejected'
         and v_p = any(m.team_a_ids || m.team_b_ids)
         and not _gm_same_pair(m, p_team_a, p_team_b)
         and coalesce(m.finished_at, m.accepted_at) > v_last
    ) then
      v_alt := false;
      exit;
    end if;
  end loop;
  if v_alt then
    return jsonb_build_object('allowed', true, 'recent', v_n, 'unlocked_by', 'rotation');
  end if;

  -- El bloqueo dura hasta que la penúltima serie salga de la ventana de 24 h
  v_unblock := v_times[2] + interval '24 hours';
  return jsonb_build_object(
    'allowed', false,
    'recent', v_n,
    'unblock_at', v_unblock,
    'remaining_seconds', greatest(0, ceil(extract(epoch from v_unblock - now())))::int
  );
end;
$$;

-- Estado del cruce para la interfaz (solo miembros o admin)
create or replace function public.gm_pair_status(p_team_a uuid[], p_team_b uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not (public.is_admin() or public.is_gm_member()) then raise exception 'gm_not_member'; end if;
  return _gm_pair_status(p_team_a, p_team_b);
end;
$$;

-- Versión 1v1 pedida por el reglamento: TRUE = pueden jugar, FALSE = bloqueado
create or replace function public.check_gm_cooldown(p_player1_id uuid, p_player2_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not (public.is_admin() or public.is_gm_member()) then raise exception 'gm_not_member'; end if;
  return coalesce((_gm_pair_status(array[p_player1_id], array[p_player2_id]) ->> 'allowed')::boolean, true);
end;
$$;

-- ---------------------------------------------------------------------
-- 5) Retos con modo Grand Masters (valida reglamento + cooldown en el servidor)
-- ---------------------------------------------------------------------
drop function if exists public.create_match_challenge(text, uuid[], uuid[], text, integer, boolean, integer);

create or replace function public.create_match_challenge(
  p_modality         text,
  p_team_a           uuid[],
  p_team_b           uuid[],
  p_series_format    text default 'single',
  p_max_goals        integer default 5,
  p_is_dyp           boolean default false,
  p_wager            integer default 0,
  p_is_grand_masters boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_size   integer;
  v_all    uuid[];
  v_id     uuid;
  v_status jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_modality not in ('1v1', '2v2') then raise exception 'invalid_modality'; end if;
  if p_is_dyp and p_modality <> '2v2' then raise exception 'dyp_requires_doubles'; end if;
  if p_series_format not in ('single', 'bo3', 'bo5') then raise exception 'invalid_series_format'; end if;
  if p_series_format = 'single' and p_max_goals not in (5, 7, 10) then raise exception 'invalid_goal_target'; end if;
  if p_series_format <> 'single' and p_max_goals <> 5 then raise exception 'invalid_goal_target'; end if;
  if coalesce(p_wager, 0) not in (0, 10, 25, 50, 100) then raise exception 'invalid_wager'; end if;

  v_size := case when p_modality = '1v1' then 1 else 2 end;
  if coalesce(array_length(p_team_a, 1), 0) <> v_size or coalesce(array_length(p_team_b, 1), 0) <> v_size then
    raise exception 'invalid_team_size';
  end if;
  v_all := p_team_a || p_team_b;
  if (select count(distinct x) from unnest(v_all) x) <> v_size * 2 then raise exception 'duplicate_player'; end if;
  if (select count(*) from profiles where id = any(v_all)) <> v_size * 2 then raise exception 'unknown_player'; end if;
  if not v_uid = any(p_team_a) then raise exception 'challenger_must_play'; end if;

  -- ---------- Reglamento Grand Masters ----------
  if p_is_grand_masters then
    if p_series_format not in ('bo3', 'bo5') then raise exception 'gm_series_only'; end if;
    if p_is_dyp then raise exception 'gm_no_dyp'; end if;
    if coalesce(p_wager, 0) <> 0 then raise exception 'gm_no_wager'; end if;
    if (select count(*) from grand_masters_members where user_id = any(v_all) and status = 'approved') <> v_size * 2 then
      raise exception 'gm_not_member';
    end if;
    -- Candado anti-farming: imposible de saltar desde el cliente
    perform pg_advisory_xact_lock(hashtext('gm_pair:' || array_to_string((select array_agg(x order by x) from unnest(v_all) x), ',')));
    v_status := _gm_pair_status(p_team_a, p_team_b);
    if not (v_status ->> 'allowed')::boolean then
      raise exception 'gm_cooldown:%', (v_status ->> 'remaining_seconds');
    end if;
  end if;

  -- Saldo del equipo retador (el rival se valida al aceptar)
  if p_wager > 0 and exists (select 1 from profiles where id = any(p_team_a) and coins < p_wager) then
    raise exception 'insufficient_coins';
  end if;

  -- Un retador solo tiene un reto abierto a la vez
  update matches set status = 'cancelled'
   where challenger_id = v_uid and status = 'challenge_pending';

  insert into matches (competition_id, modality, status, confirmation_status, series_format, goals_per_set,
                       is_dyp, team_a_ids, team_b_ids, wager_amount, challenger_id, created_by, is_grand_masters)
  values (null, p_modality, 'challenge_pending', null, p_series_format, p_max_goals,
          p_is_dyp, p_team_a, p_team_b, coalesce(p_wager, 0), v_uid, v_uid, coalesce(p_is_grand_masters, false))
  returning id into v_id;

  insert into match_audit_log (match_id, action, actor_id, payload)
  values (v_id, 'challenge_created', v_uid,
          jsonb_build_object('wager', p_wager, 'series', p_series_format, 'grand_masters', coalesce(p_is_grand_masters, false)));
  return v_id;
end;
$$;

-- El resultado del reto hereda también la marca de Grand Masters
create or replace function public.submit_challenge_result(
  p_match_id   uuid,
  p_score_a    integer,
  p_score_b    integer,
  p_goals      jsonb,
  p_set_scores jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c   matches;
  v_res jsonb;
  v_new uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_c from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_c.status <> 'in_progress' then raise exception 'challenge_not_in_progress'; end if;
  if not (v_uid = any(v_c.team_a_ids || v_c.team_b_ids) or is_admin()) then raise exception 'not_a_participant'; end if;

  v_res := save_finished_match(
    v_c.modality, v_c.goals_per_set, v_c.team_a_ids, v_c.team_b_ids,
    p_score_a, p_score_b, p_goals, v_c.started_at, null,
    v_c.series_format, p_set_scores, v_c.is_dyp
  );
  v_new := (v_res ->> 'match_id')::uuid;

  update matches set wager_amount = v_c.wager_amount, challenger_id = v_c.challenger_id,
         accepted_by = v_c.accepted_by, accepted_at = v_c.accepted_at,
         is_grand_masters = v_c.is_grand_masters
   where id = v_new;
  update spectator_bets set match_id = v_new where match_id = p_match_id;
  update coin_ledger    set match_id = v_new where match_id = p_match_id;
  update match_audit_log set match_id = v_new where match_id = p_match_id;
  delete from matches where id = p_match_id;

  return v_res || jsonb_build_object('challenge_id', p_match_id, 'grand_masters', v_c.is_grand_masters);
end;
$$;

-- ---------------------------------------------------------------------
-- 6) process_gm_match: ELO GM (K = 32 sobre gm_elo), Fichas Moradas y Boosts
--    · Victoria de serie: +ΔELO GM y +1 Ficha Morada (sin monedas amarillas)
--    · Win Surge: duplica el ELO ganado en la siguiente victoria
--    · Clean Sweep: en la siguiente serie, si gana sin ceder sets: +20 ELO y +10 fichas
--    · ELO Shield: la siguiente derrota (no forfeit) cuesta 0 ELO
--    · Forfeit: el desertor pierde 1.5× (el escudo no cubre abandonos)
--    El ELO normal (Singles/Doubles), las monedas, el Rey de la Mesa y los
--    récords públicos NO se tocan: el circuito es independiente y privado.
-- ---------------------------------------------------------------------
create or replace function public.process_gm_match(p_match_id uuid, p_forfeit_team text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k_factor    constant integer := 32;
  v_m         matches;
  v_win_ids   uuid[];
  v_lose_ids  uuid[];
  v_avg_w     numeric;
  v_avg_l     numeric;
  v_delta     integer;
  v_loss      integer;
  v_loser_sets integer;
  v_sweep     boolean;
  v_pid       uuid;
  v_row       grand_masters_members;
  v_boosts    jsonb;
  v_used      text[];
  v_change    integer;
  v_purple    integer;
  v_after     integer;
  v_won       boolean;
  v_changes   jsonb := '[]'::jsonb;
begin
  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if not v_m.is_grand_masters then raise exception 'not_gm_match'; end if;

  v_win_ids  := case when v_m.winner_team = 'A' then v_m.team_a_ids else v_m.team_b_ids end;
  v_lose_ids := case when v_m.winner_team = 'A' then v_m.team_b_ids else v_m.team_a_ids end;

  perform 1 from grand_masters_members where user_id = any(v_win_ids || v_lose_ids) order by user_id for update;
  select coalesce(avg(gm_elo), 0) into v_avg_w from grand_masters_members where user_id = any(v_win_ids);
  select coalesce(avg(gm_elo), 0) into v_avg_l from grand_masters_members where user_id = any(v_lose_ids);
  v_delta := greatest(1, round(k_factor * (1 - 1 / (1 + power(10::numeric, (v_avg_l - v_avg_w) / 400))))::integer);
  v_loss  := case when p_forfeit_team is not null then greatest(1, ceil(v_delta * 1.5)::integer) else v_delta end;

  -- Barrida: el perdedor no ganó ningún set (2–0 en Bo3, 3–0 en Bo5)
  v_loser_sets := case when v_m.winner_team = 'A' then v_m.score_team_b else v_m.score_team_a end;
  v_sweep := p_forfeit_team is null and coalesce(v_loser_sets, 0) = 0;

  foreach v_pid in array (v_win_ids || v_lose_ids) loop
    select * into v_row from grand_masters_members where user_id = v_pid;
    if not found then continue; end if; -- removido del circuito durante la serie

    v_won    := v_pid = any(v_win_ids);
    v_boosts := coalesce(v_row.active_boosts, '{}'::jsonb);
    v_used   := '{}';
    v_purple := 0;

    if v_won then
      v_change := v_delta;
      v_purple := 1;
      if v_boosts ? 'win_surge' then
        v_change := v_change * 2;
        v_boosts := v_boosts - 'win_surge';
        v_used := v_used || 'win_surge'::text;
      end if;
      if v_boosts ? 'clean_sweep' then
        v_boosts := v_boosts - 'clean_sweep';
        v_used := v_used || 'clean_sweep'::text;
        if v_sweep then
          v_change := v_change + 20;
          v_purple := v_purple + 10;
        end if;
      end if;
    else
      v_change := -v_loss;
      if p_forfeit_team is null and v_boosts ? 'elo_shield' then
        v_change := 0;
        v_boosts := v_boosts - 'elo_shield';
        v_used := v_used || 'elo_shield'::text;
      end if;
      if v_boosts ? 'clean_sweep' then
        v_boosts := v_boosts - 'clean_sweep'; -- el boost vale solo para la siguiente serie
        v_used := v_used || 'clean_sweep'::text;
      end if;
    end if;

    v_after := greatest(0, v_row.gm_elo + v_change);
    update grand_masters_members
       set gm_elo = v_after,
           purple_coins = purple_coins + v_purple,
           active_boosts = v_boosts,
           gm_wins = gm_wins + case when v_won then 1 else 0 end,
           gm_losses = gm_losses + case when v_won then 0 else 1 end
     where user_id = v_pid;

    if v_purple > 0 then
      insert into gm_purple_ledger (user_id, amount, reason, match_id, details)
      values (v_pid, v_purple, 'gm_series_win', p_match_id,
              jsonb_build_object('sweep_bonus', v_purple > 1));
    end if;

    v_changes := v_changes || jsonb_build_object(
      'player_id', v_pid,
      'team', case when v_pid = any(v_m.team_a_ids) then 'A' else 'B' end,
      'elo_before', v_row.gm_elo, 'elo_after', v_after, 'delta', v_after - v_row.gm_elo,
      'purple', v_purple, 'boosts_used', to_jsonb(v_used));
  end loop;

  update matches
     set status = 'finished', confirmation_status = 'completed',
         gm_result = jsonb_build_object('delta', v_delta, 'changes', v_changes, 'forfeit_team', p_forfeit_team)
   where id = p_match_id;

  perform settle_spectator_bets(p_match_id);

  return jsonb_build_object('match_id', p_match_id, 'winner_team', v_m.winner_team, 'delta', v_delta,
                            'changes', v_changes, 'grand_masters', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 7) confirm_match / forfeit_match V5 (rama Grand Masters)
-- ---------------------------------------------------------------------
create or replace function public.confirm_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_m        matches;
  v_admin    boolean := is_admin();
  v_sub_team text;
  v_my_team  text;
  v_res      jsonb;
  v_post     jsonb := '{}'::jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.confirmation_status is distinct from 'pending_confirmation' then raise exception 'not_pending'; end if;

  v_sub_team := _match_role(v_m, v_m.submitted_by);
  v_my_team  := _match_role(v_m, v_uid);
  if not v_admin then
    if v_uid = v_m.submitted_by then raise exception 'cannot_confirm_own'; end if;
    if v_my_team is null then raise exception 'not_a_participant'; end if;
    if v_sub_team is not null and v_my_team = v_sub_team then raise exception 'same_team'; end if;
  end if;

  update matches set confirmed_by = v_uid, confirmed_at = now() where id = p_match_id;
  if v_m.is_grand_masters then
    v_res := process_gm_match(p_match_id);
  else
    v_res  := _apply_match(p_match_id);
    v_post := _post_match_v3(p_match_id);
  end if;

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (p_match_id, v_m.competition_id, 'confirmed', v_uid,
          jsonb_build_object('by_admin', v_admin and v_my_team is null, 'grand_masters', v_m.is_grand_masters));

  return v_res || jsonb_build_object('post', v_post);
end;
$$;

create or replace function public.forfeit_match(p_match_id uuid, p_forfeiting_team text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k_factor   constant integer := 32;
  v_uid      uuid := auth.uid();
  v_m        matches;
  v_winner   text;
  v_win_ids  uuid[];
  v_lose_ids uuid[];
  v_avg_w    numeric;
  v_avg_l    numeric;
  v_delta    integer;
  v_penalty  integer;
  v_pid      uuid;
  v_team     text;
  v_before   integer;
  v_change   integer;
  v_to_win   integer;
  v_changes  jsonb := '[]'::jsonb;
  v_post     jsonb;
  v_res      jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_forfeiting_team not in ('A', 'B') then raise exception 'invalid_team'; end if;

  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.status <> 'in_progress' then raise exception 'match_not_in_progress'; end if;
  if not is_admin() and _match_role(v_m, v_uid) is distinct from p_forfeiting_team then
    raise exception 'not_your_team';
  end if;

  v_winner   := case when p_forfeiting_team = 'A' then 'B' else 'A' end;
  v_to_win   := case v_m.series_format when 'bo3' then 2 when 'bo5' then 3 else 1 end;

  -- ---------- Grand Masters: penalización sobre el ELO GM, sin monedas ----------
  if v_m.is_grand_masters then
    update matches
       set is_forfeit = true, forfeited_by = v_uid, winner_team = v_winner, submitted_by = v_uid, finished_at = now(),
           score_team_a = case when v_winner = 'A' then v_to_win else 0 end,
           score_team_b = case when v_winner = 'B' then v_to_win else 0 end
     where id = p_match_id;
    v_res := process_gm_match(p_match_id, p_forfeiting_team);
    insert into match_audit_log (match_id, action, actor_id, payload)
    values (p_match_id, 'forfeit', v_uid, jsonb_build_object('team', p_forfeiting_team, 'grand_masters', true));
    return v_res || jsonb_build_object('penalty', ceil((v_res ->> 'delta')::numeric * 1.5));
  end if;

  -- ---------- Partido normal (idéntico a V3) ----------
  v_win_ids  := case when v_winner = 'A' then v_m.team_a_ids else v_m.team_b_ids end;
  v_lose_ids := case when v_winner = 'A' then v_m.team_b_ids else v_m.team_a_ids end;

  perform 1 from profiles where id = any(v_win_ids || v_lose_ids) order by id for update;
  select avg(case when v_m.modality = '1v1' then elo_singles else elo_doubles end) into v_avg_w from profiles where id = any(v_win_ids);
  select avg(case when v_m.modality = '1v1' then elo_singles else elo_doubles end) into v_avg_l from profiles where id = any(v_lose_ids);
  v_delta   := round(k_factor * (1 - 1 / (1 + power(10::numeric, (v_avg_l - v_avg_w) / 400))))::integer;
  v_penalty := greatest(1, ceil(v_delta * 1.5)::integer);

  foreach v_pid in array (v_win_ids || v_lose_ids) loop
    v_team := case when v_pid = any(v_m.team_a_ids) then 'A' else 'B' end;
    select case when v_m.modality = '1v1' then elo_singles else elo_doubles end into v_before from profiles where id = v_pid;
    v_change := case when v_team = v_winner then v_delta else -v_penalty end;

    insert into match_participants (match_id, player_id, team, elo_before, elo_after)
    values (p_match_id, v_pid, v_team, v_before, v_before + v_change);
    insert into elo_history (player_id, match_id, modality, elo_before, elo_after, change_amount)
    values (v_pid, p_match_id, v_m.modality, v_before, v_before + v_change, v_change);

    if v_m.modality = '1v1' then
      update profiles set elo_singles = v_before + v_change where id = v_pid;
    else
      update profiles set elo_doubles = v_before + v_change where id = v_pid;
    end if;

    if v_team = v_winner then
      update profiles set coins = coins + 25 where id = v_pid;
      insert into coin_ledger (profile_id, amount, reason, match_id, details)
      values (v_pid, 25, 'match_reward', p_match_id, jsonb_build_object('participation', 15, 'win', 10, 'forfeit_win', true));
    end if;

    v_changes := v_changes || jsonb_build_object('player_id', v_pid, 'team', v_team,
                                                 'elo_before', v_before, 'elo_after', v_before + v_change, 'delta', v_change);
  end loop;

  update matches
     set status = 'finished', confirmation_status = 'completed', is_forfeit = true, forfeited_by = v_uid,
         winner_team = v_winner,
         score_team_a = case when v_winner = 'A' then case when v_to_win > 1 then v_to_win else goals_per_set end else 0 end,
         score_team_b = case when v_winner = 'B' then case when v_to_win > 1 then v_to_win else goals_per_set end else 0 end,
         submitted_by = v_uid, finished_at = now()
   where id = p_match_id;

  v_post := _post_match_v3(p_match_id);

  insert into match_audit_log (match_id, action, actor_id, payload)
  values (p_match_id, 'forfeit', v_uid, jsonb_build_object('team', p_forfeiting_team, 'penalty', v_penalty, 'delta', v_delta));

  return jsonb_build_object('match_id', p_match_id, 'winner_team', v_winner, 'delta', v_delta,
                            'penalty', v_penalty, 'changes', v_changes, 'post', v_post);
end;
$$;

-- ---------------------------------------------------------------------
-- 8) Admisión: solicitud del jugador y gestión del admin
-- ---------------------------------------------------------------------
create or replace function public.request_gm_entry()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row grand_masters_members;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_row from grand_masters_members where user_id = v_uid for update;
  if found then
    if v_row.status in ('approved', 'pending') then
      return jsonb_build_object('status', v_row.status);
    end if;
    -- Rechazado: puede volver a pedirlo pasados 7 días de la decisión
    if v_row.decided_at > now() - interval '7 days' then
      raise exception 'gm_retry_later:%', extract(epoch from (v_row.decided_at + interval '7 days'))::bigint;
    end if;
    update grand_masters_members set status = 'pending', requested_at = now(), decided_at = null, decided_by = null
     where user_id = v_uid;
  else
    insert into grand_masters_members (user_id, status) values (v_uid, 'pending');
  end if;
  return jsonb_build_object('status', 'pending');
end;
$$;

create or replace function public.admin_manage_gm(p_user_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row grand_masters_members;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_action not in ('approve', 'add', 'reject', 'remove') then raise exception 'invalid_action'; end if;
  if not exists (select 1 from profiles where id = p_user_id) then raise exception 'unknown_player'; end if;

  select * into v_row from grand_masters_members where user_id = p_user_id for update;

  if p_action in ('approve', 'add') then
    if found and v_row.status = 'approved' then
      return jsonb_build_object('user_id', p_user_id, 'status', 'approved', 'unchanged', true);
    end if;
    -- Todo miembro nuevo arranca en 0 ELO GM y 0 Fichas Moradas
    insert into grand_masters_members (user_id, status, gm_elo, purple_coins, active_boosts, gm_wins, gm_losses,
                                       rank_boost_at, decided_at, decided_by, joined_at)
    values (p_user_id, 'approved', 0, 0, '{}'::jsonb, 0, 0, null, now(), v_uid, now())
    on conflict (user_id) do update
       set status = 'approved', gm_elo = 0, purple_coins = 0, active_boosts = '{}'::jsonb,
           gm_wins = 0, gm_losses = 0, rank_boost_at = null,
           decided_at = now(), decided_by = v_uid, joined_at = now();
  elsif p_action = 'reject' then
    insert into grand_masters_members (user_id, status, decided_at, decided_by)
    values (p_user_id, 'rejected', now(), v_uid)
    on conflict (user_id) do update set status = 'rejected', decided_at = now(), decided_by = v_uid;
  else
    delete from grand_masters_members where user_id = p_user_id;
  end if;

  insert into match_audit_log (match_id, action, actor_id, payload)
  values (null, 'gm_' || p_action, v_uid, jsonb_build_object('user_id', p_user_id));
  return jsonb_build_object('user_id', p_user_id, 'action', p_action);
end;
$$;

-- ---------------------------------------------------------------------
-- 9) Tienda VIP: Boosts con Fichas Moradas (solo miembros admitidos)
-- ---------------------------------------------------------------------
create or replace function public.buy_gm_boost(p_boost_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_me    grand_masters_members;
  v_cost  integer;
  v_rank  integer;
  v_above integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  v_cost := case p_boost_id
              when 'tier_leap'   then 50
              when 'elo_shield'  then 30
              when 'win_surge'   then 40
              when 'clean_sweep' then 35
            end;
  if v_cost is null then raise exception 'unknown_boost'; end if;

  select * into v_me from grand_masters_members where user_id = v_uid for update;
  if not found or v_me.status <> 'approved' then raise exception 'gm_not_member'; end if;
  if v_me.purple_coins < v_cost then raise exception 'insufficient_purple'; end if;

  if p_boost_id = 'tier_leap' then
    -- Ranking oficial: ELO GM, luego el salto más reciente, luego antigüedad
    perform 1 from grand_masters_members where status = 'approved' for update;
    select rn into v_rank from (
      select user_id, row_number() over (order by gm_elo desc, rank_boost_at desc nulls last, joined_at asc, user_id) rn
        from grand_masters_members where status = 'approved'
    ) r where user_id = v_uid;
    if v_rank = 1 then raise exception 'already_first'; end if;
    if v_rank > 10 then raise exception 'leap_top10_only'; end if;
    select gm_elo into v_above from (
      select gm_elo, row_number() over (order by gm_elo desc, rank_boost_at desc nulls last, joined_at asc, user_id) rn
        from grand_masters_members where status = 'approved'
    ) r where rn = v_rank - 1;
    update grand_masters_members
       set gm_elo = v_above, rank_boost_at = now(), purple_coins = purple_coins - v_cost
     where user_id = v_uid;
  else
    if v_me.active_boosts ? p_boost_id then raise exception 'boost_already_active'; end if;
    update grand_masters_members
       set active_boosts = active_boosts || jsonb_build_object(p_boost_id, true),
           purple_coins = purple_coins - v_cost
     where user_id = v_uid;
  end if;

  insert into gm_purple_ledger (user_id, amount, reason, details)
  values (v_uid, -v_cost, 'boost_purchase', jsonb_build_object('boost', p_boost_id, 'rank_before', v_rank));

  select * into v_me from grand_masters_members where user_id = v_uid;
  return jsonb_build_object('boost', p_boost_id, 'purple_coins', v_me.purple_coins,
                            'gm_elo', v_me.gm_elo, 'active_boosts', v_me.active_boosts);
end;
$$;

-- ---------------------------------------------------------------------
-- 10) clean_test_data V5 (también reinicia el circuito, sin borrar miembros)
-- ---------------------------------------------------------------------
create or replace function public.clean_test_data(p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_matches integer;
  v_comps   integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_confirm is distinct from 'BORRAR TODO' then raise exception 'confirmation_required'; end if;

  select count(*) into v_matches from matches;
  select count(*) into v_comps from competitions;

  if to_regclass('public.award_seasons') is not null then
    execute 'delete from public.award_seasons where true';
  end if;
  delete from gm_purple_ledger    where true;
  update grand_masters_members set gm_elo = 0, purple_coins = 0, active_boosts = '{}'::jsonb,
         gm_wins = 0, gm_losses = 0, rank_boost_at = null where true;
  delete from spectator_bets      where true;
  delete from koth_queue          where true;
  update king_of_the_hill set king_id = null, streak = 0, best_streak = 0, crowned_at = null where true;
  delete from club_records        where true;
  delete from match_audit_log     where true;
  delete from coin_ledger         where true;
  delete from user_inventory      where true;
  delete from match_goals         where true;
  delete from match_participants  where true;
  delete from elo_history         where true;
  delete from matches             where true;
  delete from competition_entries where true;
  delete from competitions        where true;
  update profiles
     set elo_singles = 1200, elo_doubles = 1200, coins = 100,
         equipped_title = null, equipped_frame = null, equipped_emote = null
   where true;

  return jsonb_build_object('matches_deleted', v_matches, 'competitions_deleted', v_comps);
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on function public.process_gm_match(uuid, text) from public, anon, authenticated;
revoke all on function public._gm_pair_status(uuid[], uuid[]) from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'create_match_challenge(text, uuid[], uuid[], text, integer, boolean, integer, boolean)',
    'submit_challenge_result(uuid, integer, integer, jsonb, jsonb)',
    'confirm_match(uuid)', 'forfeit_match(uuid, text)', 'clean_test_data(text)',
    'is_gm_member(uuid)', 'gm_pair_status(uuid[], uuid[])', 'check_gm_cooldown(uuid, uuid)',
    'request_gm_entry()', 'admin_manage_gm(uuid, text)', 'buy_gm_boost(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
