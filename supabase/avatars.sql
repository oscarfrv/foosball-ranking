-- Foosball 24-7 · Fase 3 · Avatares de muñeco de futbolito
-- Ejecutar en Supabase > SQL Editor.

-- 1) La línea que pide la fase: columna con valor por defecto
alter table public.profiles add column if not exists avatar text not null default 'garlando-blue';

-- 2) Solo se aceptan las 6 figuras del set
alter table public.profiles drop constraint if exists profiles_avatar_check;
alter table public.profiles add constraint profiles_avatar_check check (
  avatar in ('tornado-gold','tornado-black','tornado-cb-gold','tornado-cb-black','garlando-blue','garlando-red')
);

-- 3) Cambiar SOLO el propio avatar (profiles sigue sin permitir UPDATE directo desde el cliente,
--    así nadie puede tocar su ELO).
create or replace function public.set_my_avatar(p_avatar text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  update profiles set avatar = p_avatar where id = auth.uid();
  if not found then
    raise exception 'profile_not_found';
  end if;
  return p_avatar;
end;
$$;

revoke all on function public.set_my_avatar(text) from public, anon;
grant execute on function public.set_my_avatar(text) to authenticated;

notify pgrst, 'reload schema';
