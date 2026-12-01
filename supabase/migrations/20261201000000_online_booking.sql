-- =============================================================================
-- MedicOS · página pública del médico y reserva en línea
--
-- El paciente no necesita cuenta: ve el directorio de médicos, la página de
-- cada uno, elige consulta y horario, y recibe un enlace privado (token
-- aleatorio) para ver o cancelar su cita.
--
-- Los visitantes NO leen tablas: solo llaman funciones security definer que
-- devuelven lo mínimo (nunca datos de otros pacientes). Las reglas de la
-- reserva (horario, anticipación, choques) se validan aquí, en la base de
-- datos, no solo en la app.
--
-- Requiere 20261124000000_calendar_events.sql (el tiempo ocupado importado
-- también bloquea horarios).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Columnas nuevas
-- ---------------------------------------------------------------------------
alter table public.clinics
  add column address text not null default '',
  add column time_zone text not null default 'America/Monterrey';

-- Horario semanal: {"0".."6": [["09:00","14:00"], ...]}, 0 = domingo (como extract(dow)).
alter table public.doctors
  add column slug text,
  add column bio text not null default '' check (length(bio) <= 2000),
  add column published boolean not null default false,
  add column schedule jsonb not null default
    '{"1":[["09:00","14:00"],["16:00","19:00"]],"2":[["09:00","14:00"],["16:00","19:00"]],"3":[["09:00","14:00"],["16:00","19:00"]],"4":[["09:00","14:00"],["16:00","19:00"]],"5":[["09:00","14:00"],["16:00","19:00"]],"6":[["09:00","13:00"]]}'::jsonb
    check (jsonb_typeof(schedule) = 'object'),
  add column booking_notice_minutes integer not null default 120 check (booking_notice_minutes between 0 and 10080),
  add column booking_horizon_days integer not null default 30 check (booking_horizon_days between 1 and 180);

alter table public.patients add column privacy_consent_at timestamptz;

alter table public.appointments
  add column booking_token uuid unique,
  add column cancelled_at timestamptz;

-- ---------------------------------------------------------------------------
-- Dirección pública del médico (/medicos/<slug>)
-- ---------------------------------------------------------------------------
create function public.slugify(p_text text)
returns text
language sql
immutable
as $$
  select trim(both '-' from regexp_replace(
    lower(translate(coalesce(p_text, ''),
      'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
      'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC')),
    '[^a-z0-9]+', '-', 'g'))
$$;

create function public.available_doctor_slug(p_base text, p_doctor uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_base text := left(public.slugify(p_base), 50);
  v_slug text;
  n integer := 1;
begin
  if length(v_base) < 3 then v_base := 'medico'; end if;
  v_slug := v_base;
  while exists (select 1 from public.doctors where slug = v_slug and id is distinct from p_doctor) loop
    n := n + 1;
    v_slug := v_base || '-' || n;
  end loop;
  return v_slug;
end;
$$;

-- Cada médico nuevo recibe una dirección a partir de su nombre ("dra-lucia-herrera").
create function public.doctors_default_slug()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.slug is null or new.slug = '' then
    new.slug := public.available_doctor_slug(new.title || ' ' || new.full_name, new.id);
  end if;
  return new;
end;
$$;

create trigger doctors_default_slug before insert on public.doctors
  for each row execute function public.doctors_default_slug();

-- Médicos que ya existían (uno por uno para que no se repitan).
do $$
declare r record;
begin
  for r in select id, title, full_name from public.doctors where slug is null order by created_at loop
    update public.doctors set slug = public.available_doctor_slug(r.title || ' ' || r.full_name, r.id) where id = r.id;
  end loop;
end $$;

alter table public.doctors
  alter column slug set not null,
  add constraint doctors_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 60),
  add constraint doctors_slug_key unique (slug);

-- ---------------------------------------------------------------------------
-- Funciones públicas (sin sesión)
-- ---------------------------------------------------------------------------

-- Directorio: solo médicos que publicaron su página y ofrecen alguna consulta.
create function public.public_doctors(p_specialty text default null, p_city text default null)
returns table (
  slug text,
  title text,
  full_name text,
  specialty text,
  bio text,
  clinic_name text,
  city text,
  min_price integer,
  currency char(3),
  offers_video boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select d.slug, d.title, d.full_name, d.specialty, left(d.bio, 240), c.name, c.city,
         (select min(t.price_amount) from public.consultation_types t where t.doctor_id = d.id and t.active),
         'MXN'::char(3),
         exists (select 1 from public.consultation_types t
                 where t.doctor_id = d.id and t.active and t.modality = 'video')
  from public.doctors d
  join public.clinics c on c.id = d.clinic_id
  where d.published
    and exists (select 1 from public.consultation_types t where t.doctor_id = d.id and t.active)
    and (coalesce(p_specialty, '') = '' or d.specialty = p_specialty)
    and (coalesce(p_city, '') = '' or c.city = p_city)
  order by d.full_name
  limit 200
$$;

-- Página del médico. El propio médico puede verla antes de publicarla.
create function public.public_doctor(p_slug text)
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
    'clinic', jsonb_build_object('name', c.name, 'city', c.city, 'address', c.address),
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

-- Tiempo ocupado del médico: solo inicio y fin, sin pacientes ni títulos.
create function public.public_busy(p_slug text, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with d as (
    select id from public.doctors
    where slug = lower(p_slug) and (published or user_id = auth.uid())
  )
  select a.starts_at, a.ends_at
  from public.appointments a join d on a.doctor_id = d.id
  where a.status <> 'cancelled' and a.starts_at < p_to and a.ends_at > p_from
    and p_to - p_from <= interval '200 days'
  union all
  select e.starts_at, e.ends_at
  from public.calendar_events e join d on e.doctor_id = d.id
  where e.starts_at < p_to and e.ends_at > p_from
    and p_to - p_from <= interval '200 days'
$$;

-- Reserva. Devuelve el token del enlace privado de la cita.
-- Errores (mensaje): consent_required, doctor_not_found, type_not_found, invalid_name,
-- invalid_phone, invalid_email, invalid_birth_date, too_soon, too_far, outside_hours,
-- slot_taken, too_many_bookings.
create function public.book_appointment(
  p_slug text,
  p_consultation_type_id uuid,
  p_starts_at timestamptz,
  p_first_name text,
  p_last_name text,
  p_date_of_birth date,
  p_phone text,
  p_email text,
  p_privacy_consent boolean
)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  d record;
  t record;
  v_ends timestamptz;
  v_local timestamp;
  v_local_end timestamp;
  v_patient uuid;
  v_token uuid := gen_random_uuid();
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not coalesce(p_privacy_consent, false) then raise exception 'consent_required'; end if;

  select doc.id, doc.schedule, doc.booking_notice_minutes, doc.booking_horizon_days, c.time_zone
    into d
  from public.doctors doc join public.clinics c on c.id = doc.clinic_id
  where doc.slug = lower(p_slug) and doc.published;
  if not found then raise exception 'doctor_not_found'; end if;

  select id, duration_minutes, modality into t
  from public.consultation_types
  where id = p_consultation_type_id and doctor_id = d.id and active;
  if not found then raise exception 'type_not_found'; end if;

  if length(trim(coalesce(p_first_name, ''))) < 2 or length(trim(coalesce(p_last_name, ''))) < 2
     or length(p_first_name) > 80 or length(p_last_name) > 80 then
    raise exception 'invalid_name';
  end if;
  if coalesce(p_phone, '') !~ '^\+52[0-9]{10}$' then raise exception 'invalid_phone'; end if;
  if v_email <> '' and (v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254) then
    raise exception 'invalid_email';
  end if;
  if p_date_of_birth is null or p_date_of_birth > current_date or p_date_of_birth < date '1900-01-01' then
    raise exception 'invalid_birth_date';
  end if;

  if p_starts_at < now() + make_interval(mins => d.booking_notice_minutes) then raise exception 'too_soon'; end if;
  if p_starts_at > now() + make_interval(days => d.booking_horizon_days) then raise exception 'too_far'; end if;

  -- Dentro de un bloque del horario de ese día (hora del consultorio).
  v_ends := p_starts_at + make_interval(mins => t.duration_minutes);
  v_local := p_starts_at at time zone d.time_zone;
  v_local_end := v_ends at time zone d.time_zone;
  if not exists (
    select 1
    from jsonb_array_elements(coalesce(d.schedule -> (extract(dow from v_local)::int)::text, '[]'::jsonb)) r
    where v_local >= v_local::date + (r ->> 0)::time
      and v_local_end <= v_local::date + (r ->> 1)::time
  ) then
    raise exception 'outside_hours';
  end if;

  -- Una reserva a la vez por médico: evita que dos pacientes tomen el mismo horario.
  perform pg_advisory_xact_lock(hashtextextended(d.id::text, 0));

  if exists (select 1 from public.appointments a
             where a.doctor_id = d.id and a.status <> 'cancelled'
               and a.starts_at < v_ends and a.ends_at > p_starts_at)
     or exists (select 1 from public.calendar_events e
                where e.doctor_id = d.id and e.starts_at < v_ends and e.ends_at > p_starts_at) then
    raise exception 'slot_taken';
  end if;

  -- Límite contra abuso: máximo 3 reservas en línea pendientes por teléfono y médico.
  if (select count(*) from public.appointments a join public.patients p on p.id = a.patient_id
      where a.doctor_id = d.id and a.channel = 'marketplace' and a.status in ('scheduled', 'confirmed')
        and a.starts_at > now() and p.phone = p_phone) >= 3 then
    raise exception 'too_many_bookings';
  end if;

  -- Mismo paciente si coinciden teléfono, fecha de nacimiento y nombre (una familia puede compartir teléfono).
  select id into v_patient from public.patients
  where doctor_id = d.id and phone = p_phone and date_of_birth = p_date_of_birth
    and lower(first_name) = lower(trim(p_first_name))
  limit 1;

  if v_patient is null then
    insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone, privacy_consent_at)
    values (d.id, trim(p_first_name), trim(p_last_name), p_date_of_birth, v_email, p_phone, now())
    returning id into v_patient;
  else
    update public.patients set privacy_consent_at = now() where id = v_patient;
  end if;

  insert into public.appointments
    (doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, modality, channel, booking_token)
  values (d.id, v_patient, t.id, p_starts_at, v_ends, 'scheduled', t.modality, 'marketplace', v_token);

  return v_token;
end;
$$;

-- Lo que ve el paciente en su enlace privado.
create function public.booking_view(p_token uuid)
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
    'clinic', jsonb_build_object('name', c.name, 'city', c.city, 'address', c.address),
    'cancelUntil', a.starts_at - make_interval(mins => d.booking_notice_minutes)
  )
  from public.appointments a
  join public.consultation_types t on t.id = a.consultation_type_id
  join public.patients p on p.id = a.patient_id
  join public.doctors d on d.id = a.doctor_id
  join public.clinics c on c.id = d.clinic_id
  where a.booking_token = p_token
$$;

-- Cancelación por el paciente: 'cancelled' | 'already_cancelled' | 'too_late' | 'not_found'.
create function public.cancel_booking(p_token uuid)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  a record;
begin
  select ap.id, ap.status, ap.starts_at, d.booking_notice_minutes into a
  from public.appointments ap join public.doctors d on d.id = ap.doctor_id
  where ap.booking_token = p_token
  for update of ap;
  if not found then return 'not_found'; end if;
  if a.status = 'cancelled' then return 'already_cancelled'; end if;
  if a.status not in ('scheduled', 'confirmed')
     or a.starts_at - make_interval(mins => a.booking_notice_minutes) < now() then
    return 'too_late';
  end if;
  update public.appointments set status = 'cancelled', cancelled_at = now() where id = a.id;
  return 'cancelled';
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function public.slugify(text) from public, anon;
revoke all on function public.available_doctor_slug(text, uuid) from public, anon;
grant execute on function public.available_doctor_slug(text, uuid) to authenticated;
revoke all on function public.doctors_default_slug() from public, anon, authenticated;

revoke all on function public.public_doctors(text, text) from public;
revoke all on function public.public_doctor(text) from public;
revoke all on function public.public_busy(text, timestamptz, timestamptz) from public;
revoke all on function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean) from public;
revoke all on function public.booking_view(uuid) from public;
revoke all on function public.cancel_booking(uuid) from public;

grant execute on function public.public_doctors(text, text) to anon, authenticated;
grant execute on function public.public_doctor(text) to anon, authenticated;
grant execute on function public.public_busy(text, timestamptz, timestamptz) to anon, authenticated;
grant execute on function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean) to anon, authenticated;
grant execute on function public.booking_view(uuid) to anon, authenticated;
grant execute on function public.cancel_booking(uuid) to anon, authenticated;
