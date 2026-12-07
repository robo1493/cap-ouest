-- CapRoute RV v2.54 : 📍 Lieux CapRoute, lieux partagés par la communauté (phase 1).
-- À exécuter UNE FOIS dans Supabase › SQL Editor › New query › Run.
-- Lecture : tout le monde (même sans compte). Ajout : personnes connectées.
-- Modifier / retirer : seulement la personne qui a partagé le lieu.
-- Le courriel n'est jamais exposé : on affiche le pseudonyme choisi.
-- Supprimer son compte efface aussi ses lieux (on delete cascade).

create table if not exists public.lieux (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  pseudo      text not null check (char_length(pseudo) between 2 and 30),
  kind        text not null check (kind in ('libre', 'camping', 'stationnement', 'service', 'autre')),
  name        text not null check (char_length(name) between 2 and 80),
  descr       text not null default '' check (char_length(descr) <= 1000),
  lat         double precision not null check (lat between 14 and 84),
  lng         double precision not null check (lng between -180 and -50),
  big_rig     boolean,
  services    text[] not null default '{}' check (cardinality(services) <= 10),
  price       text not null default '' check (char_length(price) <= 40),
  visited     date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.lieux enable row level security;

drop policy if exists "lieux: lecture publique" on public.lieux;
create policy "lieux: lecture publique" on public.lieux for select using (true);

drop policy if exists "lieux: ajout" on public.lieux;
create policy "lieux: ajout" on public.lieux for insert to authenticated with check (owner = auth.uid());

drop policy if exists "lieux: modifier les siens" on public.lieux;
create policy "lieux: modifier les siens" on public.lieux for update to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists "lieux: retirer les siens" on public.lieux;
create policy "lieux: retirer les siens" on public.lieux for delete to authenticated using (owner = auth.uid());

grant select on public.lieux to anon, authenticated;
grant insert, update, delete on public.lieux to authenticated;

-- Garde-fous : propriétaire et date de création non modifiables, date de mise à jour automatique,
-- au plus 30 nouveaux lieux par personne et par jour (contre les abus).
create or replace function public.lieux_garde()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.owner := auth.uid();
    new.created_at := now();
    if (select count(*) from public.lieux where owner = auth.uid() and created_at > now() - interval '1 day') >= 30 then
      raise exception 'Limite de 30 lieux par jour atteinte';
    end if;
  else
    new.owner := old.owner;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists lieux_garde on public.lieux;
create trigger lieux_garde before insert or update on public.lieux
  for each row execute function public.lieux_garde();
