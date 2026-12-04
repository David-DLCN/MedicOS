-- =============================================================================
-- MedicOS · zona horaria IANA por consultorio (ADR 001, T-001.1)
--
-- clinics.time_zone ya existe (20261201000000_online_booking.sql) y
-- book_appointment ya la usa con "at time zone". Esta migración:
--   1. Comprueba que este Postgres conoce todas las zonas permitidas.
--   2. Limita la columna a las 12 zonas IANA de México del ADR 001.
--   3. Devuelve la zona en las funciones públicas (public_doctor, booking_view,
--      self_invoice_context) para que la app muestre los horarios en la hora
--      del consultorio.
--   4. create_my_practice recibe la zona (deducida de la ciudad en el servidor).
--
-- La lista de zonas aparece tres veces en este archivo (comprobación, check y
-- create_my_practice) y una en src/lib/domain/time-zones.ts: deben coincidir.
-- No hay tablas nuevas. No se cambian las reglas de book_appointment.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. El Postgres debe conocer todas las zonas (tzdata >= 2022g para Ciudad Juárez)
-- ---------------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(z, ', ' order by z) into v_missing
  from unnest(array[
    'America/Tijuana', 'America/Hermosillo', 'America/Mazatlan', 'America/Ciudad_Juarez',
    'America/Ojinaga', 'America/Chihuahua', 'America/Matamoros', 'America/Monterrey',
    'America/Bahia_Banderas', 'America/Mexico_City', 'America/Merida', 'America/Cancun'
  ]) as z
  where not exists (select 1 from pg_timezone_names n where n.name = z);

  if v_missing is not null then
    raise exception 'Este Postgres no conoce las zonas horarias: %. Actualiza tzdata (>= 2022g) antes de aplicar esta migración.', v_missing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Zonas permitidas
-- ---------------------------------------------------------------------------
alter table public.clinics
  add constraint clinics_time_zone_allowed check (time_zone in (
    'America/Tijuana', 'America/Hermosillo', 'America/Mazatlan', 'America/Ciudad_Juarez',
    'America/Ojinaga', 'America/Chihuahua', 'America/Matamoros', 'America/Monterrey',
    'America/Bahia_Banderas', 'America/Mexico_City', 'America/Merida', 'America/Cancun'
  ));

-- ---------------------------------------------------------------------------
-- 3. Funciones públicas con la zona del consultorio
-- ---------------------------------------------------------------------------

-- Página del médico. El propio médico puede verla antes de publicarla.
-- Igual que en 20261201000000_online_booking.sql, más clinic.timeZone.
-- "create or replace" conserva los permisos (grant/revoke) existentes.
create or replace function public.public_doctor(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'slug', d.slug,
    'title', d.title,
    'fullName', d.full_name,
    'specialty', d.specialty,
    'bio', d.bio,
    'licenseNumber', d.license_number,
    'published', d.published,
    'clinic', jsonb_build_object('name', c.name, 'city', c.city, 'address', c.address, 'timeZone', c.time_zone),
    'schedule', d.schedule,
    'noticeMinutes', d.booking_notice_minutes,
    'horizonDays', d.booking_horizon_days,
    'consultationTypes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'durationMinutes', t.duration_minutes,
        'price', t.price_amount, 'currency', t.currency, 'modality', t.modality
      ) order by t.price_amount desc)
      from public.consultation_types t
      where t.doctor_id = d.id and t.active
    ), '[]'::jsonb)
  )
  from public.doctors d
  join public.clinics c on c.id = d.clinic_id
  where d.slug = lower(p_slug)
    and (d.published or d.user_id = auth.uid())
$$;

-- Lo que ve el paciente en su enlace privado.
-- Igual que en 20261201000000_online_booking.sql, más clinic.timeZone.
create or replace function public.booking_view(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'status', a.status,
    'startsAt', a.starts_at,
    'endsAt', a.ends_at,
    'modality', a.modality,
    'consultationName', t.name,
    'price', t.price_amount,
    'currency', t.currency,
    'patientFirstName', p.first_name,
    'doctor', jsonb_build_object('slug', d.slug, 'title', d.title, 'fullName', d.full_name, 'specialty', d.specialty),
    'clinic', jsonb_build_object('name', c.name, 'city', c.city, 'address', c.address, 'timeZone', c.time_zone),
    'cancelUntil', a.starts_at - make_interval(mins => d.booking_notice_minutes)
  )
  from public.appointments a
  join public.consultation_types t on t.id = a.consultation_type_id
  join public.patients p on p.id = a.patient_id
  join public.doctors d on d.id = a.doctor_id
  join public.clinics c on c.id = d.clinic_id
  where a.booking_token = p_token
$$;

-- Datos mínimos para la página pública de autofactura, buscando por token.
-- No requiere sesión: el token es aleatorio y solo expone lo necesario.
-- Cambia el tipo de retorno (columna clinic_time_zone al final), así que se
-- elimina y se crea de nuevo; los permisos se repiten como en 20261115000000_initial_schema.sql.
drop function public.self_invoice_context(uuid);

create function public.self_invoice_context(p_token uuid)
returns table (
  transaction_id uuid,
  amount integer,
  currency char(3),
  method public.payment_method,
  service_starts_at timestamptz,
  consultation_name text,
  doctor_title text,
  doctor_name text,
  specialty text,
  clinic_name text,
  issuer_legal_name text,
  issuer_rfc text,
  issuer_tax_regime text,
  issuer_postal_code text,
  patient_email text,
  invoice_folio text,
  invoice_uuid text,
  invoice_issued_at timestamptz,
  invoice_receiver_rfc text,
  clinic_time_zone text
)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.amount, t.currency, t.method, a.starts_at, ct.name,
         d.title, d.full_name, d.specialty, c.name,
         d.billing_legal_name, d.billing_rfc, d.billing_tax_regime, d.billing_postal_code,
         p.email, i.folio, i.uuid, i.issued_at, i.receiver_rfc,
         c.time_zone
  from public.transactions t
  join public.appointments a on a.id = t.appointment_id
  join public.consultation_types ct on ct.id = a.consultation_type_id
  join public.doctors d on d.id = t.doctor_id
  join public.clinics c on c.id = d.clinic_id
  join public.patients p on p.id = t.patient_id
  left join public.invoices i on i.transaction_id = t.id
  where t.invoice_token = p_token and t.status = 'paid'
$$;

revoke all on function public.self_invoice_context(uuid) from public;
grant execute on function public.self_invoice_context(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Alta del consultorio con zona horaria
-- ---------------------------------------------------------------------------
-- La app deduce la zona de la ciudad (timeZoneForCity) y la manda aquí. Se
-- elimina la firma de 6 argumentos: si quedaran las dos, una llamada con 6
-- argumentos sería ambigua. Errores nuevos (mensaje): invalid_time_zone.
drop function public.create_my_practice(text, text, text, text, text, text);

create function public.create_my_practice(
  p_full_name text,
  p_title text,
  p_specialty text,
  p_phone text,
  p_clinic_name text,
  p_city text,
  p_time_zone text default 'America/Monterrey'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_clinic uuid;
  v_doctor uuid;
  v_time_zone text := coalesce(p_time_zone, 'America/Monterrey');
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if exists (select 1 from public.doctors where user_id = v_user) then
    raise exception 'practice already exists';
  end if;
  -- Misma lista que clinics_time_zone_allowed.
  if v_time_zone not in (
    'America/Tijuana', 'America/Hermosillo', 'America/Mazatlan', 'America/Ciudad_Juarez',
    'America/Ojinaga', 'America/Chihuahua', 'America/Matamoros', 'America/Monterrey',
    'America/Bahia_Banderas', 'America/Mexico_City', 'America/Merida', 'America/Cancun'
  ) then
    raise exception 'invalid_time_zone';
  end if;

  insert into public.clinics (name, city, time_zone) values (p_clinic_name, coalesce(p_city, ''), v_time_zone)
  returning id into v_clinic;

  insert into public.doctors (user_id, clinic_id, full_name, title, specialty, email, phone, billing_legal_name)
  values (
    v_user, v_clinic, p_full_name, coalesce(nullif(p_title, ''), 'Dr.'), coalesce(p_specialty, ''),
    coalesce((select email from auth.users where id = v_user), ''), coalesce(p_phone, ''), p_full_name
  )
  returning id into v_doctor;

  -- Catálogo inicial que el médico podrá ajustar.
  insert into public.consultation_types (doctor_id, name, duration_minutes, price_amount, modality) values
    (v_doctor, 'Primera consulta', 45, 120000, 'in_person'),
    (v_doctor, 'Consulta de seguimiento', 30, 90000, 'in_person'),
    (v_doctor, 'Teleconsulta', 30, 80000, 'video'),
    (v_doctor, 'Revisión de resultados', 15, 60000, 'in_person');

  return v_doctor;
end;
$$;

revoke all on function public.create_my_practice(text, text, text, text, text, text, text) from public, anon;
grant execute on function public.create_my_practice(text, text, text, text, text, text, text) to authenticated;
