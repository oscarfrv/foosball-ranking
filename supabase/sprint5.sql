-- =====================================================================
-- Foosball 24-7 · Fase 5 · Fotos, Administración y Liga Semestral
-- Ejecutar COMPLETO en Supabase > SQL Editor (idempotente).
-- Requiere haber ejecutado antes: schema.sql, match_engine.sql, avatars.sql, tournaments.sql
--
-- Al final del archivo hay una línea comentada para nombrar al primer ADMIN.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Columnas
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists avatar_url text;

-- 'tournament' = torneo creado por alumnos · 'season' = Liga Semestral oficial (solo admin)
alter table public.competitions add column if not exists kind text not null default 'tournament';
alter table public.competitions drop constraint if exists competitions_kind_check;
alter table public.competitions add constraint competitions_kind_check check (kind in ('tournament', 'season'));

-- ---------------------------------------------------------------------
-- 2) Storage: bucket público 'avatars' (máx. 1 MB, solo imágenes)
--    Lectura pública · cada usuario escribe solo en su carpeta  <user_id>/...
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- 3) Avatares: foto propia y figura (elegir figura quita la foto)
-- ---------------------------------------------------------------------
create or replace function public.set_my_avatar_url(p_url text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  -- Solo se aceptan URLs del propio directorio del bucket público 'avatars'
  if p_url is not null and position(('/storage/v1/object/public/avatars/' || auth.uid()::text || '/') in p_url) = 0 then
    raise exception 'invalid_avatar_url';
  end if;
  update profiles set avatar_url = p_url where id = auth.uid();
  if not found then raise exception 'profile_not_found'; end if;
  return p_url;
end;
$$;

create or replace function public.set_my_avatar(p_avatar text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  update profiles set avatar = p_avatar, avatar_url = null where id = auth.uid();
  if not found then raise exception 'profile_not_found'; end if;
  return p_avatar;
end;
$$;

revoke all on function public.set_my_avatar_url(text) from public, anon;
grant execute on function public.set_my_avatar_url(text) to authenticated;
revoke all on function public.set_my_avatar(text) from public, anon;
grant execute on function public.set_my_avatar(text) to authenticated;

-- ---------------------------------------------------------------------
-- 4) ¿Es admin el usuario actual?
-- ---------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 5) Liga Semestral (solo admin)
--    p_player_ids : TODOS los perfiles, en el orden de semilla usado por el fixture
--    p_fixtures   : [{ "round": 1, "slot": 0, "a": 0, "b": 5 }, ...]  (round-robin)
-- ---------------------------------------------------------------------
create or replace function public.start_season(
  p_name       text,
  p_max_goals  integer,
  p_player_ids uuid[],
  p_fixtures   jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_name      text := btrim(coalesce(p_name, ''));
  v_n         integer := coalesce(array_length(p_player_ids, 1), 0);
  v_comp_id   uuid;
  v_entry_ids uuid[] := '{}';
  v_new_id    uuid;
  v_fix       jsonb;
  i           integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if length(v_name) < 3 or length(v_name) > 60 then raise exception 'invalid_name'; end if;
  if p_max_goals not in (5, 7, 10) then raise exception 'invalid_goal_target'; end if;
  if exists (select 1 from competitions where kind = 'season' and status = 'active') then
    raise exception 'season_already_active';
  end if;

  -- Deben ser exactamente TODOS los perfiles registrados, sin repetir
  if v_n < 3 then raise exception 'invalid_entry_count'; end if;
  if (select count(distinct x) from unnest(p_player_ids) x) <> v_n then raise exception 'duplicate_player'; end if;
  if v_n <> (select count(*) from profiles)
     or (select count(*) from profiles where id = any(p_player_ids)) <> v_n then
    raise exception 'players_mismatch';
  end if;

  -- Round-robin completo: cada pareja de jugadores exactamente una vez
  if jsonb_typeof(p_fixtures) <> 'array' or jsonb_array_length(p_fixtures) <> v_n * (v_n - 1) / 2 then
    raise exception 'invalid_fixtures';
  end if;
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

  insert into competitions (name, format, modality, max_goals, status, created_by, kind)
  values (v_name, 'league', '1v1', p_max_goals, 'active', v_uid, 'season')
  returning id into v_comp_id;

  for i in 1 .. v_n loop
    insert into competition_entries (competition_id, seed, name, player_ids)
    values (v_comp_id, i - 1, null, array[p_player_ids[i]])
    returning id into v_new_id;
    v_entry_ids := v_entry_ids || v_new_id;
  end loop;

  for v_fix in select value from jsonb_array_elements(p_fixtures) loop
    insert into matches (competition_id, modality, status, round, bracket_slot, entry_a, entry_b, created_by)
    values (v_comp_id, '1v1', 'scheduled',
            (v_fix ->> 'round')::int, (v_fix ->> 'slot')::int,
            v_entry_ids[(v_fix ->> 'a')::int + 1], v_entry_ids[(v_fix ->> 'b')::int + 1],
            v_uid);
  end loop;

  return v_comp_id;
end;
$$;

-- Finalizar temporada: corona al campeón (entre quienes jugaron) y archiva lo no disputado
create or replace function public.finish_season(p_competition_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comp     record;
  v_champion uuid;
  v_cancel   integer;
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;

  select * into v_comp from competitions where id = p_competition_id for update;
  if not found then raise exception 'competition_not_found'; end if;
  if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;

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

  update matches set status = 'cancelled'
   where competition_id = v_comp.id and status in ('scheduled', 'waiting');
  get diagnostics v_cancel = row_count;

  update competitions
     set status = 'finished', finished_at = now(), champion_entry_id = v_champion
   where id = v_comp.id;

  return jsonb_build_object('champion_entry_id', v_champion, 'cancelled_matches', v_cancel);
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Avance de torneos: la Liga Semestral NO se cierra sola (solo el admin la finaliza)
-- ---------------------------------------------------------------------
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
    if v_comp.kind = 'season' then
      return jsonb_build_object('advanced', true, 'finished', false);
    end if;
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

-- ---------------------------------------------------------------------
-- 7) rollback_match: anula un partido y revierte el ELO (solo admin)
--    · Amistoso: se borra por completo.
--    · Torneo/Liga: el partido vuelve a 'scheduled' para poder jugarse otra vez.
--    · Llaves: si el ganador ya jugó la siguiente ronda, se bloquea (anular esa primero).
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

  -- Llaves: comprobar antes de tocar nada
  if v_m.competition_id is not null then
    select id, format, status, kind into v_comp_id, v_comp_format, v_comp_status, v_comp_kind
      from competitions where id = v_m.competition_id for update;
    if v_comp_format = 'knockout' then
      select id, status into v_next_id, v_next_status from matches
       where competition_id = v_comp_id and round = v_m.round + 1 and bracket_slot = v_m.bracket_slot / 2
       for update;
      if v_next_status = 'finished' then
        raise exception 'next_round_already_played';
      end if;
    end if;
  end if;

  -- Revertir ELO con el delta exacto que se aplicó
  for r in select player_id, change_amount, modality from elo_history where match_id = p_match_id loop
    if r.modality = '1v1' then
      update profiles set elo_singles = elo_singles - r.change_amount where id = r.player_id;
    else
      update profiles set elo_doubles = elo_doubles - r.change_amount where id = r.player_id;
    end if;
    v_reverted := v_reverted + 1;
  end loop;

  delete from elo_history        where match_id = p_match_id;
  delete from match_goals        where match_id = p_match_id;
  delete from match_participants where match_id = p_match_id;

  if v_m.competition_id is null then
    delete from matches where id = p_match_id;
    return jsonb_build_object('deleted', true, 'players_reverted', v_reverted);
  end if;

  -- Torneo: sacar al ganador de la siguiente llave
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
         started_at = null, finished_at = null
   where id = p_match_id;

  -- Un torneo de alumnos ya cerrado se reabre. Una temporada archivada por el admin no.
  if v_comp_status = 'finished' and v_comp_kind <> 'season' then
    update competitions set status = 'active', champion_entry_id = null, finished_at = null where id = v_comp_id;
  end if;

  return jsonb_build_object('deleted', false, 'reset_to_scheduled', true, 'players_reverted', v_reverted);
end;
$$;

-- ---------------------------------------------------------------------
-- 8) clean_test_data: purga total previa al lanzamiento (solo admin)
--    Borra partidos, goles, historial, torneos y temporadas; ELO vuelve a 1200.
--    Conserva las cuentas y los perfiles (nombre, apodo, figura, foto, rol).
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

  delete from match_goals         where true;
  delete from match_participants  where true;
  delete from elo_history         where true;
  delete from matches             where true;
  delete from competition_entries where true;
  delete from competitions        where true;
  update profiles set elo_singles = 1200, elo_doubles = 1200 where true;

  return jsonb_build_object('matches_deleted', v_matches, 'competitions_deleted', v_comps);
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on function public.start_season(text, integer, uuid[], jsonb) from public, anon;
grant execute on function public.start_season(text, integer, uuid[], jsonb) to authenticated;
revoke all on function public.finish_season(uuid) from public, anon;
grant execute on function public.finish_season(uuid) to authenticated;
revoke all on function public.rollback_match(uuid) from public, anon;
grant execute on function public.rollback_match(uuid) to authenticated;
revoke all on function public.clean_test_data(text) from public, anon;
grant execute on function public.clean_test_data(text) to authenticated;
revoke all on function public.advance_bracket_winner(uuid) from public, anon;
grant execute on function public.advance_bracket_winner(uuid) to authenticated;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- PRIMER ADMIN: quita el "--" y cambia el usuario por el tuyo, luego ejecuta solo esa línea.
-- (Desde la app nadie puede darse el rol: la política de INSERT exige role = 'player'
--  y no existe UPDATE directo sobre profiles.)
-- ---------------------------------------------------------------------
-- update public.profiles set role = 'admin' where username = 'tu_usuario';
