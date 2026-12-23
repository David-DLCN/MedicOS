-- Datos ficticios extra para la punta a punta en vivo (se cargan sobre tests/db/seed.sql).
-- Solo para la base temporal de scripts/live-stack.mjs.

-- Rol con el que entra la API local (como en Supabase): sin privilegios propios, cambia a anon o
-- authenticated según el token. Entra solo por el socket local de la base temporal.
create role authenticator login noinherit;
grant anon, authenticated to authenticator;

-- Médicos de prueba publicados: atienden todos los días, para que siempre haya horarios.
update public.doctors
set schedule = (
  select jsonb_object_agg(dia::text, '[["09:00","14:00"],["16:00","19:00"]]'::jsonb)
  from generate_series(0, 6) as dia
)
where published;
