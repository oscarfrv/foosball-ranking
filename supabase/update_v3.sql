-- =====================================================================
-- Foosball 24-7 · V3: Match Integrity & Tournament Engine (migración NO destructiva)
--   · Retos con aceptación previa (challenge_pending → in_progress)
--   · Forfeit con penalización agravada (1.5× ELO) y pérdida del pozo
--   · Apuestas directas (wager) y apuestas de espectadores (pari-mutuel)
--   · Rey de la Mesa (King of the Hill) y Salón de Récords
--
-- Ejecutar COMPLETO en Supabase > SQL Editor. Requiere update_v2.sql.
-- No borra perfiles, ELO, monedas ni historial.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Columnas
-- ---------------------------------------------------------------------
alter table public.matches add column if not exists is_forfeit   boolean not null default false;
alter table public.matches add column if not exists forfeited_by uuid references auth.users(id);
alter table public.matches add column if not exists wager_amount integer not null default 0;
alter table public.matches add column if not exists challenger_id uuid references auth.users(id);
alter table public.matches add column if not exists accepted_by  uuid references auth.users(id);
alter table public.matches add column if not exists accepted_at  timestamptz;

alter table public.matches drop constraint if exists matches_wager_check;
alter table public.matches add constraint matches_wager_check check (wager_amount in (0, 10, 25, 50, 100));

alter table public.matches drop constraint if exists matches_status_check;
alter table public.matches add constraint matches_status_check
  check (status in ('challenge_pending', 'waiting', 'scheduled', 'in_progress', 'pending', 'finished', 'cancelled'));

create index if not exists matches_live_idx on public.matches (status) where status in ('challenge_pending', 'in_progress');

-- ---------------------------------------------------------------------
-- 2) Tablas
-- ---------------------------------------------------------------------
create table if not exists public.spectator_bets (
  id         uuid primary key default gen_random_uuid(),
  match_id   uuid not null references public.matches(id) on delete cascade,
  bettor_id  uuid not null references public.profiles(id) on delete cascade,
  team       text not null check (team in ('A', 'B')),
  amount     integer not null check (amount in (10, 25, 50, 100)),
  status     text not null default 'open' check (status in ('open', 'won', 'lost', 'refunded')),
  payout     integer not null default 0,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (match_id, bettor_id)
);

-- Rey de la Mesa: una sola fila (id = 1) + cola de retadores
create table if not exists public.king_of_the_hill (
  id         smallint primary key default 1 check (id = 1),
  king_id    uuid references public.profiles(id) on delete set null,
  streak     integer not null default 0,
  best_streak integer not null default 0,
  crowned_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.king_of_the_hill (id) values (1) on conflict (id) do nothing;

create table if not exists public.koth_queue (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  joined_at  timestamptz not null default now()
);

create table if not exists public.club_records (
  record_key text primary key,
  profile_id uuid references public.profiles(id) on delete set null,
  value      numeric not null default 0,
  match_id   uuid,
  details    jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.spectator_bets   enable row level security;
alter table public.king_of_the_hill enable row level security;
alter table public.koth_queue       enable row level security;
alter table public.club_records     enable row level security;

drop policy if exists "spectator_bets_select_own" on public.spectator_bets;
create policy "spectator_bets_select_own" on public.spectator_bets for select using (bettor_id = auth.uid() or public.is_admin());
drop policy if exists "koth_select" on public.king_of_the_hill;
create policy "koth_select" on public.king_of_the_hill for select using (true);
drop policy if exists "koth_queue_select" on public.koth_queue;
create policy "koth_queue_select" on public.koth_queue for select using (true);
drop policy if exists "club_records_select" on public.club_records;
create policy "club_records_select" on public.club_records for select using (true);
-- Sin INSERT/UPDATE directos: todo pasa por funciones security definer.

-- ---------------------------------------------------------------------
-- 3) Retos: crear, aceptar, rechazar
-- ---------------------------------------------------------------------
create or replace function public.create_match_challenge(
  p_modality      text,
  p_team_a        uuid[],
  p_team_b        uuid[],
  p_series_format text default 'single',
  p_max_goals     integer default 5,
  p_is_dyp        boolean default false,
  p_wager         integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_size integer;
  v_all  uuid[];
  v_id   uuid;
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

  -- Saldo del equipo retador (el rival se valida al aceptar)
  if p_wager > 0 and exists (select 1 from profiles where id = any(p_team_a) and coins < p_wager) then
    raise exception 'insufficient_coins';
  end if;

  -- Un retador solo tiene un reto abierto a la vez
  update matches set status = 'cancelled'
   where challenger_id = v_uid and status = 'challenge_pending';

  insert into matches (competition_id, modality, status, confirmation_status, series_format, goals_per_set,
                       is_dyp, team_a_ids, team_b_ids, wager_amount, challenger_id, created_by)
  values (null, p_modality, 'challenge_pending', null, p_series_format, p_max_goals,
          p_is_dyp, p_team_a, p_team_b, coalesce(p_wager, 0), v_uid, v_uid)
  returning id into v_id;

  insert into match_audit_log (match_id, action, actor_id, payload)
  values (v_id, 'challenge_created', v_uid, jsonb_build_object('wager', p_wager, 'series', p_series_format));
  return v_id;
end;
$$;

-- Acepta el rival (cualquier jugador del Equipo B). Se cobra la apuesta a TODOS (escrow).
create or replace function public.accept_match_challenge(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_m   matches;
  v_pid uuid;
  v_short text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.status <> 'challenge_pending' then raise exception 'challenge_not_open'; end if;
  if not v_uid = any(v_m.team_b_ids) then raise exception 'not_challenged_player'; end if;

  perform 1 from profiles where id = any(v_m.team_a_ids || v_m.team_b_ids) order by id for update;
  if v_m.wager_amount > 0 then
    select username into v_short from profiles
     where id = any(v_m.team_a_ids || v_m.team_b_ids) and coins < v_m.wager_amount limit 1;
    if v_short is not null then raise exception 'insufficient_coins:%', v_short; end if;

    foreach v_pid in array (v_m.team_a_ids || v_m.team_b_ids) loop
      update profiles set coins = coins - v_m.wager_amount where id = v_pid;
      insert into coin_ledger (profile_id, amount, reason, match_id, details)
      values (v_pid, -v_m.wager_amount, 'wager_escrow', p_match_id, jsonb_build_object('wager', v_m.wager_amount));
    end loop;
  end if;

  update matches set status = 'in_progress', accepted_by = v_uid, accepted_at = now(), started_at = now()
   where id = p_match_id;

  insert into match_audit_log (match_id, action, actor_id, payload)
  values (p_match_id, 'challenge_accepted', v_uid, jsonb_build_object('wager', v_m.wager_amount));
  return jsonb_build_object('match_id', p_match_id, 'status', 'in_progress', 'wager', v_m.wager_amount);
end;
$$;

-- Rechaza el retado o cancela el retador (solo antes de empezar: después solo existe el forfeit)
create or replace function public.decline_match_challenge(p_match_id uuid)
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
  if v_m.status <> 'challenge_pending' then raise exception 'challenge_not_open'; end if;
  if not (v_uid = any(v_m.team_b_ids) or v_uid = v_m.challenger_id or is_admin()) then raise exception 'not_allowed'; end if;

  update matches set status = 'cancelled' where id = p_match_id;
  insert into match_audit_log (match_id, action, actor_id)
  values (p_match_id, case when v_uid = v_m.challenger_id then 'challenge_cancelled' else 'challenge_declined' end, v_uid);
  return jsonb_build_object('match_id', p_match_id, 'status', 'cancelled');
end;
$$;

-- ---------------------------------------------------------------------
-- 4) Apuestas de espectadores (pari-mutuel)
-- ---------------------------------------------------------------------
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

  select * into v_m from matches where id = p_match_id;
  if not found or v_m.status <> 'in_progress' then raise exception 'betting_closed'; end if;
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

-- Totales del pozo (los apostadores son privados; los totales, públicos)
create or replace function public.match_bet_pool(p_match_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'a', coalesce(sum(amount) filter (where team = 'A'), 0),
    'b', coalesce(sum(amount) filter (where team = 'B'), 0),
    'bettors', count(*),
    'mine', (select jsonb_build_object('team', team, 'amount', amount) from spectator_bets
              where match_id = p_match_id and bettor_id = auth.uid())
  )
  from spectator_bets where match_id = p_match_id;
$$;

-- Liquida apuestas abiertas (idempotente). Gana: parte proporcional del pozo total.
-- Sin ganadores, partido cancelado o rechazado → devolución íntegra.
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

-- ---------------------------------------------------------------------
-- 5) Récords del club (se recalculan tras cada partido confirmado)
-- ---------------------------------------------------------------------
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

  -- Más blanqueadas (victorias sin recibir gol; no cuentan forfeits)
  insert into club_records (record_key, profile_id, value)
  select 'most_clean_sheets', mp.player_id, count(*)
    from match_participants mp join matches m on m.id = mp.match_id
   where m.status = 'finished' and not m.is_forfeit and mp.team = m.winner_team
     and not exists (select 1 from match_goals g where g.match_id = m.id and g.team <> m.winner_team)
   group by mp.player_id
   order by count(*) desc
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
   where m.status = 'finished' and g.shot_type = 'snake'
   group by g.scored_by
   order by count(*) desc
   limit 1;
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Rey de la Mesa
-- ---------------------------------------------------------------------
create or replace function public.koth_join_queue()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if exists (select 1 from king_of_the_hill where id = 1 and king_id = auth.uid()) then raise exception 'king_cannot_queue'; end if;
  insert into koth_queue (profile_id) values (auth.uid()) on conflict (profile_id) do nothing;
  return jsonb_build_object('position', (select count(*) from koth_queue q
                                          where q.joined_at <= (select joined_at from koth_queue where profile_id = auth.uid())));
end;
$$;

create or replace function public.koth_leave_queue()
returns void
language sql
security definer
set search_path = public
as $$ delete from koth_queue where profile_id = auth.uid(); $$;

-- Tras cada 1v1 libre confirmado: corona, extiende racha o destrona
create or replace function public._koth_after_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m      matches;
  v_k      king_of_the_hill;
  v_winner uuid;
  v_loser  uuid;
  v_event  text := 'none';
begin
  select * into v_m from matches where id = p_match_id;
  if v_m.modality <> '1v1' or v_m.competition_id is not null or v_m.status <> 'finished' then
    return jsonb_build_object('event', 'none');
  end if;
  v_winner := case when v_m.winner_team = 'A' then v_m.team_a_ids[1] else v_m.team_b_ids[1] end;
  v_loser  := case when v_m.winner_team = 'A' then v_m.team_b_ids[1] else v_m.team_a_ids[1] end;

  select * into v_k from king_of_the_hill where id = 1 for update;
  if v_k.king_id is null then
    update king_of_the_hill set king_id = v_winner, streak = 1, crowned_at = now(), updated_at = now(),
           best_streak = greatest(best_streak, 1) where id = 1;
    v_event := 'crowned';
  elsif v_k.king_id = v_winner then
    update king_of_the_hill set streak = streak + 1, best_streak = greatest(best_streak, streak + 1), updated_at = now() where id = 1;
    v_event := 'defended';
  elsif v_k.king_id = v_loser then
    update king_of_the_hill set king_id = v_winner, streak = 1, crowned_at = now(), updated_at = now() where id = 1;
    v_event := 'dethroned';
  end if;

  if v_event <> 'none' then
    delete from koth_queue where profile_id in (v_winner, v_loser);
  end if;
  return jsonb_build_object('event', v_event, 'king', v_winner);
end;
$$;

-- ---------------------------------------------------------------------
-- 7) Post-partido V3: pozo de la apuesta, espectadores, rey y récords
-- ---------------------------------------------------------------------
create or replace function public._post_match_v3(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m       matches;
  v_pid     uuid;
  v_winners uuid[];
  v_koth    jsonb;
  v_bets    jsonb;
begin
  select * into v_m from matches where id = p_match_id;

  -- Cada ganador recupera su apuesta + la de un rival (el pozo completo se reparte entre ganadores)
  if v_m.wager_amount > 0 and v_m.status = 'finished' then
    v_winners := case when v_m.winner_team = 'A' then v_m.team_a_ids else v_m.team_b_ids end;
    foreach v_pid in array v_winners loop
      update profiles set coins = coins + 2 * v_m.wager_amount where id = v_pid;
      insert into coin_ledger (profile_id, amount, reason, match_id, details)
      values (v_pid, 2 * v_m.wager_amount, 'wager_won', p_match_id, jsonb_build_object('wager', v_m.wager_amount));
    end loop;
  end if;

  v_bets := settle_spectator_bets(p_match_id);
  v_koth := _koth_after_match(p_match_id);
  perform refresh_club_records();
  return jsonb_build_object('wager', v_m.wager_amount, 'bets', v_bets, 'koth', v_koth);
end;
$$;

-- ---------------------------------------------------------------------
-- 8) submit_challenge_result: cierra un reto aceptado reutilizando la
--    validación completa de save_finished_match (queda pendiente de confirmación)
-- ---------------------------------------------------------------------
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

  -- El resultado hereda la apuesta, el escrow y las apuestas de espectadores del reto
  update matches set wager_amount = v_c.wager_amount, challenger_id = v_c.challenger_id,
         accepted_by = v_c.accepted_by, accepted_at = v_c.accepted_at
   where id = v_new;
  update spectator_bets set match_id = v_new where match_id = p_match_id;
  update coin_ledger    set match_id = v_new where match_id = p_match_id;
  update match_audit_log set match_id = v_new where match_id = p_match_id;
  delete from matches where id = p_match_id;

  return v_res || jsonb_build_object('challenge_id', p_match_id);
end;
$$;

-- ---------------------------------------------------------------------
-- 9) confirm_match / reject_match V3 (v2 + pozo, espectadores, rey, récords)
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
  v_post     jsonb;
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
  v_res  := _apply_match(p_match_id);
  v_post := _post_match_v3(p_match_id);

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (p_match_id, v_m.competition_id, 'confirmed', v_uid, jsonb_build_object('by_admin', v_admin and v_my_team is null));

  return v_res || jsonb_build_object('post', v_post);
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
  v_pid      uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.confirmation_status is distinct from 'pending_confirmation' then raise exception 'not_pending'; end if;

  v_sub_team := _match_role(v_m, v_m.submitted_by);
  v_my_team  := _match_role(v_m, v_uid);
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
                             'goals', v_m.pending_goals, 'wager', v_m.wager_amount));

  if v_m.competition_id is null then
    update matches set status = 'cancelled', confirmation_status = 'rejected' where id = p_match_id;
    -- Devolución de la apuesta en escrow a todos los jugadores
    if v_m.wager_amount > 0 then
      foreach v_pid in array (v_m.team_a_ids || v_m.team_b_ids) loop
        update profiles set coins = coins + v_m.wager_amount where id = v_pid;
        insert into coin_ledger (profile_id, amount, reason, match_id)
        values (v_pid, v_m.wager_amount, 'wager_refund', p_match_id);
      end loop;
    end if;
    perform settle_spectator_bets(p_match_id); -- reembolsa a los espectadores
  else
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
-- 10) forfeit_match: abandono con penalización agravada
--     Desertores: −1.5× la pérdida normal de ELO y pierden su apuesta.
--     Rivales: +ELO estándar, +pozo, +25 monedas (participación + victoria).
-- ---------------------------------------------------------------------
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
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_forfeiting_team not in ('A', 'B') then raise exception 'invalid_team'; end if;

  select * into v_m from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_m.status <> 'in_progress' then raise exception 'match_not_in_progress'; end if;
  -- Solo puedes abandonar por tu propio equipo (el admin puede declararlo por cualquiera)
  if not is_admin() and _match_role(v_m, v_uid) is distinct from p_forfeiting_team then
    raise exception 'not_your_team';
  end if;

  v_winner   := case when p_forfeiting_team = 'A' then 'B' else 'A' end;
  v_win_ids  := case when v_winner = 'A' then v_m.team_a_ids else v_m.team_b_ids end;
  v_lose_ids := case when v_winner = 'A' then v_m.team_b_ids else v_m.team_a_ids end;
  v_to_win   := case v_m.series_format when 'bo3' then 2 when 'bo5' then 3 else 1 end;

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

  v_post := _post_match_v3(p_match_id); -- pozo a los ganadores, apuestas, rey, récords

  insert into match_audit_log (match_id, action, actor_id, payload)
  values (p_match_id, 'forfeit', v_uid, jsonb_build_object('team', p_forfeiting_team, 'penalty', v_penalty, 'delta', v_delta));

  return jsonb_build_object('match_id', p_match_id, 'winner_team', v_winner, 'delta', v_delta,
                            'penalty', v_penalty, 'changes', v_changes, 'post', v_post);
end;
$$;

-- ---------------------------------------------------------------------
-- 11) clean_test_data V3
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
revoke all on function public._post_match_v3(uuid) from public, anon, authenticated;
revoke all on function public._koth_after_match(uuid) from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'create_match_challenge(text, uuid[], uuid[], text, integer, boolean, integer)',
    'accept_match_challenge(uuid)', 'decline_match_challenge(uuid)',
    'submit_challenge_result(uuid, integer, integer, jsonb, jsonb)',
    'forfeit_match(uuid, text)',
    'place_spectator_bet(uuid, text, integer)', 'match_bet_pool(uuid)', 'settle_spectator_bets(uuid)',
    'koth_join_queue()', 'koth_leave_queue()', 'refresh_club_records()',
    'confirm_match(uuid)', 'reject_match(uuid, text)', 'clean_test_data(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- Récords iniciales con el historial existente
select public.refresh_club_records();

notify pgrst, 'reload schema';
