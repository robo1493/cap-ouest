-- Cap Ouest : schéma Supabase (à exécuter dans SQL Editor du projet Supabase)
-- Chaque voyage appartient à un utilisateur connecté ; les règles RLS empêchent
-- quiconque d'autre de lire ou modifier ses données.

create table if not exists trips (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null default 'Voyage Ouest',
  start_date  date not null,
  updated_at  timestamptz not null default now()
);

create table if not exists steps (
  id          uuid primary key,
  trip_id     uuid not null references trips(id) on delete cascade,
  position    int  not null,
  name        text not null,
  lat         double precision not null,
  lng         double precision not null,
  type        text not null check (type in ('start', 'b', 'c', 'dest')),
  nights      int  not null default 0 check (nights >= 0),
  updated_at  timestamptz not null default now()
);
create index if not exists steps_trip_idx on steps(trip_id, position);

-- v0.7 : la fifth wheel peut rester sur place à cette étape (null = selon le type d'étape)
alter table steps add column if not exists leave_rig boolean;

-- v0.8 : informations libres par étape (jalons de dates, traversier, note)
alter table steps add column if not exists extra jsonb;

-- v0.7 : « Mes guides », lieux relevés dans les guides de voyage personnels (privés)
create table if not exists places (
  id          text not null,
  owner       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data        jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (owner, id)
);
alter table places enable row level security;
drop policy if exists "places: propriétaire" on places;
create policy "places: propriétaire" on places
  for all using (owner = auth.uid()) with check (owner = auth.uid());

alter table trips enable row level security;
alter table steps enable row level security;

create policy "trips: propriétaire" on trips
  for all using (owner = auth.uid()) with check (owner = auth.uid());

create policy "steps: propriétaire du voyage" on steps
  for all using (exists (select 1 from trips t where t.id = trip_id and t.owner = auth.uid()))
  with check (exists (select 1 from trips t where t.id = trip_id and t.owner = auth.uid()));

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
