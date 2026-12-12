-- TODO LO PENDIENTE EN UN SOLO PASO (12 de diciembre): reacciones, mural y semana.
-- Pegar entero en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.

-- ===== 20261212170000_reactions =====
-- Reacciones con emoji a los mensajes del chat (una por persona y mensaje).
-- Pegar en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.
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

-- ===== 20261212180000_mural =====
-- Mural de logros: los logros se guardan como mensajes de tipo 'pin'
-- (así reutilizan fotos, reacciones, tiempo real y avisos).
-- Pegar en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('msg','nudge','proof','done','pin'));

-- ===== 20261212190000_semana =====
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
