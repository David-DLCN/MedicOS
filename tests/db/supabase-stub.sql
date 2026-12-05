-- Stub mínimo de Supabase para probar las migraciones en un Postgres local.
-- Solo lo que las migraciones y la RLS necesitan: roles, auth.users, auth.uid()
-- y los privilegios por defecto que Supabase da a los roles de la API.
-- Sin datos ni llaves reales.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key,
  email text
);

-- Igual que Supabase: el usuario sale del JWT que PostgREST deja en request.jwt.claims.
create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(
    coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Privilegios por defecto de Supabase en el esquema public (para lo que cree el
-- rol que aplica las migraciones): tablas, secuencias y funciones abiertas a los
-- tres roles de la API. La seguridad real la ponen RLS y los revoke de cada migración.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
