-- =====================================================================
-- Reto 30 días · esquema de base de datos para Supabase
-- Pega TODO este archivo en Supabase → SQL Editor → New query → Run.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Tablas ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  name        text not null default '',
  goal        text not null default '',
  created_at  timestamptz not null default now()
);

create table if not exists public.challenges (
  id          uuid primary key default gen_random_uuid(),
  title       text not null default 'Reto 30 días',
  start_date  date not null default current_date,
  days        int  not null default 30 check (days between 7 and 365),
  block       int  not null default 7  check (block between 1 and 120),
  code        text not null unique default upper(substr(md5(random()::text), 1, 6)),
  created_by  uuid references auth.users default auth.uid(),
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  challenge_id uuid not null references public.challenges on delete cascade,
  user_id      uuid not null references auth.users on delete cascade,
  seen_at      timestamptz not null default now(),
  joined_at    timestamptz not null default now(),
  primary key (challenge_id, user_id)
);

create table if not exists public.habits (
  id           uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges on delete cascade,
  owner        uuid not null references auth.users on delete cascade default auth.uid(),
  name         text not null,
  kind         text not null default 'num' check (kind in ('num','check')),
  target       numeric not null default 1,
  unit         text not null default '',
  why          text not null default '',
  from_date    date not null default current_date,
  sort         int  not null default 0,
  archived     boolean not null default false,
  created_at   timestamptz not null default now()
);

create table if not exists public.logs (
  challenge_id uuid not null references public.challenges on delete cascade,
  owner        uuid not null references auth.users on delete cascade default auth.uid(),
  day          date not null,
  vals         jsonb not null default '{}'::jsonb,
  note         text not null default '',
  mood         int,
  updated_at   timestamptz not null default now(),
  primary key (challenge_id, owner, day)
);

create table if not exists public.messages (
  id           uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges on delete cascade,
  sender       uuid not null references auth.users on delete cascade default auth.uid(),
  kind         text not null default 'msg' check (kind in ('msg','nudge','proof','done','pin')),
  body         text not null default '',
  habit        text,
  media_path   text,
  media_type   text,
  created_at   timestamptz not null default now()
);
create index if not exists messages_challenge_time on public.messages (challenge_id, created_at desc);

create table if not exists public.reports (
  id           uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges on delete cascade,
  author       uuid not null references auth.users on delete cascade default auth.uid(),
  title        text not null,
  body         text not null,
  created_at   timestamptz not null default now()
);

create table if not exists public.push_subs (
  endpoint    text primary key,
  user_id     uuid not null references auth.users on delete cascade default auth.uid(),
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);

-- ---------- Funciones de ayuda ----------
create or replace function public.is_member(c uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from members where challenge_id = c and user_id = auth.uid());
$$;

create or replace function public.shares_challenge(u uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select u = auth.uid() or exists (
    select 1 from members a join members b on a.challenge_id = b.challenge_id
    where a.user_id = auth.uid() and b.user_id = u);
$$;

-- Crea el perfil automáticamente al registrarse
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name) values (new.id, coalesce(new.raw_user_meta_data->>'name', ''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Crear un reto (y entrar en él)
create or replace function public.create_challenge(p_title text, p_start date, p_days int, p_block int)
returns public.challenges language plpgsql security definer set search_path = public as $$
declare c challenges;
begin
  if auth.uid() is null then raise exception 'Tienes que iniciar sesión'; end if;
  insert into challenges (title, start_date, days, block, created_by)
  values (coalesce(nullif(trim(p_title), ''), 'Reto 30 días'), coalesce(p_start, current_date),
          coalesce(p_days, 30), coalesce(p_block, 7), auth.uid())
  returning * into c;
  insert into members (challenge_id, user_id) values (c.id, auth.uid());
  return c;
end $$;

-- Unirse a un reto con su código
create or replace function public.join_challenge(p_code text)
returns public.challenges language plpgsql security definer set search_path = public as $$
declare c challenges;
begin
  if auth.uid() is null then raise exception 'Tienes que iniciar sesión'; end if;
  select * into c from challenges where code = upper(trim(p_code));
  if not found then raise exception 'Ese código no existe'; end if;
  if not exists (select 1 from members where challenge_id = c.id and user_id = auth.uid())
     and (select count(*) from members where challenge_id = c.id) >= 10 then
    raise exception 'Este reto está lleno';
  end if;
  insert into members (challenge_id, user_id) values (c.id, auth.uid()) on conflict do nothing;
  return c;
end $$;

-- ---------- Seguridad (RLS) ----------
alter table public.profiles   enable row level security;
alter table public.challenges enable row level security;
alter table public.members    enable row level security;
alter table public.habits     enable row level security;
alter table public.logs       enable row level security;
alter table public.messages   enable row level security;
alter table public.reports    enable row level security;
alter table public.push_subs  enable row level security;

create policy "ver perfiles del reto" on public.profiles for select to authenticated using (public.shares_challenge(id));
create policy "crear mi perfil"      on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "editar mi perfil"     on public.profiles for update to authenticated using (id = auth.uid());

create policy "ver mis retos"     on public.challenges for select to authenticated using (public.is_member(id));
create policy "editar mis retos"  on public.challenges for update to authenticated using (public.is_member(id));

create policy "ver miembros"       on public.members for select to authenticated using (public.is_member(challenge_id));
create policy "actualizar lo mío"  on public.members for update to authenticated using (user_id = auth.uid());
create policy "salir del reto"     on public.members for delete to authenticated using (user_id = auth.uid());

create policy "ver hábitos"   on public.habits for select to authenticated using (public.is_member(challenge_id));
create policy "crear hábito"  on public.habits for insert to authenticated with check (owner = auth.uid() and public.is_member(challenge_id));
create policy "editar hábito" on public.habits for update to authenticated using (owner = auth.uid());
create policy "borrar hábito" on public.habits for delete to authenticated using (owner = auth.uid());

create policy "ver registros"    on public.logs for select to authenticated using (public.is_member(challenge_id));
create policy "crear registro"   on public.logs for insert to authenticated with check (owner = auth.uid() and public.is_member(challenge_id));
create policy "editar registro"  on public.logs for update to authenticated using (owner = auth.uid());

create policy "ver mensajes"     on public.messages for select to authenticated using (public.is_member(challenge_id));
create policy "enviar mensaje"   on public.messages for insert to authenticated with check (sender = auth.uid() and public.is_member(challenge_id));
create policy "borrar mensaje"   on public.messages for delete to authenticated using (sender = auth.uid());

create policy "ver informes"     on public.reports for select to authenticated using (public.is_member(challenge_id));
create policy "guardar informe"  on public.reports for insert to authenticated with check (author = auth.uid() and public.is_member(challenge_id));
create policy "borrar informe"   on public.reports for delete to authenticated using (author = auth.uid());

create policy "mis suscripciones" on public.push_subs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- Tiempo real ----------
alter publication supabase_realtime add table
  public.profiles, public.challenges, public.members, public.habits,
  public.logs, public.messages, public.reports;

-- ---------- Fotos y vídeos (Storage) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 52428800)
on conflict (id) do nothing;

-- Ruta de cada archivo: <id del reto>/<id del usuario>/<archivo>
create policy "ver media del reto" on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "subir mi media" on storage.objects for insert to authenticated
  with check (bucket_id = 'media'
              and public.is_member(((storage.foldername(name))[1])::uuid)
              and (storage.foldername(name))[2] = auth.uid()::text);
create policy "borrar mi media" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[2] = auth.uid()::text);

-- ---------- Permisos para la API (hacen falta en proyectos sin permisos automáticos) ----------
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on
  public.profiles, public.challenges, public.members, public.habits,
  public.logs, public.messages, public.reports, public.push_subs
  to authenticated, service_role;

-- ---------- Reacciones del chat (añadido el 12-12) ----------
create table if not exists public.reactions (
  id           uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges on delete cascade,
  message_id   uuid not null references public.messages on delete cascade,
  user_id      uuid not null references auth.users on delete cascade default auth.uid(),
  emoji        text not null check (char_length(emoji) between 1 and 16),
  created_at   timestamptz not null default now(),
  unique (message_id, user_id)
);
create index if not exists reactions_challenge on public.reactions (challenge_id);

alter table public.reactions enable row level security;
drop policy if exists "ver reacciones" on public.reactions;
drop policy if exists "reaccionar" on public.reactions;
drop policy if exists "cambiar reacción" on public.reactions;
drop policy if exists "quitar reacción" on public.reactions;
create policy "ver reacciones" on public.reactions for select to authenticated using (public.is_member(challenge_id));
create policy "reaccionar" on public.reactions for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(challenge_id)
              and exists (select 1 from public.messages m where m.id = message_id and m.challenge_id = reactions.challenge_id));
create policy "cambiar reacción" on public.reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_member(challenge_id));
create policy "quitar reacción" on public.reactions for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.reactions to authenticated, service_role;

do $$ begin
  alter publication supabase_realtime add table public.reactions;
exception when duplicate_object then null; end $$;

-- ===== semana (12-12) =====
alter table public.habits add column if not exists days smallint[];  -- 0 = lunes … 6 = domingo; vacío = todos los días
alter table public.habits add column if not exists at text;          -- hora opcional, 'HH:MM'

create table if not exists public.blocks (
  id           uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges on delete cascade,
  owner        uuid not null references auth.users on delete cascade default auth.uid(),
  habit_id     uuid references public.habits on delete cascade,
  title        text not null default '' check (char_length(title) <= 40),
  dow          smallint not null check (dow between 0 and 6),
  start_min    int not null check (start_min between 0 and 1439),
  dur          int not null default 60 check (dur between 15 and 1440),
  color        text not null default '' check (char_length(color) <= 9),
  created_at   timestamptz not null default now()
);
create index if not exists blocks_challenge on public.blocks (challenge_id);

alter table public.blocks enable row level security;
drop policy if exists "ver semana" on public.blocks;
drop policy if exists "poner ladrillo" on public.blocks;
drop policy if exists "mover ladrillo" on public.blocks;
drop policy if exists "quitar ladrillo" on public.blocks;
create policy "ver semana" on public.blocks for select to authenticated using (public.is_member(challenge_id));
create policy "poner ladrillo" on public.blocks for insert to authenticated
  with check (owner = auth.uid() and public.is_member(challenge_id)
              and (habit_id is null or exists (select 1 from public.habits h where h.id = habit_id and h.owner = auth.uid())));
create policy "mover ladrillo" on public.blocks for update to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid() and public.is_member(challenge_id));
create policy "quitar ladrillo" on public.blocks for delete to authenticated using (owner = auth.uid());

grant select, insert, update, delete on public.blocks to authenticated, service_role;

do $$ begin
  alter publication supabase_realtime add table public.blocks;
exception when duplicate_object then null; end $$;

-- Hábitos con «días por semana» (p. ej. gym 5 días): flexibles, sin elegir qué días.
-- Vacío = todos los días. Se puede ejecutar más de una vez.
alter table public.habits add column if not exists per_week smallint;
alter table public.habits drop constraint if exists habits_per_week_check;
alter table public.habits add constraint habits_per_week_check check (per_week is null or per_week between 1 and 7);
-- Los hábitos que tenían días concretos pasan a «N días por semana».
update public.habits set per_week = array_length(days, 1), days = null
  where days is not null and array_length(days, 1) between 1 and 6 and per_week is null;

-- Metas generales (p. ej. seguidores de Instagram): se apunta la cifra del día y se compara con la meta del final.
-- No cuentan para completar el día ni para la racha. Se puede ejecutar más de una vez.
alter table public.habits drop constraint if exists habits_kind_check;
alter table public.habits add constraint habits_kind_check check (kind in ('num','check','goal'));
