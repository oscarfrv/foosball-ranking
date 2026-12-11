-- =====================================================================
-- Foosball 24-7 · Actualización v2 (migración NO destructiva)
--   · Anti-fraude: los partidos quedan "pending_confirmation" hasta que el rival confirma.
--   · Series por sets: Single Game, Best of 3, Best of 5.
--   · DYP (Draw Your Partner): partidos casuales y torneos Monster DYP.
--   · Economía: Foosball Coins, Locker Room (títulos, emotes, marcos).
--
-- Ejecutar COMPLETO en Supabase > SQL Editor.
-- Requiere: schema, match_engine, avatars, tournaments, sprint5 y golden_ball.
-- Los partidos ya jugados quedan como 'completed' y conservan todo su historial.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Columnas nuevas
-- ---------------------------------------------------------------------
alter table public.matches add column if not exists confirmation_status text default 'completed';
alter table public.matches add column if not exists submitted_by  uuid references auth.users(id);
alter table public.matches add column if not exists series_format text not null default 'single';
alter table public.matches add column if not exists set_scores    jsonb;
alter table public.matches add column if not exists is_dyp        boolean not null default false;
alter table public.matches add column if not exists team_a_ids    uuid[];
alter table public.matches add column if not exists team_b_ids    uuid[];
alter table public.matches add column if not exists pending_goals jsonb;
alter table public.matches add column if not exists goals_per_set integer;
alter table public.matches add column if not exists confirmed_by  uuid references auth.users(id);
alter table public.matches add column if not exists confirmed_at  timestamptz;

alter table public.matches drop constraint if exists matches_confirmation_status_check;
alter table public.matches add constraint matches_confirmation_status_check
  check (confirmation_status is null or confirmation_status in ('pending_confirmation', 'completed', 'rejected'));
alter table public.matches drop constraint if exists matches_series_format_check;
alter table public.matches add constraint matches_series_format_check
  check (series_format in ('single', 'bo3', 'bo5'));

-- 'pending' = jugado y registrado, esperando confirmación (no cuenta en rankings)
alter table public.matches drop constraint if exists matches_status_check;
alter table public.matches add constraint matches_status_check
  check (status in ('waiting', 'scheduled', 'in_progress', 'pending', 'finished', 'cancelled'));

alter table public.match_goals add column if not exists set_number integer not null default 1;

alter table public.competitions drop constraint if exists competitions_format_check;
alter table public.competitions add constraint competitions_format_check
  check (format in ('league', 'knockout', 'dyp'));

alter table public.profiles add column if not exists coins integer not null default 100;
alter table public.profiles add column if not exists equipped_title text;
alter table public.profiles add column if not exists equipped_frame text;
alter table public.profiles add column if not exists equipped_emote text;

create index if not exists matches_confirmation_idx on public.matches (confirmation_status) where confirmation_status = 'pending_confirmation';

-- ---------------------------------------------------------------------
-- 2) Economía: catálogo, inventario y libro de monedas
-- ---------------------------------------------------------------------
create table if not exists public.shop_items (
  id          text primary key,
  item_type   text not null check (item_type in ('title', 'emote', 'frame')),
  name        text not null,
  description text not null default '',
  price       integer not null check (price >= 0),
  sort_order  integer not null default 0,
  meta        jsonb not null default '{}'::jsonb,
  active      boolean not null default true
);

insert into public.shop_items (id, item_type, name, description, price, sort_order, meta) values
  ('title-snake-master',   'title', 'Snake Master',    'Para quien vive del Snake Shot.',            250, 10, '{}'),
  ('title-wall-goalie',    'title', 'Wall Goalie',     'La portería es tu territorio.',              250, 11, '{}'),
  ('title-pin-specialist', 'title', 'Pin Specialist',  'Pinza, giro y gol.',                         200, 12, '{}'),
  ('title-bank-sniper',    'title', 'Bank Sniper',     'Las bandas no tienen secretos para ti.',     200, 13, '{}'),
  ('title-pull-machine',   'title', 'Pull Machine',    'Arrastre letal desde la delantera.',         200, 14, '{}'),
  ('title-clutch-player',  'title', 'Clutch Player',   'Imparable en Match Point.',                  350, 15, '{}'),
  ('title-table-legend',   'title', 'Table Legend',    'Leyenda viva de la mesa.',                   600, 16, '{}'),
  ('emote-fire',     'emote', 'On Fire',      'Llamas de victoria.',            150, 20, '{"glyph":"🔥","label":"ON FIRE"}'),
  ('emote-crown',    'emote', 'Crowned',      'La corona es tuya.',             250, 21, '{"glyph":"👑","label":"KING OF THE TABLE"}'),
  ('emote-ice',      'emote', 'Ice Cold',     'Sangre fría hasta el final.',    200, 22, '{"glyph":"🧊","label":"ICE COLD"}'),
  ('emote-snake',    'emote', 'Snake Bite',   'Mordida de serpiente.',          200, 23, '{"glyph":"🐍","label":"SNAKE BITE"}'),
  ('emote-boom',     'emote', 'Boom',         'Explosión en la portería.',      300, 24, '{"glyph":"💥","label":"BOOM!"}'),
  ('emote-goat',     'emote', 'G.O.A.T.',     'El mejor de todos los tiempos.', 500, 25, '{"glyph":"🐐","label":"G.O.A.T."}'),
  ('frame-neon',     'frame', 'Neón',              'Borde de neón eléctrico.',       400, 30, '{"css":"frame-neon"}'),
  ('frame-gold',     'frame', 'Oro Pulido',        'Marco de oro pulido.',           700, 31, '{"css":"frame-gold"}'),
  ('frame-carbon',   'frame', 'Fibra de Carbono',  'Trama técnica de carbono.',      500, 32, '{"css":"frame-carbon"}')
on conflict (id) do update
  set item_type = excluded.item_type, name = excluded.name, description = excluded.description,
      price = excluded.price, sort_order = excluded.sort_order, meta = excluded.meta;

create table if not exists public.user_inventory (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  item_type   text not null,
  item_id     text not null references public.shop_items(id) on delete cascade,
  equipped    boolean not null default false,
  unlocked_at timestamptz not null default now(),
  unique (profile_id, item_id)
);

create table if not exists public.coin_ledger (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  amount     integer not null,
  reason     text not null,
  match_id   uuid,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists coin_ledger_profile_idx on public.coin_ledger (profile_id, created_at desc);
create index if not exists coin_ledger_match_idx on public.coin_ledger (match_id);

create table if not exists public.match_audit_log (
  id             uuid primary key default gen_random_uuid(),
  match_id       uuid,
  competition_id uuid,
  action         text not null,
  actor_id       uuid,
  payload        jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);

alter table public.shop_items      enable row level security;
alter table public.user_inventory  enable row level security;
alter table public.coin_ledger     enable row level security;
alter table public.match_audit_log enable row level security;

drop policy if exists "shop_items_select" on public.shop_items;
create policy "shop_items_select" on public.shop_items for select using (true);
drop policy if exists "user_inventory_select_own" on public.user_inventory;
create policy "user_inventory_select_own" on public.user_inventory for select using (profile_id = auth.uid() or public.is_admin());
drop policy if exists "coin_ledger_select_own" on public.coin_ledger;
create policy "coin_ledger_select_own" on public.coin_ledger for select using (profile_id = auth.uid() or public.is_admin());
drop policy if exists "match_audit_select_admin" on public.match_audit_log;
create policy "match_audit_select_admin" on public.match_audit_log for select using (public.is_admin());
-- Sin INSERT/UPDATE directos: todo pasa por funciones security definer.

-- ---------------------------------------------------------------------
-- 3) save_finished_match v2: valida y deja el partido PENDIENTE (no toca ELO)
-- ---------------------------------------------------------------------
drop function if exists public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz);
drop function if exists public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz, uuid);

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
    if v_sa is null or v_sb is null or greatest(v_sa, v_sb) <> p_max_goals or least(v_sa, v_sb) < 0 or least(v_sa, v_sb) >= p_max_goals then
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
-- 4) _apply_match (interna): ELO, participantes, goles, historial, monedas y avance
-- ---------------------------------------------------------------------
create or replace function public._apply_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k_factor     constant integer := 32;
  v_m          record;
  v_comp       record;
  v_all        uuid[];
  v_avg_a      numeric;
  v_avg_b      numeric;
  v_delta      integer;
  v_pid        uuid;
  v_team       text;
  v_before     integer;
  v_after      integer;
  v_change     integer;
  v_changes    jsonb := '[]'::jsonb;
  v_coins      jsonb := '[]'::jsonb;
  v_goal       jsonb;
  v_idx        integer := 0;
  v_loser_goals integer;
  v_won        boolean;
  v_tech       integer;
  v_reward     integer;
  v_advance    jsonb := null;
begin
  select * into v_m from matches where id = p_match_id for update;
  v_all := v_m.team_a_ids || v_m.team_b_ids;

  perform 1 from profiles where id = any(v_all) order by id for update;
  select avg(case when v_m.modality = '1v1' then elo_singles else elo_doubles end) into v_avg_a from profiles where id = any(v_m.team_a_ids);
  select avg(case when v_m.modality = '1v1' then elo_singles else elo_doubles end) into v_avg_b from profiles where id = any(v_m.team_b_ids);
  v_delta := round(k_factor * (1 - 1 / (1 + power(10::numeric,
              (case when v_m.winner_team = 'A' then v_avg_b - v_avg_a else v_avg_a - v_avg_b end) / 400))))::integer;

  select count(*) into v_loser_goals
    from jsonb_array_elements(v_m.pending_goals) g
   where g.value ->> 'team' <> v_m.winner_team;

  foreach v_pid in array v_all loop
    v_team := case when v_pid = any(v_m.team_a_ids) then 'A' else 'B' end;
    v_won  := v_team = v_m.winner_team;

    select case when v_m.modality = '1v1' then elo_singles else elo_doubles end into v_before from profiles where id = v_pid;
    v_change := case when v_won then v_delta else -v_delta end;
    v_after  := v_before + v_change;

    insert into match_participants (match_id, player_id, team, elo_before, elo_after)
    values (p_match_id, v_pid, v_team, v_before, v_after);
    insert into elo_history (player_id, match_id, modality, elo_before, elo_after, change_amount)
    values (v_pid, p_match_id, v_m.modality, v_before, v_after, v_change);

    -- Recompensas: +15 participar, +10 victoria, +20 shutout, +5 por gol técnico (Snake / Bank)
    select count(*) into v_tech
      from jsonb_array_elements(v_m.pending_goals) g
     where (g.value ->> 'scored_by')::uuid = v_pid and g.value ->> 'shot_type' in ('snake', 'bank');
    v_reward := 15 + case when v_won then 10 else 0 end
                   + case when v_won and v_loser_goals = 0 then 20 else 0 end
                   + 5 * v_tech;

    if v_m.modality = '1v1' then
      update profiles set elo_singles = v_after, coins = coins + v_reward where id = v_pid;
    else
      update profiles set elo_doubles = v_after, coins = coins + v_reward where id = v_pid;
    end if;

    insert into coin_ledger (profile_id, amount, reason, match_id, details)
    values (v_pid, v_reward, 'match_reward', p_match_id,
            jsonb_build_object('participation', 15, 'win', case when v_won then 10 else 0 end,
                               'shutout', case when v_won and v_loser_goals = 0 then 20 else 0 end,
                               'technical_goals', v_tech));

    v_changes := v_changes || jsonb_build_object('player_id', v_pid, 'team', v_team,
                                                 'elo_before', v_before, 'elo_after', v_after, 'delta', v_change);
    v_coins := v_coins || jsonb_build_object('player_id', v_pid, 'coins', v_reward);
  end loop;

  for v_goal in select value from jsonb_array_elements(v_m.pending_goals) loop
    v_idx := v_idx + 1;
    insert into match_goals (match_id, scored_by, team, shot_type, goal_order, set_number)
    values (p_match_id, (v_goal ->> 'scored_by')::uuid, v_goal ->> 'team', v_goal ->> 'shot_type', v_idx,
            coalesce((v_goal ->> 'set')::int, 1));
  end loop;

  update matches
     set status = 'finished', confirmation_status = 'completed', pending_goals = null
   where id = p_match_id;

  if v_m.competition_id is not null then
    select * into v_comp from competitions where id = v_m.competition_id;
    if v_comp.format in ('league', 'knockout') then
      v_advance := advance_bracket_winner(p_match_id);
    end if;
  end if;

  return jsonb_build_object('match_id', p_match_id, 'winner_team', v_m.winner_team, 'delta', v_delta,
                            'changes', v_changes, 'coins', v_coins, 'competition', v_advance);
end;
$$;
revoke all on function public._apply_match(uuid) from public, anon, authenticated;

-- Quién puede confirmar/rechazar: un participante del equipo contrario al que registró
-- (o cualquier participante si lo registró un árbitro), y siempre el admin.
create or replace function public._match_role(p_match matches, p_uid uuid)
returns text
language sql
immutable
as $$
  select case
    when p_uid = any(p_match.team_a_ids) then 'A'
    when p_uid = any(p_match.team_b_ids) then 'B'
    else null end;
$$;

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
  v_res := _apply_match(p_match_id);

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (p_match_id, v_m.competition_id, 'confirmed', v_uid, jsonb_build_object('by_admin', v_admin and v_my_team is null));

  return v_res;
end;
$$;

create or replace function public.reject_match(p_match_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_m        matches;
  v_comp     record;
  v_admin    boolean := is_admin();
  v_sub_team text;
  v_my_team  text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.confirmation_status is distinct from 'pending_confirmation' then raise exception 'not_pending'; end if;

  v_sub_team := _match_role(v_m, v_m.submitted_by);
  v_my_team  := _match_role(v_m, v_uid);
  -- Puede rechazar: el rival, el propio autor (retira su envío) o el admin
  if not v_admin and v_uid <> v_m.submitted_by then
    if v_my_team is null then raise exception 'not_a_participant'; end if;
    if v_sub_team is not null and v_my_team = v_sub_team then raise exception 'same_team'; end if;
  end if;

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (p_match_id, v_m.competition_id,
          case when v_uid = v_m.submitted_by then 'withdrawn' else 'rejected' end, v_uid,
          jsonb_build_object('reason', p_reason, 'submitted_by', v_m.submitted_by,
                             'score', jsonb_build_array(v_m.score_team_a, v_m.score_team_b),
                             'sets', v_m.set_scores, 'team_a', v_m.team_a_ids, 'team_b', v_m.team_b_ids,
                             'goals', v_m.pending_goals));

  if v_m.competition_id is null then
    -- Amistoso: queda archivado como rechazado (sin tocar ELO)
    update matches set status = 'cancelled', confirmation_status = 'rejected' where id = p_match_id;
  else
    -- Torneo: el partido vuelve a quedar disponible para jugarse
    select * into v_comp from competitions where id = v_m.competition_id;
    update matches
       set status = 'scheduled', confirmation_status = null, submitted_by = null,
           score_team_a = null, score_team_b = null, winner_team = null,
           set_scores = null, pending_goals = null, started_at = null, finished_at = null,
           team_a_ids = case when v_comp.format = 'dyp' then team_a_ids else null end,
           team_b_ids = case when v_comp.format = 'dyp' then team_b_ids else null end
     where id = p_match_id;
  end if;

  return jsonb_build_object('match_id', p_match_id, 'rejected', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 5) Locker Room: comprar y equipar
-- ---------------------------------------------------------------------
create or replace function public.buy_item(p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_item  shop_items;
  v_coins integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_item from shop_items where id = p_item_id and active;
  if not found then raise exception 'item_not_found'; end if;
  if exists (select 1 from user_inventory where profile_id = v_uid and item_id = p_item_id) then raise exception 'already_owned'; end if;

  select coins into v_coins from profiles where id = v_uid for update;
  if v_coins < v_item.price then raise exception 'insufficient_coins'; end if;

  update profiles set coins = coins - v_item.price where id = v_uid returning coins into v_coins;
  insert into user_inventory (profile_id, item_type, item_id) values (v_uid, v_item.item_type, v_item.id);
  insert into coin_ledger (profile_id, amount, reason, details)
  values (v_uid, -v_item.price, 'purchase', jsonb_build_object('item_id', v_item.id, 'name', v_item.name));

  return jsonb_build_object('item_id', v_item.id, 'coins', v_coins);
end;
$$;

create or replace function public.equip_item(p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_type text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select item_type into v_type from user_inventory where profile_id = v_uid and item_id = p_item_id;
  if not found then raise exception 'not_owned'; end if;

  update user_inventory set equipped = (item_id = p_item_id) where profile_id = v_uid and item_type = v_type;
  if v_type = 'title' then update profiles set equipped_title = p_item_id where id = v_uid;
  elsif v_type = 'emote' then update profiles set equipped_emote = p_item_id where id = v_uid;
  else update profiles set equipped_frame = p_item_id where id = v_uid;
  end if;
  return jsonb_build_object('item_id', p_item_id, 'item_type', v_type);
end;
$$;

create or replace function public.unequip_item(p_item_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_item_type not in ('title', 'emote', 'frame') then raise exception 'invalid_item_type'; end if;
  update user_inventory set equipped = false where profile_id = v_uid and item_type = p_item_type;
  if p_item_type = 'title' then update profiles set equipped_title = null where id = v_uid;
  elsif p_item_type = 'emote' then update profiles set equipped_emote = null where id = v_uid;
  else update profiles set equipped_frame = null where id = v_uid;
  end if;
  return jsonb_build_object('item_type', p_item_type);
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Torneos DYP (Monster DYP): inscripción individual, parejas sorteadas por ronda
-- ---------------------------------------------------------------------
create or replace function public.create_dyp_tournament(p_name text, p_max_goals integer, p_player_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_n    integer := coalesce(array_length(p_player_ids, 1), 0);
  v_id   uuid;
  i      integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if length(v_name) < 3 or length(v_name) > 60 then raise exception 'invalid_name'; end if;
  if p_max_goals not in (5, 7, 10) then raise exception 'invalid_goal_target'; end if;
  if v_n < 4 or v_n > 64 then raise exception 'invalid_entry_count'; end if;
  if (select count(distinct x) from unnest(p_player_ids) x) <> v_n then raise exception 'duplicate_player'; end if;
  if (select count(*) from profiles where id = any(p_player_ids)) <> v_n then raise exception 'unknown_player'; end if;

  insert into competitions (name, format, modality, max_goals, status, created_by, kind)
  values (v_name, 'dyp', '2v2', p_max_goals, 'active', v_uid, 'tournament')
  returning id into v_id;

  for i in 1 .. v_n loop
    insert into competition_entries (competition_id, seed, name, player_ids)
    values (v_id, i - 1, null, array[p_player_ids[i]]);
  end loop;
  return v_id;
end;
$$;

-- p_matches: [{ "a": [uuid, uuid], "b": [uuid, uuid] }, ...]  (sorteado en la app con la ruleta)
create or replace function public.draw_dyp_round(p_competition_id uuid, p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_comp    competitions;
  v_round   integer;
  v_all     uuid[] := '{}';
  v_entries uuid[];
  v_m       jsonb;
  v_a       uuid[];
  v_b       uuid[];
  v_slot    integer := 0;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_comp from competitions where id = p_competition_id for update;
  if not found then raise exception 'competition_not_found'; end if;
  if v_comp.format <> 'dyp' then raise exception 'not_dyp'; end if;
  if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;
  if v_comp.created_by is distinct from v_uid and not is_admin() then raise exception 'not_organizer'; end if;
  if exists (select 1 from matches where competition_id = v_comp.id and status in ('scheduled', 'pending')) then
    raise exception 'round_in_progress';
  end if;
  if jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) < 1 then raise exception 'invalid_round'; end if;

  select array_agg(x) into v_entries from competition_entries ce, unnest(ce.player_ids) x where ce.competition_id = v_comp.id;

  for v_m in select value from jsonb_array_elements(p_matches) loop
    select array_agg(x::uuid) into v_a from jsonb_array_elements_text(v_m -> 'a') x;
    select array_agg(x::uuid) into v_b from jsonb_array_elements_text(v_m -> 'b') x;
    if coalesce(array_length(v_a, 1), 0) <> 2 or coalesce(array_length(v_b, 1), 0) <> 2 then raise exception 'invalid_round'; end if;
    v_all := v_all || v_a || v_b;
  end loop;
  if (select count(distinct x) from unnest(v_all) x) <> coalesce(array_length(v_all, 1), 0) then raise exception 'duplicate_player'; end if;
  if exists (select 1 from unnest(v_all) x where not x = any(v_entries)) then raise exception 'player_not_registered'; end if;

  select coalesce(max(round), 0) + 1 into v_round from matches where competition_id = v_comp.id;

  for v_m in select value from jsonb_array_elements(p_matches) loop
    select array_agg(x::uuid) into v_a from jsonb_array_elements_text(v_m -> 'a') x;
    select array_agg(x::uuid) into v_b from jsonb_array_elements_text(v_m -> 'b') x;
    insert into matches (competition_id, modality, status, round, bracket_slot, team_a_ids, team_b_ids, is_dyp, created_by, confirmation_status)
    values (v_comp.id, '2v2', 'scheduled', v_round, v_slot, v_a, v_b, true, v_uid, null);
    v_slot := v_slot + 1;
  end loop;

  return jsonb_build_object('round', v_round, 'matches', v_slot);
end;
$$;

create or replace function public.finish_dyp_tournament(p_competition_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_comp     competitions;
  v_champion uuid;
  v_entry    uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_comp from competitions where id = p_competition_id for update;
  if not found then raise exception 'competition_not_found'; end if;
  if v_comp.format <> 'dyp' then raise exception 'not_dyp'; end if;
  if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;
  if v_comp.created_by is distinct from v_uid and not is_admin() then raise exception 'not_organizer'; end if;

  -- Clasificación individual: 3 pts por victoria, luego diferencia y goles a favor
  with res as (
    select unnest(team_a_ids) as pid, score_team_a as gf, score_team_b as gc, (winner_team = 'A')::int as w
      from matches where competition_id = v_comp.id and status = 'finished'
    union all
    select unnest(team_b_ids), score_team_b, score_team_a, (winner_team = 'B')::int
      from matches where competition_id = v_comp.id and status = 'finished'
  )
  select pid into v_champion from res group by pid
   order by sum(w) * 3 desc, sum(gf) - sum(gc) desc, sum(gf) desc limit 1;

  select id into v_entry from competition_entries where competition_id = v_comp.id and v_champion = any(player_ids);

  update matches set status = 'cancelled' where competition_id = v_comp.id and status in ('scheduled', 'waiting');
  update competitions set status = 'finished', finished_at = now(), champion_entry_id = v_entry where id = v_comp.id;
  return jsonb_build_object('champion_profile_id', v_champion, 'champion_entry_id', v_entry);
end;
$$;

-- ---------------------------------------------------------------------
-- 7) rollback_match v2: revierte también las monedas ganadas en ese partido
-- ---------------------------------------------------------------------
create or replace function public.rollback_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m           record;
  v_comp_id     uuid;
  v_comp_format text;
  v_comp_status text;
  v_comp_kind   text;
  v_next_id     uuid;
  v_next_status text;
  r             record;
  v_reverted    integer := 0;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;

  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.status <> 'finished' then raise exception 'match_not_finished'; end if;

  if v_m.competition_id is not null then
    select id, format, status, kind into v_comp_id, v_comp_format, v_comp_status, v_comp_kind
      from competitions where id = v_m.competition_id for update;
    if v_comp_format = 'knockout' then
      select id, status into v_next_id, v_next_status from matches
       where competition_id = v_comp_id and round = v_m.round + 1 and bracket_slot = v_m.bracket_slot / 2
       for update;
      if v_next_status in ('finished', 'pending') then raise exception 'next_round_already_played'; end if;
    end if;
  end if;

  for r in select player_id, change_amount, modality from elo_history where match_id = p_match_id loop
    if r.modality = '1v1' then
      update profiles set elo_singles = elo_singles - r.change_amount where id = r.player_id;
    else
      update profiles set elo_doubles = elo_doubles - r.change_amount where id = r.player_id;
    end if;
    v_reverted := v_reverted + 1;
  end loop;

  for r in select profile_id, amount from coin_ledger where match_id = p_match_id loop
    update profiles set coins = greatest(0, coins - r.amount) where id = r.profile_id;
  end loop;

  delete from coin_ledger        where match_id = p_match_id;
  delete from elo_history        where match_id = p_match_id;
  delete from match_goals        where match_id = p_match_id;
  delete from match_participants where match_id = p_match_id;

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (p_match_id, v_m.competition_id, 'rolled_back', auth.uid(),
          jsonb_build_object('score', jsonb_build_array(v_m.score_team_a, v_m.score_team_b), 'sets', v_m.set_scores));

  if v_m.competition_id is null then
    delete from matches where id = p_match_id;
    return jsonb_build_object('deleted', true, 'players_reverted', v_reverted);
  end if;

  if v_next_id is not null then
    if v_m.bracket_slot % 2 = 0 then
      update matches set entry_a = null, status = 'waiting' where id = v_next_id;
    else
      update matches set entry_b = null, status = 'waiting' where id = v_next_id;
    end if;
  end if;

  update matches
     set score_team_a = null, score_team_b = null, winner_team = null,
         status = case when v_comp_status = 'finished' and v_comp_kind = 'season' then 'cancelled' else 'scheduled' end,
         confirmation_status = null, submitted_by = null, set_scores = null, pending_goals = null,
         started_at = null, finished_at = null, confirmed_by = null, confirmed_at = null,
         team_a_ids = case when v_comp_format = 'dyp' then team_a_ids else null end,
         team_b_ids = case when v_comp_format = 'dyp' then team_b_ids else null end
   where id = p_match_id;

  if v_comp_status = 'finished' and v_comp_kind <> 'season' then
    update competitions set status = 'active', champion_entry_id = null, finished_at = null where id = v_comp_id;
  end if;

  return jsonb_build_object('deleted', false, 'reset_to_scheduled', true, 'players_reverted', v_reverted);
end;
$$;

-- ---------------------------------------------------------------------
-- 8) clean_test_data v2: también reinicia la economía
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
revoke all on function public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz, uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.save_finished_match(text, integer, uuid[], uuid[], integer, integer, jsonb, timestamptz, uuid, text, jsonb, boolean) to authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'confirm_match(uuid)', 'reject_match(uuid, text)',
    'buy_item(text)', 'equip_item(text)', 'unequip_item(text)',
    'create_dyp_tournament(text, integer, uuid[])', 'draw_dyp_round(uuid, jsonb)', 'finish_dyp_tournament(uuid)',
    'rollback_match(uuid)', 'clean_test_data(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
