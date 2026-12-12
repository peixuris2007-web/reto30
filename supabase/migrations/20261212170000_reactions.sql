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
