-- =============================================================================
-- MedicOS · registro del consentimiento de privacidad (ADR 005, T-003.1)
--
-- Qué agrega:
--   1. Tabla public.privacy_notice_versions: versiones del aviso de privacidad
--      que la base acepta. Solo las migraciones la cambian.
--   2. Tabla public.privacy_consents: un evento por consentimiento (o, en el
--      futuro, revocación), de solo agregar (append-only). El médico lee los de
--      su consultorio (RLS); nadie los edita ni los borra desde la app.
--   3. La política en un solo lugar: privacy_consent_policy() ('per_booking',
--      la opción conservadora: cada reserva registra su consentimiento). La
--      aplica una sola función interna, privacy_consent_needs_new.
--   4. Migración de lo existente: un evento 'legacy' por cada paciente con
--      patients.privacy_consent_at, comprobación de conteo y borrado de esa
--      columna. Se hace antes de crear el trigger de la bitácora: no es un
--      hecho nuevo y no deja líneas en access_log.
--   5. Bitácora (ADR 002): entidad 'consent'; altas y borrados de
--      privacy_consents quedan registrados.
--   6. book_appointment con p_privacy_notice_version como último parámetro: se
--      borra la versión de 10 parámetros y se crea la de 11. Valida la versión
--      del aviso y registra el consentimiento ligado a la cita, sin tocar la
--      ficha del paciente. Marca, validación, rejilla, topes y candado quedan
--      como en 20261209000000_booking_abuse_guards.sql.
--   7. Conservación de 5 años (privacy_consent_retention) y purga
--      (purge_privacy_consents, solo service_role / pg_cron), que nunca borra
--      la prueba vigente de un paciente que sigue existiendo.
--
-- Sin datos personales nuevos: solo ids, fechas y valores de catálogo. No se
-- guarda IP ni navegador.
--
-- Cambiar la política: una migración nueva con "create or replace" de
-- public.privacy_consent_policy() que devuelva 'reuse_previous' (o de nuevo
-- 'per_booking'). Cualquier otro valor hace fallar las reservas
-- (invalid_consent_policy).
--
-- Publicar una versión del aviso (ADR 005 §1): (1) migración que inserta la
-- versión nueva en privacy_notice_versions; (2) despliegue de la app con
-- PRIVACY_NOTICE_VERSION nueva (src/lib/domain/privacy.ts); (3) migración
-- posterior que pone retired_at a la anterior.
--
-- Despliegue: la app debe subir en el mismo despliegue que esta migración
-- (cambia la firma de book_appointment).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------------
create table public.privacy_notice_versions (
  version text primary key
    check (version = 'legacy' or version ~ '^[0-9]{4}-[0-9]{2}(-[0-9]+)?$'),
  published_at timestamptz,
  retired_at timestamptz,
  description text not null,
  check (version = 'legacy' or published_at is not null)
);

comment on table public.privacy_notice_versions is
  'Versiones del aviso de privacidad aceptadas por la base (ADR 005). Solo las cambian las migraciones.';

insert into public.privacy_notice_versions (version, published_at, retired_at, description) values
  ('legacy', null, now(), 'Anterior al registro de versiones (T-003)'),
  ('2026-12', now(), null, 'Primera versión registrada: agrega el registro del consentimiento (T-003)');

-- Sin llaves foráneas salvo notice_version: la prueba sobrevive al borrado del
-- paciente, del médico o de la cita.
create table public.privacy_consents (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null,
  patient_id uuid not null,
  appointment_id uuid,
  event text not null default 'granted' check (event in ('granted', 'revoked')),
  occurred_at timestamptz not null default now(),
  notice_version text not null references public.privacy_notice_versions (version),
  channel text not null check (channel in ('online_booking', 'in_clinic')),
  verification text not null default 'unverified' check (verification in ('unverified', 'verified')),
  recorded_by uuid,
  check (channel <> 'online_booking' or appointment_id is not null or notice_version = 'legacy'),
  check (channel <> 'in_clinic' or recorded_by is not null)
);

comment on table public.privacy_consents is
  'Consentimientos de privacidad (ADR 005). Append-only, 5 años. Sin datos personales: solo ids, fechas y catálogos.';

create index privacy_consents_doctor_patient_idx
  on public.privacy_consents (doctor_id, patient_id, occurred_at desc);
create index privacy_consents_occurred_brin on public.privacy_consents using brin (occurred_at);

-- ---------------------------------------------------------------------------
-- 2. Política, versión aceptada, conservación y funciones de rechazo
-- ---------------------------------------------------------------------------
-- El único lugar de la política: 'per_booking' (cada reserva registra su
-- consentimiento) | 'reuse_previous' (se reutiliza el último si es 'granted'
-- de la misma versión del aviso).
create function public.privacy_consent_policy()
returns text
language sql
stable
set search_path = ''
as $$
  select 'per_booking'
$$;

-- Versión aceptada: existe, no es 'legacy', ya se publicó y no se ha retirado.
-- false con null o texto desconocido.
create function public.privacy_notice_accepts(p_version text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_version is not null and p_version <> 'legacy' and exists (
      select 1 from public.privacy_notice_versions v
      where v.version = p_version
        and v.version <> 'legacy'
        and v.published_at is not null
        and v.published_at <= now()
        and (v.retired_at is null or v.retired_at > now())
    ),
    false
  )
$$;

-- ¿Hace falta registrar un evento nuevo en esta reserva? Aplica la política.
-- La política se valida primero (falla cerrada, también con paciente nuevo).
-- Último evento del paciente: occurred_at desc, id desc.
-- Errores (mensaje): invalid_consent_policy.
create function public.privacy_consent_needs_new(
  p_doctor uuid,
  p_patient uuid,
  p_patient_is_new boolean,
  p_version text
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_policy text := public.privacy_consent_policy();
  v_last record;
begin
  if v_policy is null or v_policy not in ('per_booking', 'reuse_previous') then
    raise exception 'invalid_consent_policy';
  end if;
  if coalesce(p_patient_is_new, true) or v_policy = 'per_booking' then
    return true;
  end if;

  -- reuse_previous
  select c.event, c.notice_version into v_last
  from public.privacy_consents c
  where c.doctor_id = p_doctor and c.patient_id = p_patient
  order by c.occurred_at desc, c.id desc
  limit 1;
  if not found then
    return true;
  end if;
  return not (v_last.event = 'granted' and v_last.notice_version = p_version);
end;
$$;

-- Plazo en un solo lugar (espejo: PRIVACY_CONSENT_RETENTION_YEARS en src/lib/domain/privacy.ts).
create function public.privacy_consent_retention()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '5 years'
$$;

-- Errores (mensaje): privacy_consents_append_only, privacy_consents_retention.
create function public.privacy_consents_reject_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'privacy_consents_append_only';
end;
$$;

create function public.privacy_consents_reject_recent_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'privacy_consents_retention';
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Protección (aplica también al dueño y a service_role)
-- ---------------------------------------------------------------------------
create trigger privacy_consents_append_only before update on public.privacy_consents
  for each row execute function public.privacy_consents_reject_change();

create trigger privacy_consents_retention before delete on public.privacy_consents
  for each row
  when (old.occurred_at >= now() - public.privacy_consent_retention())
  execute function public.privacy_consents_reject_recent_delete();

create trigger privacy_consents_no_truncate before truncate on public.privacy_consents
  for each statement execute function public.privacy_consents_reject_change();

-- ---------------------------------------------------------------------------
-- 4. Migración de lo existente (antes del trigger de la bitácora)
-- ---------------------------------------------------------------------------
-- Un evento 'legacy' por paciente con fecha de consentimiento. Solo se conoce
-- la última fecha de cada paciente. La reserva en línea era la única vía que
-- escribía la columna.
do $$
declare
  v_inserted bigint;
  v_expected bigint;
  v_legacy bigint;
begin
  insert into public.privacy_consents
    (doctor_id, patient_id, appointment_id, event, occurred_at, notice_version, channel, verification, recorded_by)
  select p.doctor_id, p.id, null, 'granted', p.privacy_consent_at, 'legacy', 'online_booking', 'unverified', null
  from public.patients p
  where p.privacy_consent_at is not null;
  get diagnostics v_inserted = row_count;

  select count(*) into v_expected from public.patients p where p.privacy_consent_at is not null;
  select count(*) into v_legacy from public.privacy_consents c where c.notice_version = 'legacy';

  if v_legacy <> v_expected or v_inserted <> v_expected then
    raise exception 'privacy_consents_backfill_mismatch: % eventos legacy, % pacientes con fecha', v_legacy, v_expected;
  end if;
end $$;

alter table public.patients drop column privacy_consent_at;

-- ---------------------------------------------------------------------------
-- 5. Bitácora (ADR 002): entidad 'consent'
-- ---------------------------------------------------------------------------
-- El check de entity se creó en línea en 20261207000000_access_log.sql; su
-- nombre lo pone Postgres (tabla_columna_check).
alter table public.access_log
  drop constraint access_log_entity_check,
  add constraint access_log_entity_check
    check (entity in ('patient', 'appointment', 'transaction', 'invoice', 'consent'));

-- Igual que en 20261207000000_access_log.sql, más privacy_consents → consent
-- (patient_id sale de la fila, como en las demás tablas que no son patients).
-- "create or replace" con la misma firma conserva los permisos (ninguno para la app).
create or replace function public.access_log_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_old jsonb;
  v_action text;
  v_entity text;
  v_fields text[];
  v_actor uuid := auth.uid();
  v_origin text := nullif(current_setting('medicos.access_origin', true), '');
begin
  if tg_op = 'INSERT' then
    v_row := to_jsonb(new);
    v_action := 'create';
  elsif tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_action := 'delete';
  else
    v_row := to_jsonb(new);
    v_old := to_jsonb(old);
    v_action := 'update';
    -- Solo los nombres de las columnas que cambiaron, ordenados; nunca valores.
    select array_agg(k order by k) into v_fields
    from jsonb_object_keys(v_row) as k
    where v_row -> k is distinct from v_old -> k;
    if v_fields is null then
      return null;
    end if;
  end if;

  v_entity := case tg_table_name
    when 'patients' then 'patient'
    when 'appointments' then 'appointment'
    when 'transactions' then 'transaction'
    when 'invoices' then 'invoice'
    when 'privacy_consents' then 'consent'
  end;

  insert into public.access_log
    (doctor_id, action, entity, entity_id, patient_id, origin, actor_user_id, changed_fields)
  values (
    (v_row ->> 'doctor_id')::uuid,
    v_action,
    v_entity,
    (v_row ->> 'id')::uuid,
    case when v_entity = 'patient' then (v_row ->> 'id')::uuid else (v_row ->> 'patient_id')::uuid end,
    coalesce(v_origin, case when v_actor is null then 'system' else 'app' end),
    v_actor,
    v_fields
  );
  return null;
end;
$$;

-- Sin trigger de update: la tabla es append-only.
create trigger privacy_consents_access_log_write after insert or delete on public.privacy_consents
  for each row execute function public.access_log_write();

-- ---------------------------------------------------------------------------
-- 6. book_appointment con la versión del aviso (11 parámetros)
-- ---------------------------------------------------------------------------
-- Se borra la versión de 10 parámetros: no queda ninguna reserva sin versión.
drop function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text);

-- Reserva. Devuelve el token del enlace privado de la cita.
-- Errores (mensaje), en este orden:
--   consent_required, notice_version_invalid, doctor_not_found, form_expired,
--   too_fast, type_not_found, invalid_name, invalid_phone, invalid_email,
--   invalid_birth_date, too_soon, too_far, invalid_time, outside_hours,
--   slot_taken, too_many_bookings, too_many_recent_bookings,
--   rate_limited (detail = segundos de espera), invalid_consent_policy.
-- Una hora con segundos da invalid_time antes de mirar el horario; una hora
-- fuera de todo bloque da outside_hours; dentro de un bloque pero fuera de la
-- rejilla, invalid_time.
-- Paciente: se reutiliza la ficha solo si coinciden exactamente teléfono, fecha
-- de nacimiento y nombre normalizado; si no, se crea una nueva. Una reserva sin
-- verificar nunca modifica una ficha existente (ADR 004 §8).
-- Consentimiento: un evento en privacy_consents ligado a la cita cuando
-- privacy_consent_needs_new lo pide (con 'per_booking', en cada reserva). Todo
-- en la misma transacción que la cita.
create function public.book_appointment(
  p_slug text,
  p_consultation_type_id uuid,
  p_starts_at timestamptz,
  p_first_name text,
  p_last_name text,
  p_date_of_birth date,
  p_phone text,
  p_email text,
  p_privacy_consent boolean,
  p_form_stamp text,
  p_privacy_notice_version text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev_origin text := current_setting('medicos.access_origin', true);
  -- Letras latinas: A-Z, Latin-1 (sin × ni ÷) y Latin Extended-A (ADR 004 §2).
  c_name_re constant text :=
    '^[A-Za-zÀ-ÖØ-öø-ſ][A-Za-zÀ-ÖØ-öø-ſ ''’.-]*$';
  d record;
  t record;
  v_stamp text;
  v_first text;
  v_last text;
  v_today date;
  v_step integer;
  v_ends timestamptz;
  v_local timestamp;
  v_local_end timestamp;
  v_patient uuid;
  v_is_new boolean := false;
  v_appointment uuid;
  v_wait integer;
  v_token uuid := gen_random_uuid();
  -- Correo: sin espacios en blanco al inicio ni al final, en minúsculas (como el dominio).
  v_email text := lower(regexp_replace(coalesce(p_email, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'));
begin
  perform set_config('medicos.access_origin', 'public_booking', true);
  if not coalesce(p_privacy_consent, false) then raise exception 'consent_required'; end if;

  -- Versión del aviso que mostró la app (ADR 005 §1): null, 'legacy', retirada o desconocida no valen.
  if not public.privacy_notice_accepts(p_privacy_notice_version) then
    raise exception 'notice_version_invalid';
  end if;

  select doc.id, doc.schedule, doc.booking_notice_minutes, doc.booking_horizon_days, c.time_zone
    into d
  from public.doctors doc join public.clinics c on c.id = doc.clinic_id
  where doc.slug = lower(p_slug) and doc.published;
  if not found then raise exception 'doctor_not_found'; end if;

  -- Marca del formulario (ADR 004 §1).
  v_stamp := public.booking_form_stamp_check(d.id, p_form_stamp);
  if v_stamp <> 'ok' then raise exception '%', v_stamp; end if;

  select id, duration_minutes, modality into t
  from public.consultation_types
  where id = p_consultation_type_id and doctor_id = d.id and active;
  if not found then raise exception 'type_not_found'; end if;

  -- Nombres: NFC, espacios repetidos a uno, sin espacios al inicio ni al final.
  v_first := btrim(regexp_replace(normalize(coalesce(p_first_name, ''), NFC), ' {2,}', ' ', 'g'), ' ');
  v_last := btrim(regexp_replace(normalize(coalesce(p_last_name, ''), NFC), ' {2,}', ' ', 'g'), ' ');
  if char_length(v_first) not between 2 and 80 or char_length(v_last) not between 2 and 80
     or v_first !~ c_name_re or v_last !~ c_name_re then
    raise exception 'invalid_name';
  end if;

  -- Celular: +52 y 10 dígitos que no empiezan con 0 ni son todos iguales.
  if coalesce(p_phone, '') !~ '^\+52[1-9][0-9]{9}$' or p_phone ~ '^\+52([0-9])\1{9}$' then
    raise exception 'invalid_phone';
  end if;

  if v_email <> '' and (
       length(v_email) > 254
       or v_email !~ '^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$'
     ) then
    raise exception 'invalid_email';
  end if;

  -- Fecha de nacimiento: no posterior a hoy en el consultorio; 120 años como máximo.
  v_today := (now() at time zone d.time_zone)::date;
  if p_date_of_birth is null or p_date_of_birth > v_today
     or p_date_of_birth < (v_today - interval '120 years')::date then
    raise exception 'invalid_birth_date';
  end if;

  if p_starts_at < now() + make_interval(mins => d.booking_notice_minutes) then raise exception 'too_soon'; end if;
  if p_starts_at > now() + make_interval(days => d.booking_horizon_days) then raise exception 'too_far'; end if;

  -- Sin segundos.
  if date_trunc('minute', p_starts_at) <> p_starts_at then raise exception 'invalid_time'; end if;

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

  -- Sobre la rejilla del widget (slotStep de availability.ts), contada en hora
  -- del reloj desde el inicio del bloque.
  v_step := case when t.duration_minutes <= 15 then 15 else 30 end;
  if not exists (
    select 1
    from jsonb_array_elements(coalesce(d.schedule -> (extract(dow from v_local)::int)::text, '[]'::jsonb)) r
    where v_local >= v_local::date + (r ->> 0)::time
      and v_local_end <= v_local::date + (r ->> 1)::time
      and (extract(epoch from (v_local - (v_local::date + (r ->> 0)::time)))::bigint / 60) % v_step = 0
  ) then
    raise exception 'invalid_time';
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

  -- Topes por contacto dentro del médico (ADR 004 §3).
  -- Pendientes en línea por teléfono y, si hay, por correo: 3.
  if (select count(*) from public.appointments a join public.patients p on p.id = a.patient_id
      where a.doctor_id = d.id and a.channel = 'marketplace' and a.status in ('scheduled', 'confirmed')
        and a.starts_at > now() and p.phone = p_phone) >= 3 then
    raise exception 'too_many_bookings';
  end if;
  if v_email <> '' and (select count(*) from public.appointments a join public.patients p on p.id = a.patient_id
      where a.doctor_id = d.id and a.channel = 'marketplace' and a.status in ('scheduled', 'confirmed')
        and a.starts_at > now() and lower(p.email) = v_email) >= 3 then
    raise exception 'too_many_bookings';
  end if;

  -- Reservas en línea creadas en 24 h por teléfono, en cualquier estado: 5.
  if (select count(*) from public.appointments a join public.patients p on p.id = a.patient_id
      where a.doctor_id = d.id and a.channel = 'marketplace'
        and a.created_at > now() - interval '24 hours' and p.phone = p_phone) >= 5 then
    raise exception 'too_many_recent_bookings';
  end if;

  -- Reservas en línea por médico (contador; se revierte si algo falla después).
  v_wait := public.link_rate_limit_take('booking_doctor', d.id);
  if v_wait > 0 then
    raise exception 'rate_limited' using detail = v_wait::text;
  end if;
  v_wait := public.link_rate_limit_take('booking_doctor_day', d.id);
  if v_wait > 0 then
    raise exception 'rate_limited' using detail = v_wait::text;
  end if;

  -- Mismo paciente si coinciden teléfono, fecha de nacimiento y nombre normalizado,
  -- exacto (una familia puede compartir teléfono).
  select id into v_patient from public.patients
  where doctor_id = d.id and phone = p_phone and date_of_birth = p_date_of_birth
    and first_name = v_first
  limit 1;

  if v_patient is null then
    insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone)
    values (d.id, v_first, v_last, p_date_of_birth, v_email, p_phone)
    returning id into v_patient;
    v_is_new := true;
  end if;
  -- Sin else: una reserva sin verificar no modifica la ficha de un paciente existente (ADR 004 §8).

  insert into public.appointments
    (doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, modality, channel, booking_token)
  values (d.id, v_patient, t.id, p_starts_at, v_ends, 'scheduled', t.modality, 'marketplace', v_token)
  returning id into v_appointment;

  -- Consentimiento como evento propio (ADR 005 §3 y §4): no toca la ficha.
  if public.privacy_consent_needs_new(d.id, v_patient, v_is_new, p_privacy_notice_version) then
    insert into public.privacy_consents (doctor_id, patient_id, appointment_id, notice_version, channel)
    values (d.id, v_patient, v_appointment, p_privacy_notice_version, 'online_booking');
  end if;

  perform set_config('medicos.access_origin', v_prev_origin, true); return v_token;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Purga de lo vencido (más de 5 años) que ya no es la prueba vigente
-- ---------------------------------------------------------------------------
-- Borra por lotes eventos vencidos solo si hay un evento posterior del mismo
-- paciente (occurred_at, luego id) o si el paciente ya no existe. El último
-- evento de un paciente que sigue existiendo se conserva siempre. El trigger
-- privacy_consents_retention garantiza que nunca borre filas recientes.
-- Devuelve cuántas filas borró.
create function public.purge_privacy_consents(p_limit integer default 10000)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.privacy_consents
  where id in (
    select c.id from public.privacy_consents c
    where c.occurred_at < now() - public.privacy_consent_retention()
      and (
        exists (
          select 1 from public.privacy_consents n
          where n.doctor_id = c.doctor_id and n.patient_id = c.patient_id
            and (n.occurred_at > c.occurred_at or (n.occurred_at = c.occurred_at and n.id > c.id))
        )
        or not exists (select 1 from public.patients p where p.id = c.patient_id)
      )
    order by c.occurred_at, c.id
    limit greatest(coalesce(p_limit, 10000), 0)
  );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Diario a las 03:30 UTC, solo si pg_cron ya está activo (si no, no hace nada;
-- el comando para programarlo después está en la nota de entrega de T-003).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-privacy-consents', '30 3 * * *', 'select public.purge_privacy_consents()');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Permisos y RLS
-- ---------------------------------------------------------------------------
-- Versiones del aviso: lectura para el médico con sesión y service_role; nadie
-- de la app escribe (solo las migraciones).
alter table public.privacy_notice_versions enable row level security;

create policy "privacy_notice_versions: lectura con sesión" on public.privacy_notice_versions
  for select to authenticated
  using (true);

revoke all on public.privacy_notice_versions from public, anon, authenticated, service_role;
grant select on public.privacy_notice_versions to authenticated, service_role;

-- Consentimientos: el médico lee los de su consultorio. Sin políticas de
-- insert, update ni delete: solo escriben book_appointment (security definer)
-- y las migraciones.
alter table public.privacy_consents enable row level security;

create policy "privacy_consents: el médico ve los de su consultorio" on public.privacy_consents
  for select to authenticated
  using (doctor_id = (select public.current_doctor_id()));

revoke all on public.privacy_consents from public, anon, authenticated;
grant select on public.privacy_consents to authenticated;
-- service_role solo lee (la purga corre como dueño dentro de purge_privacy_consents).
revoke insert, update, delete, truncate, references, trigger on public.privacy_consents from service_role;

-- Funciones internas: ningún rol de la app ni service_role las ejecuta.
revoke all on function public.privacy_consent_policy() from public, anon, authenticated, service_role;
revoke all on function public.privacy_notice_accepts(text) from public, anon, authenticated, service_role;
revoke all on function public.privacy_consent_needs_new(uuid, uuid, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.privacy_consents_reject_change() from public, anon, authenticated, service_role;
revoke all on function public.privacy_consents_reject_recent_delete() from public, anon, authenticated, service_role;
-- Plazo: sin execute para la app (como access_log_retention).
revoke all on function public.privacy_consent_retention() from public, anon, authenticated;

-- Purga: solo service_role.
revoke all on function public.purge_privacy_consents(integer) from public, anon, authenticated, service_role;
grant execute on function public.purge_privacy_consents(integer) to service_role;

-- Reserva pública: solo anon y authenticated.
revoke all on function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text, text)
  to anon, authenticated;

-- access_log_write conserva sus permisos (create or replace no los toca).
