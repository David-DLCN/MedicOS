-- =============================================================================
-- MedicOS · columnas editables de doctors y clinics (T-021)
--
-- Limitar columnas editables y `with check` explícito:
--   1. doctors y clinics: el rol de la app (authenticated) solo puede actualizar
--      las columnas que la app escribe (Ajustes y Sitio web). Las llaves y los
--      vínculos (id, user_id, clinic_id, created_at) no se editan desde la app.
--   2. Sin insert ni delete directos en doctors y clinics para anon y
--      authenticated: el alta va por create_my_practice (security definer).
--   3. Trigger en doctors que rechaza cambios a id, user_id y clinic_id, aunque
--      un grant futuro reabra esas columnas (defensa en profundidad).
--   4. La política de update de clinics se recrea con `with check` explícito.
--
-- Las funciones security definer (create_my_practice, book_appointment,
-- doctors_default_slug…) corren como su dueño: los grants por columna no les
-- afectan. Ninguna de ellas actualiza id, user_id ni clinic_id de doctors.
--
-- Si la app empieza a escribir una columna nueva de doctors o clinics, hay que
-- agregarla al grant correspondiente en una migración nueva.
-- No hay tablas nuevas. La lectura (select) no cambia.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1 y 2. Permisos por columna en doctors
-- ---------------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger on public.doctors from anon, authenticated;

grant update (
  -- Ajustes › Perfil (src/features/settings/actions.ts, updateProfile)
  title,
  full_name,
  specialty,
  phone,
  billing_legal_name,
  billing_rfc,
  billing_tax_regime,
  billing_postal_code,
  license_number,
  billing_address,
  -- Ajustes › Sitio web (src/features/settings/website-actions.ts)
  slug,
  bio,
  schedule,
  booking_notice_minutes,
  booking_horizon_days,
  published
) on public.doctors to authenticated;

-- ---------------------------------------------------------------------------
-- 1 y 2. Permisos por columna en clinics
-- ---------------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger on public.clinics from anon, authenticated;

grant update (
  name,       -- Ajustes › Perfil
  city,       -- Ajustes › Perfil
  time_zone,  -- Ajustes › Perfil (se deduce de la ciudad, ADR 001)
  address     -- Ajustes › Sitio web
) on public.clinics to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Llaves y vínculos de doctors no cambian
-- ---------------------------------------------------------------------------
-- Security invoker: solo compara OLD y NEW, no lee tablas. Errores (mensaje):
-- doctor_identity_immutable.
create function public.doctors_lock_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.clinic_id is distinct from old.clinic_id then
    raise exception 'doctor_identity_immutable';
  end if;
  return new;
end;
$$;

revoke all on function public.doctors_lock_identity() from public, anon, authenticated;

create trigger doctors_lock_identity before update on public.doctors
  for each row execute function public.doctors_lock_identity();

-- ---------------------------------------------------------------------------
-- 4. Política de update de clinics con `with check` explícito
-- ---------------------------------------------------------------------------
drop policy "clinic: el médico edita su consultorio" on public.clinics;

create policy "clinic: el médico edita su consultorio" on public.clinics
  for update to authenticated
  using (id = (select clinic_id from public.doctors where user_id = auth.uid()))
  with check (id = (select clinic_id from public.doctors where user_id = auth.uid()));
