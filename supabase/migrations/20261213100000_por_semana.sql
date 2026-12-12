-- Hábitos con «días por semana» (p. ej. gym 5 días): flexibles, sin elegir qué días.
-- Vacío = todos los días. Se puede ejecutar más de una vez.
alter table public.habits add column if not exists per_week smallint;
alter table public.habits drop constraint if exists habits_per_week_check;
alter table public.habits add constraint habits_per_week_check check (per_week is null or per_week between 1 and 7);
-- Los hábitos que tenían días concretos pasan a «N días por semana».
update public.habits set per_week = array_length(days, 1), days = null
  where days is not null and array_length(days, 1) between 1 and 6 and per_week is null;
