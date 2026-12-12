-- Semana: qué días y a qué hora toca cada hábito, y los ladrillos del planificador semanal
-- (hábitos colocados en su día y hora, y otras cosas: clases, trabajo…).
-- Pegar en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.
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
