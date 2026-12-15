-- Metas generales (p. ej. seguidores de Instagram): se apunta la cifra del día y se compara con la meta del final.
-- No cuentan para completar el día ni para la racha. Se puede ejecutar más de una vez.
alter table public.habits drop constraint if exists habits_kind_check;
alter table public.habits add constraint habits_kind_check check (kind in ('num','check','goal'));
