-- =====================================================================
-- Foosball 24-7 · Fase 6 · Gala anual "Golden Ball"
-- Ejecutar COMPLETO en Supabase > SQL Editor (idempotente).
-- Requiere: sprint5.sql (usa is_admin()).
--
-- Flujo:
--   1. Admin → open_award_season(2026): crea la edición y precarga nominados
--      (top 5 por categoría) a partir de los partidos terminados de ese año.
--   2. Alumnos → cast_award_vote(...): 1 voto por categoría (UNIQUE en BD).
--   3. Admin → close_and_tally_awards(id): totaliza, proclama ganadores y congela.
--
-- Categorías (award_nominees.category):
--   golden_ball · golden_rookie · best_offensive · best_defensive ·
--   best_goalkeeper · best_doubles_team · breakthrough
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Tablas
-- ---------------------------------------------------------------------
create table if not exists public.award_seasons (
  id         uuid primary key default gen_random_uuid(),
  year       integer not null unique check (year between 2000 and 2100),
  status     text not null default 'voting' check (status in ('voting', 'closed')),
  opened_at  timestamptz not null default now(),
  closed_at  timestamptz,
  opened_by  uuid references auth.users(id)
);

create table if not exists public.award_nominees (
  id                 uuid primary key default gen_random_uuid(),
  season_id          uuid not null references public.award_seasons(id) on delete cascade,
  category           text not null check (category in ('golden_ball','golden_rookie','best_offensive','best_defensive','best_goalkeeper','best_doubles_team','breakthrough')),
  profile_id         uuid not null references public.profiles(id) on delete cascade,
  partner_profile_id uuid references public.profiles(id) on delete cascade,
  merit_rank         integer not null default 1,   -- 1 = mejor rendimiento (desempate)
  votes_count        integer not null default 0,   -- se rellena al cerrar (votación secreta)
  stats_summary      jsonb not null default '{}'::jsonb
);
create unique index if not exists award_nominees_unique
  on public.award_nominees (season_id, category, profile_id, coalesce(partner_profile_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table if not exists public.award_votes (
  id         uuid primary key default gen_random_uuid(),
  season_id  uuid not null references public.award_seasons(id) on delete cascade,
  category   text not null,
  nominee_id uuid not null references public.award_nominees(id) on delete cascade,
  voter_id   uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint award_votes_one_per_category unique (season_id, category, voter_id)
);

create table if not exists public.award_winners (
  id                 uuid primary key default gen_random_uuid(),
  season_id          uuid not null references public.award_seasons(id) on delete cascade,
  category           text not null,
  winner_profile_id  uuid not null references public.profiles(id) on delete cascade,
  partner_profile_id uuid references public.profiles(id) on delete cascade,
  total_votes        integer not null default 0,
  vote_share         numeric(5,2) not null default 0,  -- % de los votos de su categoría
  category_votes     integer not null default 0,
  stats_summary      jsonb not null default '{}'::jsonb,
  unique (season_id, category)
);

-- ---------------------------------------------------------------------
-- 2) RLS: lectura pública de ediciones, nominados y ganadores.
--    Los votos son secretos: cada alumno ve solo los suyos (el admin, todos).
--    No hay INSERT/UPDATE directos: todo pasa por las funciones.
-- ---------------------------------------------------------------------
alter table public.award_seasons  enable row level security;
alter table public.award_nominees enable row level security;
alter table public.award_votes    enable row level security;
alter table public.award_winners  enable row level security;

drop policy if exists "award_seasons_select" on public.award_seasons;
create policy "award_seasons_select" on public.award_seasons for select using (true);
drop policy if exists "award_nominees_select" on public.award_nominees;
create policy "award_nominees_select" on public.award_nominees for select using (true);
drop policy if exists "award_winners_select" on public.award_winners;
create policy "award_winners_select" on public.award_winners for select using (true);
drop policy if exists "award_votes_select_own" on public.award_votes;
create policy "award_votes_select_own" on public.award_votes
  for select using (voter_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------
-- 3) open_award_season (solo admin): crea la edición y precarga nominados
-- ---------------------------------------------------------------------
create or replace function public.open_award_season(p_year integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season uuid;
  v_from   timestamptz := make_timestamptz(p_year, 1, 1, 0, 0, 0, 'UTC');
  v_to     timestamptz := make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'UTC');
  v_count  integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then raise exception 'invalid_year'; end if;
  if exists (select 1 from award_seasons where status = 'voting') then raise exception 'voting_already_open'; end if;
  if exists (select 1 from award_seasons where year = p_year) then raise exception 'year_already_exists'; end if;

  insert into award_seasons (year, status, opened_by) values (p_year, 'voting', auth.uid())
  returning id into v_season;

  -- Base: participaciones en partidos terminados del año
  create temporary table _gb_parts on commit drop as
  select mp.player_id, mp.team, m.id as match_id, m.modality,
         (mp.team = m.winner_team) as won,
         case when mp.team = 'A' then m.score_team_b else m.score_team_a end as conceded,
         case when mp.team = 'A' then m.score_team_a else m.score_team_b end as scored
    from match_participants mp
    join matches m on m.id = mp.match_id
   where m.status = 'finished' and m.finished_at >= v_from and m.finished_at < v_to;

  -- 1. Golden Ball: mejor ELO combinado (con ELO individual de apoyo)
  insert into award_nominees (season_id, category, profile_id, merit_rank, stats_summary)
  select v_season, 'golden_ball', q.id, row_number() over (order by q.combined desc, q.wins desc), q.stats
    from (
      select p.id, (p.elo_singles + p.elo_doubles) / 2.0 as combined, s.wins,
             jsonb_build_object('elo_combined', round((p.elo_singles + p.elo_doubles) / 2.0),
                                'elo_singles', p.elo_singles, 'elo_doubles', p.elo_doubles,
                                'played', s.played, 'wins', s.wins) as stats
        from profiles p
        join (select player_id, count(*) as played, count(*) filter (where won) as wins
                from _gb_parts group by player_id) s on s.player_id = p.id
       order by combined desc, s.wins desc
       limit 5
    ) q;

  -- 2. Golden Rookie: registrados en los últimos 6 meses con mejor rendimiento
  insert into award_nominees (season_id, category, profile_id, merit_rank, stats_summary)
  select v_season, 'golden_rookie', q.id, row_number() over (order by q.win_pct desc, q.combined desc), q.stats
    from (
      select p.id, s.wins::numeric / s.played as win_pct, (p.elo_singles + p.elo_doubles) / 2.0 as combined,
             jsonb_build_object('played', s.played, 'wins', s.wins,
                                'win_pct', round(100.0 * s.wins / s.played),
                                'elo_combined', round((p.elo_singles + p.elo_doubles) / 2.0),
                                'joined', p.created_at) as stats
        from profiles p
        join (select player_id, count(*) as played, count(*) filter (where won) as wins
                from _gb_parts group by player_id) s on s.player_id = p.id
       where p.created_at >= least(now(), v_to) - interval '6 months'
       order by win_pct desc, combined desc
       limit 5
    ) q;

  -- 3. Best Offensive: más Snake Shots + Pull Shots
  insert into award_nominees (season_id, category, profile_id, merit_rank, stats_summary)
  select v_season, 'best_offensive', q.scored_by, row_number() over (order by q.total desc, q.snake desc), q.stats
    from (
      select g.scored_by,
             count(*) as total,
             count(*) filter (where g.shot_type = 'snake') as snake,
             jsonb_build_object('snake', count(*) filter (where g.shot_type = 'snake'),
                                'pull', count(*) filter (where g.shot_type = 'pull'),
                                'total_offensive', count(*)) as stats
        from match_goals g
        join matches m on m.id = g.match_id
       where m.status = 'finished' and m.finished_at >= v_from and m.finished_at < v_to
         and g.shot_type in ('snake', 'pull')
       group by g.scored_by
       order by total desc, snake desc
       limit 5
    ) q;

  -- 4. Best Defensive: más Clearance y menos goles recibidos por partido
  insert into award_nominees (season_id, category, profile_id, merit_rank, stats_summary)
  select v_season, 'best_defensive', q.player_id, row_number() over (order by q.clearance desc, q.conceded_avg asc), q.stats
    from (
      select s.player_id, coalesce(c.clearance, 0) as clearance, s.conceded_avg,
             jsonb_build_object('clearance', coalesce(c.clearance, 0),
                                'conceded_avg', round(s.conceded_avg, 2),
                                'played', s.played) as stats
        from (select player_id, count(*) as played, avg(conceded)::numeric as conceded_avg
                from _gb_parts group by player_id) s
        left join (
          select g.scored_by, count(*) as clearance
            from match_goals g join matches m on m.id = g.match_id
           where m.status = 'finished' and m.finished_at >= v_from and m.finished_at < v_to
             and g.shot_type = 'clearance'
           group by g.scored_by
        ) c on c.scored_by = s.player_id
       order by clearance desc, s.conceded_avg asc
       limit 5
    ) q;

  -- 5. Best Goalkeeper: en Doubles (2v2), menos goles recibidos por partido
  --    (no se registra la posición: se usa el rendimiento defensivo en 2v2 como indicador)
  insert into award_nominees (season_id, category, profile_id, merit_rank, stats_summary)
  select v_season, 'best_goalkeeper', q.player_id, row_number() over (order by q.conceded_avg asc, q.clearance desc, q.wins desc), q.stats
    from (
      select s.player_id, s.conceded_avg, s.wins, coalesce(c.clearance, 0) as clearance,
             jsonb_build_object('conceded_avg', round(s.conceded_avg, 2), 'played', s.played,
                                'wins', s.wins, 'clearance', coalesce(c.clearance, 0)) as stats
        from (select player_id, count(*) as played, count(*) filter (where won) as wins,
                     avg(conceded)::numeric as conceded_avg
                from _gb_parts where modality = '2v2' group by player_id) s
        left join (
          select g.scored_by, count(*) as clearance
            from match_goals g join matches m on m.id = g.match_id
           where m.status = 'finished' and m.modality = '2v2'
             and m.finished_at >= v_from and m.finished_at < v_to and g.shot_type = 'clearance'
           group by g.scored_by
        ) c on c.scored_by = s.player_id
       order by s.conceded_avg asc, clearance desc, s.wins desc
       limit 5
    ) q;

  -- 6. Best Doubles Team: parejas con mayor % de victorias juntas
  insert into award_nominees (season_id, category, profile_id, partner_profile_id, merit_rank, stats_summary)
  select v_season, 'best_doubles_team', q.p1, q.p2, row_number() over (order by q.win_pct desc, q.wins desc, q.played desc), q.stats
    from (
      select a.player_id as p1, b.player_id as p2,
             count(*) as played, count(*) filter (where a.won) as wins,
             count(*) filter (where a.won)::numeric / count(*) as win_pct,
             jsonb_build_object('played', count(*), 'wins', count(*) filter (where a.won),
                                'win_pct', round(100.0 * count(*) filter (where a.won) / count(*))) as stats
        from _gb_parts a
        join _gb_parts b on b.match_id = a.match_id and b.team = a.team and b.player_id > a.player_id
       where a.modality = '2v2'
       group by a.player_id, b.player_id
       order by win_pct desc, wins desc, played desc
       limit 5
    ) q;

  -- 7. Breakthrough Player: mayor crecimiento de ELO acumulado (positivo) en el año
  insert into award_nominees (season_id, category, profile_id, merit_rank, stats_summary)
  select v_season, 'breakthrough', q.player_id, row_number() over (order by q.growth desc), q.stats
    from (
      select h.player_id, sum(h.change_amount) as growth,
             jsonb_build_object('elo_growth', sum(h.change_amount), 'matches', count(*)) as stats
        from elo_history h
       where h.recorded_at >= v_from and h.recorded_at < v_to
       group by h.player_id
      having sum(h.change_amount) > 0
       order by growth desc
       limit 5
    ) q;

  select count(*) into v_count from award_nominees where season_id = v_season;
  return jsonb_build_object('season_id', v_season, 'year', p_year, 'nominees', v_count);
end;
$$;

-- ---------------------------------------------------------------------
-- 4) cast_award_vote: 1 voto por categoría y alumno (definitivo)
-- ---------------------------------------------------------------------
create or replace function public.cast_award_vote(p_season_id uuid, p_category text, p_nominee_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from award_seasons where id = p_season_id and status = 'voting') then
    raise exception 'voting_closed';
  end if;
  if not exists (select 1 from award_nominees where id = p_nominee_id and season_id = p_season_id and category = p_category) then
    raise exception 'invalid_nominee';
  end if;

  begin
    insert into award_votes (season_id, category, nominee_id, voter_id)
    values (p_season_id, p_category, p_nominee_id, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_voted';
  end;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5) close_and_tally_awards (solo admin): totaliza, proclama y congela
--    Ganador = más votos; empate o 0 votos → mejor rendimiento (merit_rank).
-- ---------------------------------------------------------------------
create or replace function public.close_and_tally_awards(p_season_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_winners integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;

  select status into v_status from award_seasons where id = p_season_id for update;
  if not found then raise exception 'season_not_found'; end if;
  if v_status <> 'voting' then raise exception 'season_already_closed'; end if;

  update award_nominees n
     set votes_count = (select count(*) from award_votes v where v.nominee_id = n.id)
   where n.season_id = p_season_id;

  delete from award_winners where season_id = p_season_id;

  insert into award_winners (season_id, category, winner_profile_id, partner_profile_id,
                             total_votes, vote_share, category_votes, stats_summary)
  select distinct on (n.category)
         p_season_id, n.category, n.profile_id, n.partner_profile_id,
         n.votes_count,
         case when t.total > 0 then round(100.0 * n.votes_count / t.total, 2) else 0 end,
         t.total,
         n.stats_summary
    from award_nominees n
    join (select category, sum(votes_count) as total from award_nominees
           where season_id = p_season_id group by category) t on t.category = n.category
   where n.season_id = p_season_id
   order by n.category, n.votes_count desc, n.merit_rank asc;

  get diagnostics v_winners = row_count;

  update award_seasons set status = 'closed', closed_at = now() where id = p_season_id;

  return jsonb_build_object('season_id', p_season_id, 'winners', v_winners);
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Recuento de participación para el admin (sin revelar a quién votan)
-- ---------------------------------------------------------------------
create or replace function public.award_participation(p_season_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  return jsonb_build_object(
    'voters', (select count(distinct voter_id) from award_votes where season_id = p_season_id),
    'votes', (select count(*) from award_votes where season_id = p_season_id)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 7) La purga de pruebas también borra las ediciones de premios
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
  v_awards  integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_confirm is distinct from 'BORRAR TODO' then raise exception 'confirmation_required'; end if;

  select count(*) into v_matches from matches;
  select count(*) into v_comps from competitions;
  select count(*) into v_awards from award_seasons;

  delete from award_seasons       where true;  -- cascada: nominados, votos, ganadores
  delete from match_goals         where true;
  delete from match_participants  where true;
  delete from elo_history         where true;
  delete from matches             where true;
  delete from competition_entries where true;
  delete from competitions        where true;
  update profiles set elo_singles = 1200, elo_doubles = 1200 where true;

  return jsonb_build_object('matches_deleted', v_matches, 'competitions_deleted', v_comps, 'award_seasons_deleted', v_awards);
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on function public.open_award_season(integer) from public, anon;
grant execute on function public.open_award_season(integer) to authenticated;
revoke all on function public.close_and_tally_awards(uuid) from public, anon;
grant execute on function public.close_and_tally_awards(uuid) to authenticated;
revoke all on function public.cast_award_vote(uuid, text, uuid) from public, anon;
grant execute on function public.cast_award_vote(uuid, text, uuid) to authenticated;
revoke all on function public.award_participation(uuid) from public, anon;
grant execute on function public.award_participation(uuid) to authenticated;
revoke all on function public.clean_test_data(text) from public, anon;
grant execute on function public.clean_test_data(text) to authenticated;

notify pgrst, 'reload schema';
