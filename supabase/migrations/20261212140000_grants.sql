-- Permisos base para la API de datos (el proyecto no los da solos a las tablas nuevas).
-- Las políticas RLS siguen decidiendo qué filas puede ver o tocar cada usuario.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on
  public.profiles, public.challenges, public.members, public.habits,
  public.logs, public.messages, public.reports, public.push_subs
  to authenticated, service_role;
