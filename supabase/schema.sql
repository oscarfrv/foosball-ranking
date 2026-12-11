-- Foosball 24-7 · Tabla de perfiles + políticas RLS
-- Ejecutar en Supabase > SQL Editor.
-- Además: Authentication > Providers > Email > desactivar "Confirm email"
-- (los usuarios entran con username, no tienen bandeja de entrada real).

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text not null unique check (username ~ '^[a-z0-9_.]{3,20}$'),
  full_name   text not null,
  nickname    text,
  role        text not null default 'player' check (role in ('player', 'admin')),
  elo_singles integer not null default 1200,
  elo_doubles integer not null default 1200,
  created_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Cualquiera puede ver el ranking (también necesario para comprobar si un username está libre)
drop policy if exists "profiles_select_public" on public.profiles;
create policy "profiles_select_public" on public.profiles
  for select using (true);

-- Cada usuario crea solo su propio perfil, siempre como player con ELO inicial
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (
    auth.uid() = id and role = 'player' and elo_singles = 1200 and elo_doubles = 1200
  );

-- Nadie modifica su ELO ni su rol desde el cliente: los UPDATE quedan para el backend/admin.
