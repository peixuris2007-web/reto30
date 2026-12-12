-- Mural de logros: los logros se guardan como mensajes de tipo 'pin'
-- (así reutilizan fotos, reacciones, tiempo real y avisos).
-- Pegar en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('msg','nudge','proof','done','pin'));
