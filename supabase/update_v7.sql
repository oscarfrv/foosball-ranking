-- =====================================================================
-- FOOSLEAGUE · update_v7.sql
-- Muñeco con color libre · Récords sincronizados con SPECIALIST ·
-- Liga sin tope de 16 · Cierre inmediato de apuestas · Regla ±30 del
-- apostador solitario · Limpieza del sticker "Hámster Ternura"
--
-- Requisitos: update_v2, v3, v5 y v6 ya ejecutados. Seguro de re-ejecutar.
-- No borra perfiles, ELO, monedas, partidos ni historial.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Muñeco de futbolito con color libre (#RRGGBB)
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists avatar_fig_color text;
alter table public.profiles drop constraint if exists profiles_avatar_fig_color_check;
alter table public.profiles add constraint profiles_avatar_fig_color_check
  check (avatar_fig_color is null or avatar_fig_color ~ '^#[0-9A-Fa-f]{6}$');

-- Elegir el color también quita la foto (se ve el muñeco); null vuelve a los colores oficiales
create or replace function public.set_my_avatar_color(p_color text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c   text := nullif(btrim(coalesce(p_color, '')), '');
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if v_c is not null and v_c !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'invalid_color'; end if;
  update profiles
     set avatar_fig_color = upper(v_c),
         avatar_url = case when v_c is null then avatar_url else null end
   where id = v_uid;
  return jsonb_build_object('avatar_fig_color', upper(v_c));
end;
$$;

-- ---------------------------------------------------------------------
-- 2) Sticker retirado: "Hámster Ternura" (se devuelve lo pagado y se quita)
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select profile_id from user_inventory where item_id = 'sticker_hamster_hug' loop
    update profiles set coins = coins + 100 where id = r.profile_id;
    insert into coin_ledger (profile_id, amount, reason, details)
    values (r.profile_id, 100, 'refund', jsonb_build_object('item_id', 'sticker_hamster_hug', 'name', 'Hámster Ternura (retirado)'));
  end loop;
end;
$$;
update public.profiles set equipped_sticker = null where equipped_sticker = 'sticker_hamster_hug';
delete from public.user_inventory where item_id = 'sticker_hamster_hug';
delete from public.shop_items where id = 'sticker_hamster_hug';

-- ---------------------------------------------------------------------
-- 3) Récords sincronizados con SPECIALIST
--    "Más Snake Shots" y "Rey del Snake Shot" usan EXACTAMENTE la misma fuente:
--    match_goals de partidos oficiales confirmados (matches.status = 'finished')
--    con shot_type = 'snake'. Además, los récords se recalculan también al anular
--    un partido (antes quedaban congelados y desfasados).
-- ---------------------------------------------------------------------
-- Goles por jugador y tipo de tiro en partidos oficiales confirmados (fuente ÚNICA de
-- SPECIALIST y del Salón de Récords). Agregado en el servidor: sin el tope de 1000
-- filas de la API, que antes truncaba el conteo del cliente (108 vs 124).
create or replace function public.shot_leaderboard()
returns table (player_id uuid, shot_type text, goals bigint)
language sql
stable
security definer
set search_path = public
as $$
  select g.scored_by, g.shot_type, count(*)
    from match_goals g join matches m on m.id = g.match_id
   where m.status = 'finished' and g.scored_by is not null and g.shot_type <> 'own_goal'
   group by g.scored_by, g.shot_type;
$$;

create or replace function public.snake_leaderboard()
returns table (player_id uuid, goals bigint)
language sql
stable
security definer
set search_path = public
as $$
  select player_id, goals from public.shot_leaderboard()
   where shot_type = 'snake'
   order by goals desc, player_id;
$$;

create or replace function public.refresh_club_records()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from club_records where true;

  -- Mayor racha invicto (victorias consecutivas)
  insert into club_records (record_key, profile_id, value, details)
  select 'longest_win_streak', player_id, len, jsonb_build_object('from', start_at, 'to', end_at)
    from (
      select player_id, count(*) as len, min(finished_at) as start_at, max(finished_at) as end_at
        from (
          select mp.player_id, m.finished_at, (mp.team = m.winner_team) as won,
                 row_number() over (partition by mp.player_id order by m.finished_at)
               - row_number() over (partition by mp.player_id, (mp.team = m.winner_team) order by m.finished_at) as grp
            from match_participants mp join matches m on m.id = mp.match_id
           where m.status = 'finished'
        ) s
       where won
       group by player_id, grp
    ) q
   order by len desc, end_at asc
   limit 1;

  -- Mayor remontada (desventaja máxima superada dentro de un set)
  insert into club_records (record_key, profile_id, value, match_id, details)
  select 'biggest_comeback',
         (select mp.player_id from match_participants mp where mp.match_id = b.match_id and mp.team = b.set_winner limit 1),
         b.deficit, b.match_id,
         jsonb_build_object('set', b.set_number, 'team', b.set_winner,
                            'players', (select jsonb_agg(mp.player_id) from match_participants mp where mp.match_id = b.match_id and mp.team = b.set_winner))
    from (
      select match_id, set_number, set_winner, -min(diff) as deficit
        from (
          select match_id, set_number, set_winner,
                 sum(case when team = set_winner then 1 else -1 end)
                   over (partition by match_id, set_number order by goal_order) as diff
            from (
              select g.match_id, g.set_number, g.goal_order, g.team,
                     last_value(g.team) over (partition by g.match_id, g.set_number order by g.goal_order
                                              rows between unbounded preceding and unbounded following) as set_winner
                from match_goals g join matches m on m.id = g.match_id
               where m.status = 'finished'
            ) sg
        ) run
       group by match_id, set_number, set_winner
    ) b
   where b.deficit > 0
   order by b.deficit desc
   limit 1;

  -- Más Snake Shots
  insert into club_records (record_key, profile_id, value)
  select 'most_snake_shots', g.scored_by, count(*)
    from match_goals g join matches m on m.id = g.match_id
   where m.status = 'finished' and g.shot_type = 'snake' and g.scored_by is not null  -- misma fuente que snake_leaderboard()
   group by g.scored_by
   order by count(*) desc, g.scored_by
   limit 1;
end;
$$;

-- Al anular un partido los récords se recalculan (rollback_match de sprint5/v2 no lo hacía)
create or replace function public._refresh_records_after_rollback()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform refresh_club_records();
  return null;
end;
$$;
drop trigger if exists match_goals_records_sync on public.match_goals;
create trigger match_goals_records_sync
  after delete on public.match_goals
  for each statement execute function public._refresh_records_after_rollback();

-- ---------------------------------------------------------------------
-- 4) Liga sin tope de 16 participantes (mínimo 3)
-- ---------------------------------------------------------------------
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

  if p_format = 'league' and v_n < 3 then raise exception 'invalid_entry_count'; end if; -- V7: sin tope máximo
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

-- ---------------------------------------------------------------------
-- 5) APUESTAS DE LA GRADA
--    · betting_closed: se cierra en el instante del gol decisivo (lo marca el
--      marcador en vivo, antes de que el rival confirme).
--    · Solo se apuesta en partidos en curso de menos de 2 horas.
--    · Apostador solitario: acierta → recupera su apuesta + 30; falla → pierde
--      su apuesta y 30 monedas más (el saldo nunca baja de 0).
--    · 2+ apostadores: reparto proporcional del pozo (como en V3).
-- ---------------------------------------------------------------------
alter table public.matches add column if not exists betting_closed boolean not null default false;

create or replace function public.close_match_betting(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_m   matches;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if not (v_uid = any(coalesce(v_m.team_a_ids, '{}') || coalesce(v_m.team_b_ids, '{}')) or is_admin()) then
    raise exception 'not_a_participant';
  end if;
  update matches set betting_closed = true where id = p_match_id;
  return jsonb_build_object('match_id', p_match_id, 'betting_closed', true);
end;
$$;

create or replace function public.place_spectator_bet(p_match_id uuid, p_team text, p_amount integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_m     matches;
  v_coins integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_team not in ('A', 'B') then raise exception 'invalid_team'; end if;
  if p_amount not in (10, 25, 50, 100) then raise exception 'invalid_amount'; end if;

  select * into v_m from matches where id = p_match_id for update;
  if not found or v_m.status <> 'in_progress' or v_m.betting_closed
     or coalesce(v_m.started_at, v_m.accepted_at, now()) < now() - interval '2 hours' then
    raise exception 'betting_closed';
  end if;
  if v_uid = any(v_m.team_a_ids || v_m.team_b_ids) then raise exception 'players_cannot_bet'; end if;
  if exists (select 1 from spectator_bets where match_id = p_match_id and bettor_id = v_uid) then raise exception 'already_bet'; end if;

  select coins into v_coins from profiles where id = v_uid for update;
  if v_coins < p_amount then raise exception 'insufficient_coins'; end if;

  update profiles set coins = coins - p_amount where id = v_uid returning coins into v_coins;
  insert into spectator_bets (match_id, bettor_id, team, amount) values (p_match_id, v_uid, p_team, p_amount);
  insert into coin_ledger (profile_id, amount, reason, match_id, details)
  values (v_uid, -p_amount, 'spectator_bet', p_match_id, jsonb_build_object('team', p_team));
  return jsonb_build_object('coins', v_coins);
end;
$$;

create or replace function public.settle_spectator_bets(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m        matches;
  v_pool     integer;
  v_win_tot  integer;
  v_bettors  integer;
  r          record;
  v_pay      integer;
  v_settled  integer := 0;
begin
  select * into v_m from matches where id = p_match_id;
  if not found then return jsonb_build_object('settled', 0); end if;

  if v_m.status = 'cancelled' or v_m.confirmation_status = 'rejected' then
    for r in select * from spectator_bets where match_id = p_match_id and status = 'open' for update loop
      update profiles set coins = coins + r.amount where id = r.bettor_id;
      update spectator_bets set status = 'refunded', payout = r.amount, settled_at = now() where id = r.id;
      insert into coin_ledger (profile_id, amount, reason, match_id) values (r.bettor_id, r.amount, 'spectator_refund', p_match_id);
      v_settled := v_settled + 1;
    end loop;
    return jsonb_build_object('settled', v_settled, 'refunded', true);
  end if;

  if v_m.status <> 'finished' or v_m.winner_team is null then
    return jsonb_build_object('settled', 0); -- aún en juego o pendiente de confirmación
  end if;

  select count(*) into v_bettors from spectator_bets where match_id = p_match_id;

  -- ---------- Apostador solitario: ±30 monedas de riesgo ----------
  if v_bettors = 1 then
    for r in select * from spectator_bets where match_id = p_match_id and status = 'open' for update loop
      if r.team = v_m.winner_team then
        v_pay := r.amount + 30;
        update profiles set coins = coins + v_pay where id = r.bettor_id;
        update spectator_bets set status = 'won', payout = v_pay, settled_at = now() where id = r.id;
        insert into coin_ledger (profile_id, amount, reason, match_id, details)
        values (r.bettor_id, v_pay, 'spectator_payout', p_match_id, jsonb_build_object('team', r.team, 'stake', r.amount, 'solo_bonus', 30));
      else
        update profiles set coins = greatest(0, coins - 30) where id = r.bettor_id;
        update spectator_bets set status = 'lost', payout = 0, settled_at = now() where id = r.id;
        insert into coin_ledger (profile_id, amount, reason, match_id, details)
        values (r.bettor_id, -30, 'spectator_solo_penalty', p_match_id, jsonb_build_object('team', r.team, 'stake', r.amount));
      end if;
      v_settled := v_settled + 1;
    end loop;
    return jsonb_build_object('settled', v_settled, 'solo', true);
  end if;

  -- ---------- 2+ apostadores: pozo proporcional ----------
  select coalesce(sum(amount), 0), coalesce(sum(amount) filter (where team = v_m.winner_team), 0)
    into v_pool, v_win_tot
    from spectator_bets where match_id = p_match_id and status = 'open';

  for r in select * from spectator_bets where match_id = p_match_id and status = 'open' for update loop
    if v_win_tot = 0 then
      v_pay := r.amount; -- nadie acertó: se devuelve
      update spectator_bets set status = 'refunded', payout = v_pay, settled_at = now() where id = r.id;
    elsif r.team = v_m.winner_team then
      v_pay := floor(r.amount::numeric * v_pool / v_win_tot)::int;
      update spectator_bets set status = 'won', payout = v_pay, settled_at = now() where id = r.id;
    else
      v_pay := 0;
      update spectator_bets set status = 'lost', payout = 0, settled_at = now() where id = r.id;
    end if;
    if v_pay > 0 then
      update profiles set coins = coins + v_pay where id = r.bettor_id;
      insert into coin_ledger (profile_id, amount, reason, match_id, details)
      values (r.bettor_id, v_pay, 'spectator_payout', p_match_id, jsonb_build_object('team', r.team, 'stake', r.amount));
    end if;
    v_settled := v_settled + 1;
  end loop;
  return jsonb_build_object('settled', v_settled, 'pool', v_pool);
end;
$$;

-- Nombre pedido por el reglamento (mismo motor)
create or replace function public.resolve_match_bets(p_match_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$ select public.settle_spectator_bets(p_match_id); $$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on function public._refresh_records_after_rollback() from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'set_my_avatar_color(text)', 'snake_leaderboard()', 'shot_leaderboard()', 'close_match_betting(uuid)',
    'place_spectator_bet(uuid, text, integer)', 'settle_spectator_bets(uuid)', 'resolve_match_bets(uuid)',
    'refresh_club_records()', 'create_tournament(text, text, text, integer, jsonb, jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

select public.refresh_club_records();
notify pgrst, 'reload schema';
