-- CapRoute RV v2.08 (Loi 25) : un utilisateur connecté peut supprimer son compte et toutes ses données.
-- À exécuter UNE FOIS dans Supabase › SQL Editor (le propriétaire de la fonction, postgres, peut effacer auth.users).
-- places et trips sont effacés aussi par « on delete cascade » ; on les efface d'abord pour être explicite.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Non connecté';
  end if;
  delete from public.places where owner = uid;
  delete from public.trips  where owner = uid;   -- steps : en cascade
  delete from auth.users    where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
