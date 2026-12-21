-- =============================================================================
-- MedicOS · bitácora de acceso a pacientes y expedientes (ADR 002, T-009.1)
--
-- Registra quién y cuándo leyó o cambió datos de un paciente:
--   1. Tabla public.access_log, de solo agregar (append-only). El médico lee la
--      de su consultorio (RLS); nadie la edita ni la borra desde la app.
--   2. Cambios: triggers por fila en patients, appointments, transactions e
--      invoices (altas, ediciones y borrados, incluidas las cascadas y las
--      funciones públicas), en la misma transacción que el cambio.
--   3. Lecturas: record_view (ficha, detalle de cita y recibo en la app) y,
--      dentro de booking_view y self_invoice_context, las de los enlaces
--      públicos (ahora volatile para poder escribir).
--   4. Conservación de 5 años: borrar antes está prohibido por trigger;
--      purge_access_log borra lo vencido (solo service_role / pg_cron).
--
-- Sin datos personales ni clínicos: ni nombres, ni teléfonos, ni valores
-- anteriores o nuevos; en las ediciones solo los NOMBRES de las columnas que
-- cambiaron. No se guarda IP ni navegador.
--
-- Toda tabla nueva con datos del paciente debe agregar el trigger
-- access_log_write (y ampliar el check de entity en una migración nueva).
-- Toda tabla y función nueva en public recibe permisos por defecto para anon y
-- authenticated en Supabase: aquí se revocan de forma explícita.
-- No cambia doctors ni clinics (ni sus permisos por columna de T-021).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tabla
-- ---------------------------------------------------------------------------
-- Sin llaves foráneas: la bitácora sobrevive al borrado de lo que registra.
create table public.access_log (
  id bigint generated always as identity primary key,
  doctor_id uuid not null,
  occurred_at timestamptz not null default now(),
  action text not null check (action in ('view', 'create', 'update', 'delete')),
  entity text not null check (entity in ('patient', 'appointment', 'transaction', 'invoice')),
  entity_id uuid not null,
  patient_id uuid,
  origin text not null check (origin in ('app', 'public_booking', 'booking_link', 'invoice_link', 'system')),
  actor_user_id uuid,
  changed_fields text[],
  check (action = 'update' or changed_fields is null)
);

comment on table public.access_log is
  'Bitácora de acceso (ADR 002). Append-only, 5 años. Sin datos personales: solo ids y nombres de columnas.';

create index access_log_doctor_idx on public.access_log (doctor_id, id desc);
create index access_log_doctor_patient_idx on public.access_log (doctor_id, patient_id, id desc);
create index access_log_entity_idx on public.access_log (entity_id, occurred_at desc);
create index access_log_occurred_brin on public.access_log using brin (occurred_at);

-- ---------------------------------------------------------------------------
-- 2. Permisos y RLS: el médico solo lee lo de su consultorio
-- ---------------------------------------------------------------------------
alter table public.access_log enable row level security;

create policy "access_log: el médico ve su bitácora" on public.access_log
  for select to authenticated
  using (doctor_id = (select public.current_doctor_id()));

-- Sin políticas de insert, update ni delete: solo escriben las funciones
-- security definer de este archivo.
revoke all on public.access_log from public, anon, authenticated;
grant select on public.access_log to authenticated;
-- service_role solo lee: no escribe ni borra directo (la purga corre como
-- dueño dentro de purge_access_log, security definer).
revoke insert, update, delete, truncate, references, trigger on public.access_log from service_role;
revoke all on sequence public.access_log_id_seq from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Conservación y protección (aplica también al dueño y a service_role)
-- ---------------------------------------------------------------------------
-- Plazo en un solo lugar (espejo: ACCESS_LOG_RETENTION_YEARS en src/lib/domain/activity.ts).
create function public.access_log_retention()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '5 years'
$$;

-- Errores (mensaje): access_log_append_only, access_log_retention.
create function public.access_log_reject_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'access_log_append_only';
end;
$$;

create function public.access_log_reject_recent_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'access_log_retention';
end;
$$;

create trigger access_log_append_only before update on public.access_log
  for each row execute function public.access_log_reject_change();

create trigger access_log_retention before delete on public.access_log
  for each row
  when (old.occurred_at >= now() - public.access_log_retention())
  execute function public.access_log_reject_recent_delete();

create trigger access_log_no_truncate before truncate on public.access_log
  for each statement execute function public.access_log_reject_change();

-- ---------------------------------------------------------------------------
-- 4. Cambios: un trigger por fila en las tablas con datos del paciente
-- ---------------------------------------------------------------------------
-- Origen: el valor local medicos.access_origin si una función pública lo fijó
-- (public_booking, booking_link); si no, app con sesión y system sin ella. El
-- check de la columna rechaza cualquier otro valor.
create function public.access_log_write()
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

create trigger patients_access_log_write after insert or delete on public.patients
  for each row execute function public.access_log_write();
create trigger patients_access_log_update after update on public.patients
  for each row when (old is distinct from new) execute function public.access_log_write();

create trigger appointments_access_log_write after insert or delete on public.appointments
  for each row execute function public.access_log_write();
create trigger appointments_access_log_update after update on public.appointments
  for each row when (old is distinct from new) execute function public.access_log_write();

create trigger transactions_access_log_write after insert or delete on public.transactions
  for each row execute function public.access_log_write();
create trigger transactions_access_log_update after update on public.transactions
  for each row when (old is distinct from new) execute function public.access_log_write();

create trigger invoices_access_log_write after insert or delete on public.invoices
  for each row execute function public.access_log_write();
create trigger invoices_access_log_update after update on public.invoices
  for each row when (old is distinct from new) execute function public.access_log_write();

-- ---------------------------------------------------------------------------
-- 5. Lecturas en la app: ficha, detalle de cita y recibo
-- ---------------------------------------------------------------------------
-- Si la fila no existe o es de otro consultorio, no escribe nada y no avisa
-- (no revela si existe). No repite la misma lectura del mismo usuario dentro
-- de 1 minuto. Errores (mensaje): invalid_entity.
create function public.record_view(p_entity text, p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_doctor uuid := public.current_doctor_id();
  v_actor uuid := auth.uid();
  v_patient uuid;
begin
  if p_entity is null or p_entity not in ('patient', 'appointment', 'transaction') then
    raise exception 'invalid_entity';
  end if;
  if v_doctor is null or v_actor is null or p_id is null then
    return;
  end if;

  if p_entity = 'patient' then
    select p.id into v_patient from public.patients p where p.id = p_id and p.doctor_id = v_doctor;
  elsif p_entity = 'appointment' then
    select a.patient_id into v_patient from public.appointments a where a.id = p_id and a.doctor_id = v_doctor;
  else
    select t.patient_id into v_patient from public.transactions t where t.id = p_id and t.doctor_id = v_doctor;
  end if;
  if not found then
    return;
  end if;

  -- Candado por entidad (semilla 2) hasta el fin de la transacción: lecturas
  -- simultáneas de la misma entidad se ordenan y solo una pasa la ventana.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 2));

  if exists (
    select 1 from public.access_log l
    where l.entity_id = p_id and l.entity = p_entity and l.action = 'view'
      and l.origin = 'app' and l.doctor_id = v_doctor and l.actor_user_id = v_actor
      and l.occurred_at > now() - interval '1 minute'
  ) then
    return;
  end if;

  insert into public.access_log (doctor_id, action, entity, entity_id, patient_id, origin, actor_user_id)
  values (v_doctor, 'view', p_entity, p_id, v_patient, 'app', v_actor);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Lecturas por enlaces públicos (ayudante interno)
-- ---------------------------------------------------------------------------
-- Lo llaman booking_view y self_invoice_context (security definer, como su
-- dueño). Nadie de la app puede ejecutarlo. Ventana de duplicados: 10 minutos
-- (misma entidad, mismo origen, mismo usuario o sin usuario).
create function public.access_log_public_view(
  p_doctor uuid,
  p_entity text,
  p_id uuid,
  p_patient uuid,
  p_origin text
)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  -- Candado por entidad (semilla 1; book_appointment usa la 0 con el id del
  -- médico) hasta el fin de la transacción: llamadas simultáneas se ordenan y
  -- solo la primera escribe dentro de la ventana.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 1));

  if exists (
    select 1 from public.access_log l
    where l.entity_id = p_id and l.entity = p_entity and l.action = 'view'
      and l.origin = p_origin and l.doctor_id = p_doctor
      and l.actor_user_id is not distinct from v_actor
      and l.occurred_at > now() - interval '10 minutes'
  ) then
    return;
  end if;

  insert into public.access_log (doctor_id, action, entity, entity_id, patient_id, origin, actor_user_id)
  values (p_doctor, 'view', p_entity, p_id, p_patient, p_origin, v_actor);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Funciones públicas que escriben: origen de los cambios
-- ---------------------------------------------------------------------------
-- Igual que en 20261201000000_online_booking.sql, más el origen. El origen va
-- en la cláusula SET de la función (equivale a set_config(..., true) al
-- empezar, pero Postgres lo restaura al salir: no se queda en la transacción).
-- "create or replace" con la misma firma conserva los permisos existentes.
-- Las cuatro funciones recreadas aquí pasan a search_path = '' (todo va
-- calificado con public.; lo de pg_catalog se sigue resolviendo).

-- Reserva. Devuelve el token del enlace privado de la cita.
-- Errores (mensaje): consent_required, doctor_not_found, type_not_found, invalid_name,
-- invalid_phone, invalid_email, invalid_birth_date, too_soon, too_far, outside_hours,
-- slot_taken, too_many_bookings.
create or replace function public.book_appointment(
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
set search_path = ''
as $$
declare
  v_prev_origin text := current_setting('medicos.access_origin', true);
  d record;
  t record;
  v_ends timestamptz;
  v_local timestamp;
  v_local_end timestamp;
  v_patient uuid;
  v_token uuid := gen_random_uuid();
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  perform set_config('medicos.access_origin', 'public_booking', true);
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

  perform set_config('medicos.access_origin', v_prev_origin, true); return v_token;
end;
$$;

-- Cancelación por el paciente: 'cancelled' | 'already_cancelled' | 'too_late' | 'not_found'.
create or replace function public.cancel_booking(p_token uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev_origin text := current_setting('medicos.access_origin', true);
  a record;
begin
  perform set_config('medicos.access_origin', 'booking_link', true);
  select ap.id, ap.status, ap.starts_at, d.booking_notice_minutes into a
  from public.appointments ap join public.doctors d on d.id = ap.doctor_id
  where ap.booking_token = p_token
  for update of ap;
  if not found then perform set_config('medicos.access_origin', v_prev_origin, true); return 'not_found'; end if;
  if a.status = 'cancelled' then perform set_config('medicos.access_origin', v_prev_origin, true); return 'already_cancelled'; end if;
  if a.status not in ('scheduled', 'confirmed')
     or a.starts_at - make_interval(mins => a.booking_notice_minutes) < now() then
    perform set_config('medicos.access_origin', v_prev_origin, true); return 'too_late';
  end if;
  update public.appointments set status = 'cancelled', cancelled_at = now() where id = a.id;
  perform set_config('medicos.access_origin', v_prev_origin, true); return 'cancelled';
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Funciones públicas que leen: registran la lectura (ahora volatile)
-- ---------------------------------------------------------------------------
-- Lo que ve el paciente en su enlace privado.
-- Igual que en 20261205000000_clinic_time_zone.sql (mismo jsonb; null si el
-- token no existe), más el registro de la lectura si encontró la cita.
create or replace function public.booking_view(p_token uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_doctor uuid;
  v_appointment uuid;
  v_patient uuid;
begin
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
  ), a.doctor_id, a.id, a.patient_id
    into v_result, v_doctor, v_appointment, v_patient
  from public.appointments a
  join public.consultation_types t on t.id = a.consultation_type_id
  join public.patients p on p.id = a.patient_id
  join public.doctors d on d.id = a.doctor_id
  join public.clinics c on c.id = d.clinic_id
  where a.booking_token = p_token;

  if not found then
    return null;
  end if;

  perform public.access_log_public_view(v_doctor, 'appointment', v_appointment, v_patient, 'booking_link');
  return v_result;
end;
$$;

-- Datos mínimos para la página pública de autofactura, buscando por token.
-- Igual que en 20261205000000_clinic_time_zone.sql (mismo tipo de retorno),
-- más el registro de la lectura si devolvió fila (cobro pagado).
create or replace function public.self_invoice_context(p_token uuid)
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
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_transaction uuid;
  v_doctor uuid;
  v_patient uuid;
begin
  return query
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
  where t.invoice_token = p_token and t.status = 'paid';

  if not found then
    return;
  end if;

  select tr.id, tr.doctor_id, tr.patient_id into v_transaction, v_doctor, v_patient
  from public.transactions tr
  where tr.invoice_token = p_token and tr.status = 'paid';

  perform public.access_log_public_view(v_doctor, 'transaction', v_transaction, v_patient, 'invoice_link');
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Purga de lo vencido (más de 5 años)
-- ---------------------------------------------------------------------------
-- Por lotes; devuelve cuántas filas borró. El trigger access_log_retention
-- garantiza que nunca borre filas recientes.
create function public.purge_access_log(p_limit integer default 10000)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.access_log
  where id in (
    select l.id from public.access_log l
    where l.occurred_at < now() - public.access_log_retention()
    order by l.id
    limit greatest(coalesce(p_limit, 10000), 0)
  );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Diario a las 03:15 UTC, solo si pg_cron ya está activo (si no, no hace nada;
-- el comando para programarlo después está en la nota de entrega de T-009.1).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-access-log', '15 3 * * *', 'select public.purge_access_log()');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Permisos de las funciones nuevas
-- ---------------------------------------------------------------------------
revoke all on function public.access_log_retention() from public, anon, authenticated;
revoke all on function public.access_log_reject_change() from public, anon, authenticated;
revoke all on function public.access_log_reject_recent_delete() from public, anon, authenticated;
revoke all on function public.access_log_write() from public, anon, authenticated;
revoke all on function public.access_log_public_view(uuid, text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.record_view(text, uuid) from public, anon, authenticated;
revoke all on function public.purge_access_log(integer) from public, anon, authenticated;

grant execute on function public.record_view(text, uuid) to authenticated;
grant execute on function public.purge_access_log(integer) to service_role;

-- book_appointment, cancel_booking, booking_view y self_invoice_context
-- conservan execute para anon y authenticated (create or replace no los toca).
