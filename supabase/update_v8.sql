-- =====================================================================
-- FOOSLEAGUE · update_v8.sql
-- Gala semestral Golden Ball (Top 3 · 5-3-1 pts) · Duplas con invitado ·
-- Vitrina permanente de trofeos · Notificación detallada de apuestas
--
-- Requisitos: golden_ball.sql y update_v2, v3, v5, v6, v7 ya ejecutados.
-- Seguro de re-ejecutar. No borra perfiles, ELO, monedas, partidos, galas
-- anteriores ni votos (los votos del formato viejo quedan archivados en
-- award_votes_legacy).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Ediciones semestrales
-- ---------------------------------------------------------------------
-- 'Ene-Jul' = enero a julio · 'Ago-Dic' = agosto a diciembre (hora de México)
create or replace function public._season_label(p_at timestamptz)
returns text
language sql
stable
as $$
  select case when extract(month from p_at at time zone 'America/Mexico_City') <= 7 then 'Ene-Jul ' else 'Ago-Dic ' end
         || extract(year from p_at at time zone 'America/Mexico_City')::int;
$$;

alter table public.award_seasons add column if not exists period_term  text;
alter table public.award_seasons add column if not exists season_label text;
alter table public.award_seasons drop constraint if exists award_seasons_year_key;
alter table public.award_seasons drop constraint if exists award_seasons_status_check;
alter table public.award_seasons drop constraint if exists award_seasons_year_check;
alter table public.award_seasons drop constraint if exists award_seasons_period_term_check;

-- Galas anuales anteriores: se conservan como 'Anual' (no chocan con los semestres).
-- Si había una votación vieja abierta, vuelve a preparación con el formato nuevo.
update public.award_seasons
   set period_term = 'Anual', season_label = 'Anual ' || year
 where period_term is null and status = 'closed';
update public.award_seasons
   set status = 'setup',
       period_term  = split_part(public._season_label(opened_at), ' ', 1),
       season_label = split_part(public._season_label(opened_at), ' ', 1) || ' ' || year
 where period_term is null;

alter table public.award_seasons alter column period_term  set not null;
alter table public.award_seasons alter column season_label set not null;
alter table public.award_seasons alter column status set default 'setup';
alter table public.award_seasons add constraint award_seasons_status_check check (status in ('setup', 'voting', 'closed'));
alter table public.award_seasons add constraint award_seasons_year_check check (year between 2000 and 2100);
-- 'Anual' solo existe en las ediciones anteriores a V8: init_award_season no lo permite
alter table public.award_seasons add constraint award_seasons_period_term_check check (period_term in ('Ene-Jul', 'Ago-Dic', 'Anual'));
create unique index if not exists award_seasons_term_year on public.award_seasons (period_term, year);
-- Solo una gala activa a la vez
create unique index if not exists award_seasons_single_active on public.award_seasons ((true)) where status in ('setup', 'voting');

-- ---------------------------------------------------------------------
-- 2) Nominados: 6 categorías, duplas con compañero externo en texto
-- ---------------------------------------------------------------------
alter table public.award_nominees add column if not exists partner_guest_name      text;
alter table public.award_nominees add column if not exists admin_points_adjustment integer not null default 0;
alter table public.award_nominees add column if not exists total_points            integer not null default 0;
alter table public.award_nominees add column if not exists first_place_votes       integer not null default 0;

alter table public.award_nominees drop constraint if exists award_nominees_category_check;
alter table public.award_nominees drop constraint if exists award_nominees_duo_check;
update public.award_nominees set category = 'golden_boy'  where category = 'golden_rookie';
update public.award_nominees set category = 'rising_star' where category = 'breakthrough';
update public.award_winners  set category = 'golden_boy'  where category = 'golden_rookie';
update public.award_winners  set category = 'rising_star' where category = 'breakthrough';
delete from public.award_nominees n using public.award_seasons s
 where s.id = n.season_id and s.status = 'setup' and n.category = 'best_goalkeeper';

-- NOT VALID: no revalida los nominados de galas antiguas (p. ej. 'best_goalkeeper')
alter table public.award_nominees add constraint award_nominees_category_check
  check (category in ('golden_ball', 'golden_boy', 'best_offensive', 'best_defensive', 'best_doubles_team', 'rising_star')) not valid;
alter table public.award_nominees add constraint award_nominees_duo_check check (
  case when category = 'best_doubles_team'
       then (partner_profile_id is not null) <> (nullif(btrim(partner_guest_name), '') is not null)
            and partner_profile_id is distinct from profile_id
       else partner_profile_id is null and partner_guest_name is null end
) not valid;

drop index if exists public.award_nominees_unique;
create unique index award_nominees_unique on public.award_nominees (
  season_id, category, profile_id,
  coalesce(partner_profile_id, '00000000-0000-0000-0000-000000000000'::uuid),
  lower(coalesce(partner_guest_name, ''))
);

-- El ajuste de puntos del admin NO es público (los puntajes en vivo son secretos)
revoke select on public.award_nominees from anon, authenticated;
grant select (id, season_id, category, profile_id, partner_profile_id, partner_guest_name,
              merit_rank, stats_summary, total_points, first_place_votes)
   on public.award_nominees to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3) Boletas Top 3 (5-3-1). Los votos del formato viejo se archivan.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'award_votes' and column_name = 'nominee_id') then
    alter table public.award_votes rename to award_votes_legacy;
  end if;
end;
$$;

create table if not exists public.award_votes (
  id                uuid primary key default gen_random_uuid(),
  season_id         uuid not null references public.award_seasons(id) on delete cascade,
  category          text not null,
  voter_id          uuid not null references auth.users(id) on delete cascade,
  rank_1_nominee_id uuid not null references public.award_nominees(id) on delete cascade,
  rank_2_nominee_id uuid not null references public.award_nominees(id) on delete cascade,
  rank_3_nominee_id uuid not null references public.award_nominees(id) on delete cascade,
  created_at        timestamptz not null default now(),
  unique (season_id, category, voter_id),
  check (rank_1_nominee_id <> rank_2_nominee_id and rank_1_nominee_id <> rank_3_nominee_id and rank_2_nominee_id <> rank_3_nominee_id)
);
alter table public.award_votes enable row level security;
drop policy if exists "award_votes_select_own" on public.award_votes;
create policy "award_votes_select_own" on public.award_votes for select using (voter_id = auth.uid() or public.is_admin());

alter table public.award_winners add column if not exists partner_guest_name text;
alter table public.award_winners add column if not exists total_points       integer not null default 0;
alter table public.award_winners add column if not exists photo_url          text;

-- Formato anual retirado
drop function if exists public.open_award_season(integer);
drop function if exists public.cast_award_vote(uuid, text, uuid);

-- ---------------------------------------------------------------------
-- 4) Vitrina permanente
-- ---------------------------------------------------------------------
create table if not exists public.player_trophies (
  id                 uuid primary key default gen_random_uuid(),
  profile_id         uuid not null references public.profiles(id) on delete cascade,
  trophy_key         text not null check (trophy_key in (
                       'golden_ball', 'golden_boy', 'best_offensive', 'best_defensive', 'best_doubles_team', 'rising_star',
                       'tourney_league', 'tourney_knockout', 'tourney_dyp', 'tourney_goal_rotation')),
  season_label       text not null,
  title              text not null default '',
  partner_profile_id uuid references public.profiles(id) on delete set null,
  partner_guest_name text,
  season_id          uuid references public.award_seasons(id) on delete cascade,
  competition_id     uuid references public.competitions(id) on delete cascade,
  source_ref         text not null,   -- 'gala:<id>' | 'comp:<id>' | 'rot:<id>' (evita duplicados)
  details            jsonb not null default '{}'::jsonb,
  awarded_at         timestamptz not null default now(),
  unique (profile_id, trophy_key, source_ref)
);
alter table public.player_trophies enable row level security;
drop policy if exists "player_trophies_select" on public.player_trophies;
create policy "player_trophies_select" on public.player_trophies for select using (true);

-- Torneos: al terminar con campeón se entrega la copa (cubre liga, llaves, DYP y
-- temporada). Si un admin anula el resultado y el torneo se reabre, se retira.
create or replace function public._award_tournament_trophies()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_players uuid[];
  v_pid     uuid;
begin
  delete from player_trophies where source_ref = 'comp:' || new.id;
  if new.status <> 'finished' or new.champion_entry_id is null then return new; end if;
  -- Solo perfiles que siguen existiendo: una cuenta borrada no debe impedir cerrar el torneo
  select array_agg(p.id) into v_players from competition_entries e join profiles p on p.id = any(e.player_ids) where e.id = new.champion_entry_id;
  if v_players is null then return new; end if;
  foreach v_pid in array v_players loop
    insert into player_trophies (profile_id, trophy_key, season_label, title, partner_profile_id, competition_id, source_ref, awarded_at)
    values (v_pid,
            case new.format when 'knockout' then 'tourney_knockout' when 'dyp' then 'tourney_dyp' else 'tourney_league' end,
            _season_label(coalesce(new.finished_at, now())), new.name,
            (select x from unnest(v_players) x where x <> v_pid limit 1),
            new.id, 'comp:' || new.id, coalesce(new.finished_at, now()))
    on conflict do nothing;
  end loop;
  return new;
end;
$$;
drop trigger if exists competitions_trophies on public.competitions;
create trigger competitions_trophies
  after update of status, champion_entry_id on public.competitions
  for each row execute function public._award_tournament_trophies();

-- Torneos que ya habían terminado antes de V8
insert into public.player_trophies (profile_id, trophy_key, season_label, title, partner_profile_id, competition_id, source_ref, awarded_at)
select pid,
       case c.format when 'knockout' then 'tourney_knockout' when 'dyp' then 'tourney_dyp' else 'tourney_league' end,
       public._season_label(coalesce(c.finished_at, now())), c.name,
       (select x.id from public.profiles x where x.id = any(e.player_ids) and x.id <> pid limit 1),
       c.id, 'comp:' || c.id, coalesce(c.finished_at, now())
  from public.competitions c
  join public.competition_entries e on e.id = c.champion_entry_id
  cross join lateral unnest(e.player_ids) pid
  join public.profiles p on p.id = pid
 where c.status = 'finished'
on conflict do nothing;

-- Rotación por Gol: el juego vive en el teléfono, así que el servidor repite la
-- partida gol por gol con la regla oficial antes de entregar la copa.
create or replace function public.award_goal_rotation(p_session_id uuid, p_target integer, p_entries jsonb, p_goals jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_n      integer;
  v_size   integer;
  v_all    uuid[];
  v_a      integer := 0;
  v_b      integer := 1;
  v_queue  integer[];
  v_points integer[];
  v_side   text;
  v_sc     integer;
  v_winner integer;
  v_ids    uuid[];
  v_pid    uuid;
  i        integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_session_id is null or p_target not in (5, 7, 10) or jsonb_typeof(p_entries) <> 'array' or jsonb_typeof(p_goals) <> 'array' then
    raise exception 'invalid_rotation';
  end if;
  v_n := jsonb_array_length(p_entries);
  if v_n < 3 or v_n > 64 then raise exception 'invalid_rotation'; end if;
  v_size := jsonb_array_length(p_entries -> 0);
  if v_size not in (1, 2) or exists (select 1 from jsonb_array_elements(p_entries) e where jsonb_array_length(e) <> v_size) then
    raise exception 'invalid_rotation';
  end if;
  select array_agg(x::uuid) into v_all from jsonb_array_elements(p_entries) e, jsonb_array_elements_text(e) x;
  if (select count(distinct x) from unnest(v_all) x) <> v_n * v_size
     or (select count(*) from profiles where id = any(v_all)) <> v_n * v_size then
    raise exception 'invalid_rotation';
  end if;
  -- Tope sano: máximo 5 rotaciones premiadas al día por organizador
  if (select count(distinct source_ref) from player_trophies
       where trophy_key = 'tourney_goal_rotation' and details ->> 'organizer' = v_uid::text
         and awarded_at > now() - interval '1 day') >= 5 then
    raise exception 'rotation_daily_limit';
  end if;

  select array_agg(g) into v_queue from generate_series(2, v_n - 1) g;
  v_points := array_fill(0, array[v_n]);
  for i in 0 .. jsonb_array_length(p_goals) - 1 loop
    if v_winner is not null then raise exception 'invalid_rotation'; end if;
    v_side := p_goals ->> i;
    if v_side = 'A' then v_sc := v_a; elsif v_side = 'B' then v_sc := v_b; else raise exception 'invalid_rotation'; end if;
    v_points[v_sc + 1] := v_points[v_sc + 1] + 1;
    if v_points[v_sc + 1] >= p_target then
      v_winner := v_sc;
    else
      v_queue := v_queue || v_sc;
      if v_side = 'A' then v_a := v_queue[1]; else v_b := v_queue[1]; end if;
      v_queue := v_queue[2:];
    end if;
  end loop;
  if v_winner is null then raise exception 'invalid_rotation'; end if;

  select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(p_entries -> v_winner) x;
  foreach v_pid in array v_ids loop
    insert into player_trophies (profile_id, trophy_key, season_label, title, partner_profile_id, source_ref, details)
    values (v_pid, 'tourney_goal_rotation', _season_label(now()), 'Rotación por Gol',
            (select x from unnest(v_ids) x where x <> v_pid limit 1),
            'rot:' || p_session_id, jsonb_build_object('organizer', v_uid, 'target', p_target, 'entries', v_n))
    on conflict do nothing;
  end loop;
  return jsonb_build_object('winner', to_jsonb(v_ids));
end;
$$;

-- ---------------------------------------------------------------------
-- 5) Gala: funciones del admin
-- ---------------------------------------------------------------------
create or replace function public.init_award_season(p_period_term text, p_year integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_period_term is null or p_period_term not in ('Ene-Jul', 'Ago-Dic') then raise exception 'invalid_term'; end if;
  if p_year is null or p_year not between 2020 and 2100 then raise exception 'invalid_year'; end if;
  if exists (select 1 from award_seasons where status in ('setup', 'voting')) then raise exception 'gala_already_active'; end if;
  if exists (select 1 from award_seasons where period_term = p_period_term and year = p_year) then raise exception 'season_already_exists'; end if;
  insert into award_seasons (period_term, year, season_label, status, opened_by)
  values (p_period_term, p_year, p_period_term || ' ' || p_year, 'setup', auth.uid())
  returning id into v_id;
  return jsonb_build_object('season_id', v_id, 'season_label', p_period_term || ' ' || p_year);
end;
$$;

-- Descartar una gala que aún no se abre a votación (por si se eligió mal el semestre)
create or replace function public.cancel_award_season(p_season_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  delete from award_seasons where id = p_season_id and status = 'setup';
  if not found then raise exception 'season_not_in_setup'; end if;
end;
$$;

create or replace function public.admin_add_nominee(
  p_season_id uuid, p_category text, p_profile_id uuid,
  p_partner_id uuid default null, p_partner_guest_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_guest text := nullif(btrim(coalesce(p_partner_guest_name, '')), '');
  v_p1    uuid := p_profile_id;
  v_p2    uuid := p_partner_id;
  v_id    uuid;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if not exists (select 1 from award_seasons where id = p_season_id and status = 'setup') then raise exception 'season_not_in_setup'; end if;
  if p_category is null or p_category not in ('golden_ball', 'golden_boy', 'best_offensive', 'best_defensive', 'best_doubles_team', 'rising_star') then
    raise exception 'invalid_category';
  end if;
  if not exists (select 1 from profiles where id = p_profile_id) then raise exception 'unknown_player'; end if;

  if p_category = 'best_doubles_team' then
    if (v_p2 is not null) = (v_guest is not null) then raise exception 'duo_needs_one_partner'; end if;
    if length(v_guest) > 60 then raise exception 'guest_name_too_long'; end if;
    if v_p2 is not null then
      if v_p2 = p_profile_id then raise exception 'duo_same_player'; end if;
      if not exists (select 1 from profiles where id = v_p2) then raise exception 'unknown_player'; end if;
      v_p1 := least(p_profile_id, p_partner_id);
      v_p2 := greatest(p_profile_id, p_partner_id);
    end if;
  elsif v_p2 is not null or v_guest is not null then
    raise exception 'partner_not_allowed';
  end if;

  begin
    insert into award_nominees (season_id, category, profile_id, partner_profile_id, partner_guest_name)
    values (p_season_id, p_category, v_p1, v_p2, v_guest)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_nominated';
  end;
  return v_id;
end;
$$;

-- Solo en preparación: quitar a alguien con la votación abierta rompería boletas ya emitidas
create or replace function public.admin_remove_nominee(p_nominee_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  delete from award_nominees n using award_seasons s
   where n.id = p_nominee_id and s.id = n.season_id and s.status = 'setup';
  if not found then raise exception 'season_not_in_setup'; end if;
end;
$$;

create or replace function public.open_award_voting(p_season_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cat text;
  v_n   integer;
  v_min integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  perform 1 from award_seasons where id = p_season_id and status = 'setup' for update;
  if not found then raise exception 'season_not_in_setup'; end if;
  foreach v_cat in array array['golden_ball', 'golden_boy', 'best_offensive', 'best_defensive', 'best_doubles_team', 'rising_star'] loop
    v_min := case when v_cat = 'best_doubles_team' then 3 else 4 end;
    select count(*) into v_n from award_nominees where season_id = p_season_id and category = v_cat;
    if v_n < v_min then raise exception 'not_enough_nominees:%:%:%', v_cat, v_n, v_min; end if;
  end loop;
  update award_seasons set status = 'voting', opened_at = now() where id = p_season_id;
  return jsonb_build_object('season_id', p_season_id, 'status', 'voting');
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Boleta completa y atómica (6 categorías × Top 3)
-- ---------------------------------------------------------------------
create or replace function public.submit_full_award_ballot(p_season_id uuid, p_ballot jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_cat  text;
  v_list jsonb;
  v_ids  uuid[];
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  -- for share: si el admin cierra en este instante, una de las dos operaciones espera
  perform 1 from award_seasons where id = p_season_id and status = 'voting' for share;
  if not found then raise exception 'voting_closed'; end if;
  if exists (select 1 from award_votes where season_id = p_season_id and voter_id = v_uid) then raise exception 'already_voted'; end if;
  if p_ballot is null or jsonb_typeof(p_ballot) <> 'object' then raise exception 'incomplete_ballot_all_categories_required'; end if;

  foreach v_cat in array array['golden_ball', 'golden_boy', 'best_offensive', 'best_defensive', 'best_doubles_team', 'rising_star'] loop
    v_list := p_ballot -> v_cat;
    if v_list is null or jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) <> 3
       or exists (select 1 from jsonb_array_elements(v_list) e where jsonb_typeof(e) <> 'string') then
      raise exception 'incomplete_ballot_all_categories_required';
    end if;
    select array_agg(x::uuid order by ord) into v_ids from jsonb_array_elements_text(v_list) with ordinality t(x, ord);
    if (select count(distinct x) from unnest(v_ids) x) <> 3 then raise exception 'incomplete_ballot_all_categories_required'; end if;
    if (select count(*) from award_nominees where id = any(v_ids) and season_id = p_season_id and category = v_cat) <> 3 then
      raise exception 'invalid_nominee';
    end if;
    -- Anti-autovoto: en las individuales nadie se elige a sí mismo (en duplas sí se permite)
    if v_cat <> 'best_doubles_team' and exists (select 1 from award_nominees where id = any(v_ids) and profile_id = v_uid) then
      raise exception 'self_vote_not_allowed';
    end if;
    insert into award_votes (season_id, category, voter_id, rank_1_nominee_id, rank_2_nominee_id, rank_3_nominee_id)
    values (p_season_id, v_cat, v_uid, v_ids[1], v_ids[2], v_ids[3]);
  end loop;
  return jsonb_build_object('ok', true, 'season_id', p_season_id);
exception
  when unique_violation then raise exception 'already_voted';
  when invalid_text_representation then raise exception 'invalid_nominee';
end;
$$;

-- ---------------------------------------------------------------------
-- 7) Escrutinio privado, ajustes y cierre
-- ---------------------------------------------------------------------
create or replace function public._award_tally(p_season_id uuid)
returns table (nominee_id uuid, category text, profile_id uuid, partner_profile_id uuid, partner_guest_name text,
               adjustment integer, r1 integer, r2 integer, r3 integer, points integer)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, n.category, n.profile_id, n.partner_profile_id, n.partner_guest_name, n.admin_points_adjustment,
         v.r1, v.r2, v.r3, 5 * v.r1 + 3 * v.r2 + v.r3 + n.admin_points_adjustment
    from award_nominees n
    cross join lateral (
      select (count(*) filter (where a.rank_1_nominee_id = n.id))::int as r1,
             (count(*) filter (where a.rank_2_nominee_id = n.id))::int as r2,
             (count(*) filter (where a.rank_3_nominee_id = n.id))::int as r3
        from award_votes a where a.season_id = n.season_id and a.category = n.category
    ) v
   where n.season_id = p_season_id;
$$;

create or replace function public.admin_get_live_tally(p_season_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  return jsonb_build_object(
    'nominees', coalesce((select jsonb_agg(to_jsonb(t) order by t.category, t.points desc, t.r1 desc, t.r2 desc) from _award_tally(p_season_id) t), '[]'::jsonb),
    'ballots', coalesce((
      select jsonb_agg(jsonb_build_object('voter_id', b.voter_id, 'created_at', b.created_at, 'picks', b.picks) order by b.created_at desc)
        from (select voter_id, min(created_at) as created_at,
                     jsonb_object_agg(category, jsonb_build_array(rank_1_nominee_id, rank_2_nominee_id, rank_3_nominee_id)) as picks
                from award_votes where season_id = p_season_id group by voter_id) b), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_delete_user_ballot(p_season_id uuid, p_voter_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  perform 1 from award_seasons where id = p_season_id and status = 'voting' for update;
  if not found then raise exception 'voting_closed'; end if;
  delete from award_votes where season_id = p_season_id and voter_id = p_voter_id;
  get diagnostics v_n = row_count;
  insert into match_audit_log (action, actor_id, payload)
  values ('gala_ballot_deleted', auth.uid(), jsonb_build_object('season_id', p_season_id, 'voter_id', p_voter_id));
  return v_n;
end;
$$;

-- Cada ajuste queda en la bitácora (match_audit_log), por si hace falta explicarlo
create or replace function public.admin_adjust_nominee_points(p_nominee_id uuid, p_delta integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_delta is null or abs(p_delta) > 100 then raise exception 'invalid_delta'; end if;
  update award_nominees n set admin_points_adjustment = n.admin_points_adjustment + p_delta
    from award_seasons s
   where n.id = p_nominee_id and s.id = n.season_id and s.status in ('setup', 'voting')
  returning n.admin_points_adjustment into v_new;
  if not found then raise exception 'voting_closed'; end if;
  insert into match_audit_log (action, actor_id, payload)
  values ('gala_points_adjusted', auth.uid(), jsonb_build_object('nominee_id', p_nominee_id, 'delta', p_delta, 'total_adjustment', v_new));
  return v_new;
end;
$$;

create or replace function public.close_and_tally_awards(p_season_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s   award_seasons;
  v_w   award_winners;
  v_pid uuid;
  v_n   integer := 0;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  select * into v_s from award_seasons where id = p_season_id for update;
  if not found then raise exception 'season_not_found'; end if;
  if v_s.status <> 'voting' then raise exception 'season_already_closed'; end if;

  -- Congela los puntos (los votos en vivo ya no cambian)
  update award_nominees n set total_points = greatest(0, t.points), first_place_votes = t.r1
    from _award_tally(p_season_id) t where t.nominee_id = n.id;

  delete from award_winners where season_id = p_season_id;
  -- Ganador: más puntos → más 1.os lugares → más 2.os. Una categoría sin ningún punto queda desierta.
  insert into award_winners (season_id, category, winner_profile_id, partner_profile_id, partner_guest_name,
                             total_points, total_votes, category_votes)
  select distinct on (t.category)
         p_season_id, t.category, t.profile_id, t.partner_profile_id, t.partner_guest_name,
         greatest(0, t.points), t.r1 + t.r2 + t.r3,
         (select count(*) from award_votes a where a.season_id = p_season_id and a.category = t.category)
    from _award_tally(p_season_id) t
   where t.points > 0
   order by t.category, t.points desc, t.r1 desc, t.r2 desc, t.nominee_id;

  update award_seasons set status = 'closed', closed_at = now() where id = p_season_id;

  -- Trofeos permanentes (los dos integrantes registrados de la dupla, o el registrado
  -- con el nombre de su compañero externo)
  for v_w in select * from award_winners where season_id = p_season_id loop
    v_n := v_n + 1;
    foreach v_pid in array array_remove(array[v_w.winner_profile_id, v_w.partner_profile_id], null) loop
      insert into player_trophies (profile_id, trophy_key, season_label, title, partner_profile_id, partner_guest_name, season_id, source_ref, details)
      values (v_pid, v_w.category, v_s.season_label, 'Gala Golden Ball',
              case when v_pid = v_w.winner_profile_id then v_w.partner_profile_id else v_w.winner_profile_id end,
              v_w.partner_guest_name, p_season_id, 'gala:' || p_season_id, jsonb_build_object('points', v_w.total_points))
      on conflict do nothing;
    end loop;
  end loop;
  return jsonb_build_object('season_id', p_season_id, 'season_label', v_s.season_label, 'winners', v_n);
end;
$$;

-- Foto del campeón VIGENTE (última gala cerrada). Solo el ganador o su pareja registrada,
-- y solo con una foto subida a su propia carpeta de Storage.
create or replace function public.set_award_winner_photo(p_winner_id uuid, p_photo_url text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_url text := nullif(btrim(coalesce(p_photo_url, '')), '');
  v_w   award_winners;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_w from award_winners where id = p_winner_id for update;
  if not found then raise exception 'winner_not_found'; end if;
  if v_uid <> v_w.winner_profile_id and v_uid is distinct from v_w.partner_profile_id then raise exception 'not_the_winner'; end if;
  if v_w.season_id <> (select id from award_seasons where status = 'closed' order by closed_at desc nulls last limit 1) then
    raise exception 'not_reigning';
  end if;
  if v_url is not null and v_url !~ ('^https://[^/]+/storage/v1/object/public/avatars/' || v_uid || '/[A-Za-z0-9_./-]+$') then
    raise exception 'invalid_photo';
  end if;
  update award_winners set photo_url = v_url where id = p_winner_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 8) APUESTAS: saldo inicial, resultado y notificación
-- ---------------------------------------------------------------------
alter table public.spectator_bets add column if not exists initial_coins   integer;
alter table public.spectator_bets add column if not exists payout_coins    integer;
alter table public.spectator_bets add column if not exists net_coins       integer;
alter table public.spectator_bets add column if not exists final_coins     integer;
alter table public.spectator_bets add column if not exists result_notified boolean not null default false;

-- Apuestas directas de reto: una fila por jugador
create table if not exists public.match_wagers (
  id              uuid primary key default gen_random_uuid(),
  match_id        uuid not null,
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  amount          integer not null,
  status          text not null default 'open' check (status in ('open', 'won', 'lost', 'refunded')),
  initial_coins   integer,
  payout_coins    integer,
  net_coins       integer,
  final_coins     integer,
  result_notified boolean not null default false,
  created_at      timestamptz not null default now(),
  settled_at      timestamptz,
  unique (match_id, profile_id)
);
alter table public.match_wagers enable row level security;
drop policy if exists "match_wagers_select_own" on public.match_wagers;
create policy "match_wagers_select_own" on public.match_wagers for select using (profile_id = auth.uid() or public.is_admin());

-- Las apuestas de reto ya pasan todas por coin_ledger (escrow, pago y devolución):
-- este trigger las sigue sin tocar las funciones de retos, confirmación ni forfeit.
create or replace function public._wager_ledger_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_coins integer;
  v_m     matches;
begin
  if tg_op = 'UPDATE' then
    -- submit_challenge_result mueve el reto a un partido nuevo
    update match_wagers set match_id = new.match_id where match_id = old.match_id and profile_id = new.profile_id;
    return new;
  end if;

  select coins into v_coins from profiles where id = new.profile_id;
  if new.reason = 'wager_escrow' then
    insert into match_wagers (match_id, profile_id, amount, initial_coins)
    values (new.match_id, new.profile_id, -new.amount, v_coins - new.amount) -- amount es negativo: saldo antes de apostar
    on conflict (match_id, profile_id) do nothing;
  elsif new.reason = 'wager_refund' then
    update match_wagers set status = 'refunded', payout_coins = new.amount, net_coins = 0, final_coins = v_coins, settled_at = now()
     where match_id = new.match_id and profile_id = new.profile_id and status = 'open';
  else -- wager_won: liquida al ganador y, con el primero, a los perdedores
    update match_wagers set status = 'won', payout_coins = new.amount, net_coins = new.amount - amount, final_coins = v_coins, settled_at = now()
     where match_id = new.match_id and profile_id = new.profile_id and status = 'open';
    select * into v_m from matches where id = new.match_id;
    update match_wagers w
       set status = 'lost', payout_coins = 0, net_coins = -w.amount, final_coins = p.coins, settled_at = now()
      from profiles p
     where w.match_id = new.match_id and w.status = 'open' and p.id = w.profile_id
       and w.profile_id = any(case when v_m.winner_team = 'A' then v_m.team_b_ids else v_m.team_a_ids end);
  end if;
  return new;
end;
$$;
drop trigger if exists coin_ledger_wagers_ins on public.coin_ledger;
create trigger coin_ledger_wagers_ins after insert on public.coin_ledger
  for each row when (new.reason in ('wager_escrow', 'wager_won', 'wager_refund') and new.match_id is not null)
  execute function public._wager_ledger_sync();
drop trigger if exists coin_ledger_wagers_upd on public.coin_ledger;
create trigger coin_ledger_wagers_upd after update of match_id on public.coin_ledger
  for each row when (new.reason = 'wager_escrow' and new.match_id is distinct from old.match_id)
  execute function public._wager_ledger_sync();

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

  update profiles set coins = coins - p_amount where id = v_uid;
  insert into spectator_bets (match_id, bettor_id, team, amount, initial_coins)
  values (p_match_id, v_uid, p_team, p_amount, v_coins);
  insert into coin_ledger (profile_id, amount, reason, match_id, details)
  values (v_uid, -p_amount, 'spectator_bet', p_match_id, jsonb_build_object('team', p_team));
  return jsonb_build_object('coins', v_coins - p_amount, 'initial_coins', v_coins);
end;
$$;

create or replace function public.settle_spectator_bets(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m       matches;
  v_pool    integer;
  v_win_tot integer;
  v_bettors integer;
  v_refund  boolean;
  r         record;
  v_status  text;
  v_pay     integer;  -- lo que se abona
  v_extra   integer;  -- penalización adicional (apostador solitario)
  v_bonus   integer;
  v_coins   integer;
  v_settled integer := 0;
begin
  select * into v_m from matches where id = p_match_id;
  if not found then return jsonb_build_object('settled', 0); end if;

  v_refund := v_m.status = 'cancelled' or v_m.confirmation_status is not distinct from 'rejected';
  if not v_refund and (v_m.status <> 'finished' or v_m.winner_team is null) then
    return jsonb_build_object('settled', 0); -- aún en juego o pendiente de confirmación
  end if;

  select count(*) into v_bettors from spectator_bets where match_id = p_match_id;
  select coalesce(sum(amount), 0), coalesce(sum(amount) filter (where team = v_m.winner_team), 0)
    into v_pool, v_win_tot
    from spectator_bets where match_id = p_match_id and status = 'open';

  for r in select * from spectator_bets where match_id = p_match_id and status = 'open' order by bettor_id for update loop
    select coins into v_coins from profiles where id = r.bettor_id for update;
    v_extra := 0;
    v_bonus := 0;
    if v_refund then
      v_status := 'refunded'; v_pay := r.amount;
    elsif v_bettors = 1 then
      -- Apostador solitario: ±30 (el saldo nunca baja de 0)
      if r.team = v_m.winner_team then
        v_status := 'won'; v_bonus := 30; v_pay := r.amount + v_bonus;
      else
        v_status := 'lost'; v_pay := 0; v_extra := least(30, v_coins);
      end if;
    elsif v_win_tot = 0 then
      v_status := 'refunded'; v_pay := r.amount; -- nadie acertó: se devuelve
    elsif r.team = v_m.winner_team then
      v_status := 'won'; v_pay := floor(r.amount::numeric * v_pool / v_win_tot)::int;
    else
      v_status := 'lost'; v_pay := 0;
    end if;

    v_coins := v_coins + v_pay - v_extra;
    update profiles set coins = v_coins where id = r.bettor_id;
    update spectator_bets
       set status = v_status, payout = v_pay, settled_at = now(),
           payout_coins = v_pay,
           net_coins = v_pay - r.amount - v_extra,
           final_coins = v_coins,
           initial_coins = coalesce(initial_coins, v_coins - (v_pay - r.amount - v_extra)),
           result_notified = false
     where id = r.id;

    if v_pay > 0 then
      insert into coin_ledger (profile_id, amount, reason, match_id, details)
      values (r.bettor_id, v_pay, case when v_status = 'refunded' then 'spectator_refund' else 'spectator_payout' end, p_match_id,
              jsonb_strip_nulls(jsonb_build_object('team', r.team, 'stake', r.amount, 'solo_bonus', nullif(v_bonus, 0))));
    end if;
    if v_extra > 0 then
      insert into coin_ledger (profile_id, amount, reason, match_id, details)
      values (r.bettor_id, -v_extra, 'spectator_solo_penalty', p_match_id, jsonb_build_object('team', r.team, 'stake', r.amount));
    end if;
    v_settled := v_settled + 1;
  end loop;
  return jsonb_build_object('settled', v_settled, 'pool', v_pool, 'solo', v_bettors = 1, 'refunded', v_refund);
end;
$$;

-- Resultados pendientes de mostrar (grada + apuestas directas de reto)
create or replace function public.my_bet_notifications()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.settled_at), '[]'::jsonb)
    from (
      select * from (
        select b.id, 'grada' as kind, b.match_id, b.status, b.amount, b.initial_coins, b.payout_coins, b.net_coins, b.final_coins, b.settled_at,
               (select count(*) from spectator_bets x where x.match_id = b.match_id) = 1 as solo,
               b.team as pick, m.winner_team, m.team_a_ids, m.team_b_ids
          from spectator_bets b join matches m on m.id = b.match_id
         where b.bettor_id = auth.uid() and b.status <> 'open' and not b.result_notified and b.net_coins is not null
        union all
        select w.id, 'reto', w.match_id, w.status, w.amount, w.initial_coins, w.payout_coins, w.net_coins, w.final_coins, w.settled_at,
               false, case when w.profile_id = any(m.team_a_ids) then 'A' else 'B' end, m.winner_team, m.team_a_ids, m.team_b_ids
          from match_wagers w join matches m on m.id = w.match_id
         where w.profile_id = auth.uid() and w.status <> 'open' and not w.result_notified
      ) u order by u.settled_at limit 10
    ) q;
$$;

create or replace function public.acknowledge_bet_notifications(p_bet_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  update spectator_bets set result_notified = true where id = any(p_bet_ids) and bettor_id = auth.uid();
  update match_wagers   set result_notified = true where id = any(p_bet_ids) and profile_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on function public._award_tally(uuid) from public, anon, authenticated;
revoke all on function public._award_tournament_trophies() from public, anon, authenticated;
revoke all on function public._wager_ledger_sync() from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'init_award_season(text, integer)', 'cancel_award_season(uuid)',
    'admin_add_nominee(uuid, text, uuid, uuid, text)', 'admin_remove_nominee(uuid)', 'open_award_voting(uuid)',
    'submit_full_award_ballot(uuid, jsonb)', 'admin_get_live_tally(uuid)', 'admin_delete_user_ballot(uuid, uuid)',
    'admin_adjust_nominee_points(uuid, integer)', 'close_and_tally_awards(uuid)', 'set_award_winner_photo(uuid, text)',
    'award_goal_rotation(uuid, integer, jsonb, jsonb)',
    'place_spectator_bet(uuid, text, integer)', 'settle_spectator_bets(uuid)',
    'my_bet_notifications()', 'acknowledge_bet_notifications(uuid[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
