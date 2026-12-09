-- =====================================================================
-- Foosball 24-7 · update_v6.sql
-- Stickers de Victoria · Fix de Torneos · Nuevos tiros · Contraseñas ·
-- DYP de rotación completa (también en Grand Masters)
--
-- Requisitos: update_v2, update_v3 y update_v5 ya ejecutados.
-- Seguro de re-ejecutar. NO borra perfiles, ELO, monedas, partidos ni historial.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) FIX TORNEOS: las tablas `competitions`/`matches` se crearon a mano en
--    la Fase 1 y pueden traer CHECKs propios que rechazan los valores que
--    usa create_tournament ('active', 'waiting', 'scheduled', 'dyp'…).
--    Se reemplazan por CHECKs canónicos (NOT VALID: no revalidan filas viejas).
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select con.conname, rel.relname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace ns on ns.oid = rel.relnamespace
     where ns.nspname = 'public' and con.contype = 'c'
       and (
         (rel.relname = 'competitions' and pg_get_constraintdef(con.oid) ~* '\m(status|format|modality|max_goals)\M')
         or (rel.relname = 'matches' and pg_get_constraintdef(con.oid) ~* '\mstatus\M' and con.conname <> 'matches_confirmation_status_check')
         or (rel.relname = 'match_goals' and pg_get_constraintdef(con.oid) ~* '\mshot_type\M')
       )
  loop
    execute format('alter table public.%I drop constraint %I', r.relname, r.conname);
  end loop;
end;
$$;

alter table public.competitions add constraint competitions_status_check
  check (status in ('active', 'finished', 'cancelled')) not valid;
alter table public.competitions add constraint competitions_format_check
  check (format in ('league', 'knockout', 'dyp')) not valid;
alter table public.competitions add constraint competitions_modality_check
  check (modality in ('1v1', '2v2')) not valid;
alter table public.matches add constraint matches_status_check
  check (status in ('challenge_pending', 'waiting', 'scheduled', 'in_progress', 'pending', 'finished', 'cancelled')) not valid;

-- Nuevos tipos de tiro (se conserva 'normal' solo para el historial ya guardado)
alter table public.match_goals add constraint match_goals_shot_type_check
  check (shot_type in ('snake', 'pull', 'push', 'pin', 'bank', 'clearance', 'own_goal',
                       'pull_kick', 'push_kick', 'five_bar', 'poop', 'normal')) not valid;

-- Columnas que la Fase 1 pudo dejar como NOT NULL y que un partido programado aún no tiene
do $$
declare c text;
begin
  foreach c in array array['score_team_a', 'score_team_b', 'winner_team', 'started_at', 'finished_at', 'team_a_ids', 'team_b_ids'] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'matches' and column_name = c and is_nullable = 'NO') then
      execute format('alter table public.matches alter column %I drop not null', c);
    end if;
  end loop;
end;
$$;

-- Cualquier usuario autenticado puede crear torneos (las funciones ya validan todo)
grant execute on function public.create_tournament(text, text, text, integer, jsonb, jsonb) to authenticated;
grant execute on function public.create_dyp_tournament(text, integer, uuid[]) to authenticated;

-- La política de privacidad de V5 llama a is_gm_member(): también debe poder evaluarse sin sesión
grant execute on function public.is_gm_member(uuid) to anon;

-- ---------------------------------------------------------------------
-- 2) Tipos de tiro en save_finished_match (copia de V5 con la lista nueva)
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
    if v_g_shot not in ('snake','pull','push','pin','bank','clearance','own_goal','pull_kick','push_kick','five_bar','poop','normal') then raise exception 'invalid_shot_type'; end if;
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
-- 3) STICKERS DE VICTORIA (100 monedas c/u, compra estándar del Locker Room)
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists equipped_sticker text;

alter table public.shop_items drop constraint if exists shop_items_item_type_check;
alter table public.shop_items add constraint shop_items_item_type_check
  check (item_type in ('title', 'emote', 'frame', 'sticker'));

insert into public.shop_items (id, item_type, name, description, price, sort_order, meta) values
  ('sticker_hamster_shy',    'sticker', 'Hámster Tímido',    'Celebra con timidez.',           100, 40, '{"img":"assets/stickers/hamster_shy.png"}'),
  ('sticker_hamster_smug',   'sticker', 'Hámster Astuto',    'Sabía que iba a ganar.',         100, 41, '{"img":"assets/stickers/hamster_smug.png"}'),
  ('sticker_hamster_derp',   'sticker', 'Hámster Babeando',  'Victoria sin pensarlo mucho.',   100, 42, '{"img":"assets/stickers/hamster_derp.png"}'),
  ('sticker_hamster_heart',  'sticker', 'Hámster Corazón',   'Gané con amor.',                 100, 43, '{"img":"assets/stickers/hamster_heart.png"}'),
  ('sticker_hamster_laugh',  'sticker', 'Hámster Carcajada', 'Risa de campeón.',               100, 44, '{"img":"assets/stickers/hamster_laugh.png"}'),
  ('sticker_hamster_hug',    'sticker', 'Hámster Ternura',   'Abrazo para el rival.',          100, 45, '{"img":"assets/stickers/hamster_hug.png"}'),
  ('sticker_hamster_saiyan', 'sticker', 'Hámster Saiyajin',  'Poder al máximo.',               100, 46, '{"img":"assets/stickers/hamster_saiyan.png"}')
on conflict (id) do update
  set item_type = excluded.item_type, name = excluded.name, description = excluded.description,
      price = excluded.price, sort_order = excluded.sort_order, meta = excluded.meta, active = true;

-- equip / unequip: antes cualquier tipo desconocido caía en el marco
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
  elsif v_type = 'frame' then update profiles set equipped_frame = p_item_id where id = v_uid;
  elsif v_type = 'sticker' then update profiles set equipped_sticker = p_item_id where id = v_uid;
  else raise exception 'invalid_item_type';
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
  if p_item_type not in ('title', 'emote', 'frame', 'sticker') then raise exception 'invalid_item_type'; end if;
  update user_inventory set equipped = false where profile_id = v_uid and item_type = p_item_type;
  if p_item_type = 'title' then update profiles set equipped_title = null where id = v_uid;
  elsif p_item_type = 'emote' then update profiles set equipped_emote = null where id = v_uid;
  elsif p_item_type = 'frame' then update profiles set equipped_frame = null where id = v_uid;
  else update profiles set equipped_sticker = null where id = v_uid;
  end if;
  return jsonb_build_object('item_type', p_item_type);
end;
$$;

-- ---------------------------------------------------------------------
-- 4) Salón de Récords sin "Más blanqueadas"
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
-- 5) CONTRASEÑAS
--    Las cuentas usan un identificador interno (usuario@foosball.local) que
--    no recibe mensajes, así que la recuperación es asistida por el admin:
--    el jugador la pide con su usuario y el admin le asigna una clave temporal
--    que el jugador debe cambiar al entrar. El cambio de contraseña normal
--    (Ajustes) usa supabase.auth.updateUser y no necesita nada de esto.
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists must_change_password boolean not null default false;

create table if not exists public.password_reset_requests (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'done', 'dismissed')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id)
);
alter table public.password_reset_requests enable row level security;
drop policy if exists "pwreset_select_admin" on public.password_reset_requests;
create policy "pwreset_select_admin" on public.password_reset_requests for select using (public.is_admin());

-- Se puede llamar sin sesión. Nunca revela si el usuario existe; máximo 1 solicitud por hora.
create or replace function public.request_password_reset(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  select id into v_id from profiles where username = lower(btrim(coalesce(p_username, '')));
  if v_id is not null and not exists (
    select 1 from password_reset_requests
     where profile_id = v_id and status = 'pending' and created_at > now() - interval '1 hour'
  ) then
    insert into password_reset_requests (profile_id) values (v_id);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.admin_set_temp_password(p_user_id uuid, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'weak_password'; end if;
  if not exists (select 1 from profiles where id = p_user_id) then raise exception 'unknown_player'; end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_user_id;
  update profiles set must_change_password = true where id = p_user_id;
  update password_reset_requests set status = 'done', resolved_at = now(), resolved_by = auth.uid()
   where profile_id = p_user_id and status = 'pending';
  insert into match_audit_log (match_id, action, actor_id, payload)
  values (null, 'admin_temp_password', auth.uid(), jsonb_build_object('user_id', p_user_id));
  return jsonb_build_object('user_id', p_user_id, 'must_change_password', true);
end;
$$;

create or replace function public.admin_dismiss_password_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  update password_reset_requests set status = 'dismissed', resolved_at = now(), resolved_by = auth.uid()
   where id = p_request_id;
end;
$$;

-- El jugador ya puso su propia contraseña
create or replace function public.clear_must_change_password()
returns void
language sql
security definer
set search_path = public
as $$ update profiles set must_change_password = false where id = auth.uid(); $$;

-- ---------------------------------------------------------------------
-- 6) DYP DE ROTACIÓN COMPLETA (Monster DYP)
--    · create_dyp_rotation: guarda TODO el calendario de una vez; el servidor
--      exige que cada pareja posible de inscritos sea compañera al menos una vez.
--    · finish_dyp_tournament: bloqueado mientras queden partidos pendientes;
--      con empate total en el 1.º pide desempate directo.
--    · Al confirmarse el último partido, el campeón se corona solo.
-- ---------------------------------------------------------------------
create or replace function public.create_dyp_rotation(p_competition_id uuid, p_rounds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_comp    competitions;
  v_players uuid[];
  v_round   jsonb;
  v_m       jsonb;
  v_a       uuid[];
  v_b       uuid[];
  v_r       integer := 0;
  v_slot    integer;
  v_inround uuid[];
  v_pairs   text[] := '{}';
  v_total   integer := 0;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_comp from competitions where id = p_competition_id for update;
  if not found then raise exception 'competition_not_found'; end if;
  if v_comp.format <> 'dyp' then raise exception 'not_dyp'; end if;
  if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;
  if v_comp.created_by is distinct from v_uid and not is_admin() then raise exception 'not_organizer'; end if;
  if exists (select 1 from matches where competition_id = v_comp.id) then raise exception 'rotation_exists'; end if;
  if jsonb_typeof(p_rounds) <> 'array' or jsonb_array_length(p_rounds) < 1 then raise exception 'invalid_round'; end if;

  select array_agg(x) into v_players from competition_entries ce, unnest(ce.player_ids) x where ce.competition_id = v_comp.id;

  for v_round in select value from jsonb_array_elements(p_rounds) loop
    v_inround := '{}';
    for v_m in select value from jsonb_array_elements(v_round) loop
      select array_agg(x::uuid order by x::uuid) into v_a from jsonb_array_elements_text(v_m -> 'a') x;
      select array_agg(x::uuid order by x::uuid) into v_b from jsonb_array_elements_text(v_m -> 'b') x;
      if coalesce(array_length(v_a, 1), 0) <> 2 or coalesce(array_length(v_b, 1), 0) <> 2 then raise exception 'invalid_round'; end if;
      if exists (select 1 from unnest(v_a || v_b) x where not x = any(v_players)) then raise exception 'player_not_registered'; end if;
      v_inround := v_inround || v_a || v_b;
      v_pairs := v_pairs || (v_a[1]::text || ':' || v_a[2]::text) || (v_b[1]::text || ':' || v_b[2]::text);
    end loop;
    if (select count(distinct x) from unnest(v_inround) x) <> coalesce(array_length(v_inround, 1), 0) then raise exception 'duplicate_player'; end if;
  end loop;

  -- Cobertura completa: cada pareja posible juega junta al menos una vez
  if exists (
    select 1 from unnest(v_players) p1, unnest(v_players) p2
     where p1 < p2 and not ((p1::text || ':' || p2::text) = any(v_pairs))
  ) then raise exception 'rotation_incomplete_schedule'; end if;

  for v_round in select value from jsonb_array_elements(p_rounds) loop
    v_r := v_r + 1;
    v_slot := 0;
    for v_m in select value from jsonb_array_elements(v_round) loop
      select array_agg(x::uuid) into v_a from jsonb_array_elements_text(v_m -> 'a') x;
      select array_agg(x::uuid) into v_b from jsonb_array_elements_text(v_m -> 'b') x;
      insert into matches (competition_id, modality, status, round, bracket_slot, team_a_ids, team_b_ids, is_dyp, created_by, confirmation_status)
      values (v_comp.id, '2v2', 'scheduled', v_r, v_slot, v_a, v_b, true, v_uid, null);
      v_slot := v_slot + 1;
      v_total := v_total + 1;
    end loop;
  end loop;
  return jsonb_build_object('rounds', v_r, 'matches', v_total);
end;
$$;

-- Clasificación y coronación (interna). Devuelve 'finished', 'pending' o 'tiebreak'.
create or replace function public._dyp_try_finish(p_competition_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r       record;
  v_first record;
  v_second record;
  v_i     integer := 0;
  v_entry uuid;
begin
  if exists (select 1 from matches where competition_id = p_competition_id and status in ('scheduled', 'pending', 'waiting', 'in_progress')) then
    return jsonb_build_object('state', 'pending');
  end if;

  for r in
    with res as (
      select unnest(team_a_ids) as pid, score_team_a as gf, score_team_b as gc, (winner_team = 'A')::int as w
        from matches where competition_id = p_competition_id and status = 'finished'
      union all
      select unnest(team_b_ids), score_team_b, score_team_a, (winner_team = 'B')::int
        from matches where competition_id = p_competition_id and status = 'finished'
    )
    select pid, sum(w) * 3 as pts, sum(gf) - sum(gc) as gd, sum(gf) as gf
      from res group by pid
     order by 2 desc, 3 desc, 4 desc
     limit 2
  loop
    v_i := v_i + 1;
    if v_i = 1 then v_first := r; else v_second := r; end if;
  end loop;
  if v_i = 0 then return jsonb_build_object('state', 'pending'); end if;

  -- Empate total en el primer lugar (puntos, diferencia y goles) → desempate directo
  if v_i = 2 and v_first.pts = v_second.pts and v_first.gd = v_second.gd and v_first.gf = v_second.gf then
    return jsonb_build_object('state', 'tiebreak', 'players', jsonb_build_array(v_first.pid, v_second.pid));
  end if;

  select id into v_entry from competition_entries
   where competition_id = p_competition_id and v_first.pid = any(player_ids);
  update competitions set status = 'finished', finished_at = now(), champion_entry_id = v_entry where id = p_competition_id;
  return jsonb_build_object('state', 'finished', 'champion_entry_id', v_entry, 'champion_profile_id', v_first.pid);
end;
$$;

create or replace function public.finish_dyp_tournament(p_competition_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_comp competitions;
  v_res  jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_comp from competitions where id = p_competition_id for update;
  if not found then raise exception 'competition_not_found'; end if;
  if v_comp.format <> 'dyp' then raise exception 'not_dyp'; end if;
  if v_comp.status <> 'active' then raise exception 'competition_closed'; end if;
  if v_comp.created_by is distinct from v_uid and not is_admin() then raise exception 'not_organizer'; end if;

  v_res := _dyp_try_finish(p_competition_id);
  if v_res ->> 'state' = 'pending' then raise exception 'rotation_incomplete'; end if;
  if v_res ->> 'state' = 'tiebreak' then raise exception 'tiebreak_required'; end if;
  return v_res;
end;
$$;

-- confirm_match V6 = V5 + coronación automática del Monster DYP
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
    -- Monster DYP: al confirmarse el último partido de la rotación se corona al campeón
    if v_m.competition_id is not null and exists (select 1 from competitions where id = v_m.competition_id and format = 'dyp' and status = 'active') then
      v_post := v_post || jsonb_build_object('dyp', _dyp_try_finish(v_m.competition_id));
    end if;
  end if;

  insert into match_audit_log (match_id, competition_id, action, actor_id, payload)
  values (p_match_id, v_m.competition_id, 'confirmed', v_uid,
          jsonb_build_object('by_admin', v_admin and v_my_team is null, 'grand_masters', v_m.is_grand_masters));

  return v_res || jsonb_build_object('post', v_post);
end;
$$;

-- ---------------------------------------------------------------------
-- 7) Grand Masters admite DYP (bajo la regla de rotación completa)
-- ---------------------------------------------------------------------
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
    -- V6: el DYP se permite en GM (rotación completa); el cooldown aplica por duplas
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

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on function public._dyp_try_finish(uuid) from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'equip_item(text)', 'unequip_item(text)', 'refresh_club_records()',
    'admin_set_temp_password(uuid, text)', 'admin_dismiss_password_request(uuid)', 'clear_must_change_password()',
    'create_dyp_rotation(uuid, jsonb)', 'finish_dyp_tournament(uuid)', 'confirm_match(uuid)',
    'create_match_challenge(text, uuid[], uuid[], text, integer, boolean, integer, boolean)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
-- La solicitud de recuperación se hace sin sesión (pantalla de inicio)
grant execute on function public.request_password_reset(text) to anon, authenticated;

select public.refresh_club_records();
notify pgrst, 'reload schema';
