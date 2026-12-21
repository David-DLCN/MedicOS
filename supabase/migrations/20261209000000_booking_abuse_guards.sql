-- =============================================================================
-- MedicOS · reserva pública contra abuso (ADR 004, T-002.1)
--
-- Qué agrega:
--   1. Tabla public.booking_guard_secret: una sola fila con un secreto aleatorio
--      que genera esta migración al aplicarse. No está en el repositorio y nadie
--      lo crea a mano. Ningún rol de la app (ni service_role) la puede leer.
--   2. Marca del formulario de reserva (tiempo mínimo de llenado), firmada con
--      HMAC-SHA256 (RFC 2104) sobre pg_catalog.sha256, sin pgcrypto:
--        booking_stamp_mac, booking_form_stamp_for, booking_form_stamp_check
--        (internas) y booking_form_stamp (pública, no escribe nada).
--   3. link_rate_limit: alcances nuevos booking_doctor (20 por hora) y
--      booking_doctor_day (60 por día), ambos por id del médico; la purga pasa
--      a filas de más de 2 días.
--   4. Índice parcial para contar reservas en línea recientes por médico.
--   5. book_appointment con p_form_stamp como último parámetro: se borra la
--      versión de 9 parámetros y se crea la de 10. Exige la marca, valida los
--      datos con la regla estricta del ADR 004 §2 (la misma que el dominio),
--      exige que la hora caiga en la rejilla del widget y aplica los topes del
--      ADR 004 §3 antes de insertar. Candado, origen, choques y la inserción
--      de la cita quedan como en 20261207000000_access_log.sql. El paciente
--      existente se busca por nombre normalizado exacto y la reserva ya no
--      modifica su ficha.
--
-- No guarda IP ni datos personales nuevos: los contadores usan el id del
-- médico y los topes por contacto consultan citas que ya existen.
--
-- Rotar el secreto: actualizar la única fila de booking_guard_secret (como
-- dueño de la base) generando el valor nuevo dentro de la misma sentencia,
-- con la misma expresión que el insert de abajo; nunca pegarlo como literal
-- (quedaría en el historial de consultas y en los registros). Las marcas ya
-- emitidas dejan de valer y el paciente recarga la página.
--
-- Despliegue: la app debe subir en el mismo despliegue que esta migración
-- (cambia la firma de book_appointment).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Secreto de la marca
-- ---------------------------------------------------------------------------
create table public.booking_guard_secret (
  id smallint primary key check (id = 1),
  secret bytea not null,
  created_at timestamptz not null default now()
);

comment on table public.booking_guard_secret is
  'Secreto de la marca del formulario de reserva (ADR 004). Lo genera la migración; solo lo leen funciones internas.';

-- 32 bytes aleatorios de dos uuid v4 (núcleo de Postgres).
insert into public.booking_guard_secret (id, secret)
values (
  1,
  decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex')
)
on conflict (id) do nothing;

-- RLS activada y sin políticas; sin permisos para ningún rol de la app.
alter table public.booking_guard_secret enable row level security;
revoke all on public.booking_guard_secret from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Marca del formulario
-- ---------------------------------------------------------------------------
-- HMAC-SHA256 (RFC 2104) del mensaje con el secreto; hex en minúsculas.
-- Sin security definer: solo funciona para el dueño (o desde funciones del dueño).
create function public.booking_stamp_mac(p_message text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_key bytea;
  v_ipad bytea := decode(repeat('36', 64), 'hex');
  v_opad bytea := decode(repeat('5c', 64), 'hex');
  i integer;
begin
  select s.secret into v_key from public.booking_guard_secret s where s.id = 1;
  if v_key is null then
    raise exception 'booking_guard_secret_missing';
  end if;
  if length(v_key) > 64 then
    v_key := pg_catalog.sha256(v_key);
  end if;
  v_key := v_key || decode(repeat('00', 64 - length(v_key)), 'hex');

  for i in 0..63 loop
    v_ipad := set_byte(v_ipad, i, get_byte(v_ipad, i) # get_byte(v_key, i));
    v_opad := set_byte(v_opad, i, get_byte(v_opad, i) # get_byte(v_key, i));
  end loop;

  return encode(
    pg_catalog.sha256(v_opad || pg_catalog.sha256(v_ipad || convert_to(coalesce(p_message, ''), 'UTF8'))),
    'hex'
  );
end;
$$;

-- Marca para un médico y una hora: v1.<segundos unix>.<hmac>, firmada sobre
-- v1|<segundos>|<id del médico>. El id del médico no va en la marca.
create function public.booking_form_stamp_for(p_doctor uuid, p_issued_at timestamptz)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_seconds bigint;
begin
  if p_doctor is null or p_issued_at is null then
    return null;
  end if;
  v_seconds := floor(extract(epoch from p_issued_at))::bigint;
  return 'v1.' || v_seconds || '.' || public.booking_stamp_mac('v1|' || v_seconds || '|' || p_doctor::text);
end;
$$;

-- Comprueba la marca para el médico: 'ok', 'too_fast' o 'form_expired'.
-- Vida: de 3 segundos a 12 horas desde que se emitió (ADR 004 §1).
create function public.booking_form_stamp_check(p_doctor uuid, p_stamp text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_seconds bigint;
  v_expected text;
  v_age numeric;
begin
  if p_doctor is null or p_stamp is null or length(p_stamp) > 100
     or p_stamp !~ '^v1\.[0-9]{1,12}\.[0-9a-f]{64}$' then
    return 'form_expired';
  end if;

  v_seconds := split_part(p_stamp, '.', 2)::bigint;
  v_expected := public.booking_form_stamp_for(p_doctor, to_timestamp(v_seconds));
  -- Se compara la firma completa (a través de su hash).
  if pg_catalog.sha256(convert_to(v_expected, 'UTF8')) <> pg_catalog.sha256(convert_to(p_stamp, 'UTF8')) then
    return 'form_expired';
  end if;

  v_age := extract(epoch from now()) - v_seconds;
  if v_age < 0 or v_age > 12 * 3600 then
    return 'form_expired';
  end if;
  if v_age < 3 then
    return 'too_fast';
  end if;
  return 'ok';
end;
$$;

-- Pública: marca para la página de reserva de un médico publicado; null si no
-- existe o no está publicado. No escribe nada.
create function public.booking_form_stamp(p_slug text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doctor uuid;
begin
  if p_slug is null or length(p_slug) > 100 then
    return null;
  end if;
  select doc.id into v_doctor from public.doctors doc where doc.slug = lower(p_slug) and doc.published;
  if v_doctor is null then
    return null;
  end if;
  return public.booking_form_stamp_for(v_doctor, now());
end;
$$;

revoke all on function public.booking_stamp_mac(text) from public, anon, authenticated, service_role;
revoke all on function public.booking_form_stamp_for(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.booking_form_stamp_check(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.booking_form_stamp(text) from public, anon, authenticated, service_role;
grant execute on function public.booking_form_stamp(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Límites por médico en link_rate_limit (amplía el ADR 003)
-- ---------------------------------------------------------------------------
alter table public.link_rate_limit
  drop constraint link_rate_limit_scope_check,
  add constraint link_rate_limit_scope_check
    check (scope in ('booking_link', 'invoice_link', 'booking_doctor', 'booking_doctor_day'));

-- Igual que en 20261208000000_link_rate_limit.sql salvo la edad: más de 2 días
-- (la ventana más larga es de 1 día).
create or replace function public.purge_link_rate_limit(p_limit integer default 500)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.link_rate_limit
  where ctid in (
    select r.ctid from public.link_rate_limit r
    where r.window_started_at < now() - interval '2 days'
    limit greatest(coalesce(p_limit, 500), 0)
    for update skip locked
  );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Igual que en 20261208000000_link_rate_limit.sql, más los dos alcances de la
-- reserva por médico. Umbrales en un solo lugar (ADR 003 §2, ADR 004 §3).
create or replace function public.link_rate_limit_take(p_scope text, p_entity uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_window interval;
  v_hits integer;
  v_started timestamptz;
  v_wait integer := 0;
begin
  case p_scope
    when 'booking_link' then
      v_limit := 30;
      v_window := interval '10 minutes';
    when 'invoice_link' then
      v_limit := 30;
      v_window := interval '10 minutes';
    when 'booking_doctor' then
      v_limit := 20;
      v_window := interval '60 minutes';
    when 'booking_doctor_day' then
      v_limit := 60;
      v_window := interval '1 day';
    else
      raise exception 'invalid_scope';
  end case;
  if p_entity is null then
    raise exception 'invalid_entity';
  end if;

  insert into public.link_rate_limit as r (scope, entity_id, window_started_at, hits)
  values (p_scope, p_entity, now(), 1)
  on conflict (scope, entity_id) do update
    set window_started_at = case when r.window_started_at <= now() - v_window then now() else r.window_started_at end,
        hits = case when r.window_started_at <= now() - v_window then 1 else r.hits + 1 end
  returning r.hits, r.window_started_at into v_hits, v_started;

  if v_hits > v_limit then
    v_wait := greatest(1, ceil(extract(epoch from (v_started + v_window - now())))::integer);
  end if;

  if random() < 0.01 then
    perform public.purge_link_rate_limit();
  end if;

  return v_wait;
end;
$$;

-- create or replace conserva los permisos (ninguno para la app); se repiten por claridad.
revoke all on function public.purge_link_rate_limit(integer) from public, anon, authenticated, service_role;
revoke all on function public.link_rate_limit_take(text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Índice para el tope de reservas recientes
-- ---------------------------------------------------------------------------
create index appointments_marketplace_created_idx
  on public.appointments (doctor_id, created_at)
  where channel = 'marketplace';

-- ---------------------------------------------------------------------------
-- 5. book_appointment con marca, validación estricta, rejilla y topes
-- ---------------------------------------------------------------------------
-- Se borra la versión de 9 parámetros: no queda ninguna reserva sin marca.
drop function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean);

-- Reserva. Devuelve el token del enlace privado de la cita.
-- Errores (mensaje), en este orden:
--   consent_required, doctor_not_found, form_expired, too_fast, type_not_found,
--   invalid_name, invalid_phone, invalid_email, invalid_birth_date,
--   too_soon, too_far, invalid_time, outside_hours,
--   slot_taken, too_many_bookings, too_many_recent_bookings,
--   rate_limited (detail = segundos de espera).
-- Una hora con segundos da invalid_time antes de mirar el horario; una hora
-- fuera de todo bloque da outside_hours; dentro de un bloque pero fuera de la
-- rejilla, invalid_time.
-- Paciente: se reutiliza la ficha solo si coinciden exactamente teléfono, fecha
-- de nacimiento y nombre normalizado; si no, se crea una nueva con el
-- consentimiento de esta reserva. Una reserva sin verificar nunca modifica una
-- ficha existente (la actualización de datos queda para T-029 / T-003).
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
  p_form_stamp text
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
  v_wait integer;
  v_token uuid := gen_random_uuid();
  -- Correo: sin espacios en blanco al inicio ni al final, en minúsculas (como el dominio).
  v_email text := lower(regexp_replace(coalesce(p_email, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'));
begin
  perform set_config('medicos.access_origin', 'public_booking', true);
  if not coalesce(p_privacy_consent, false) then raise exception 'consent_required'; end if;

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
    insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone, privacy_consent_at)
    values (d.id, v_first, v_last, p_date_of_birth, v_email, p_phone, now())
    returning id into v_patient;
  end if;
  -- Sin else: una reserva sin verificar no modifica la ficha de un paciente existente (T-029 / T-003).

  insert into public.appointments
    (doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, modality, channel, booking_token)
  values (d.id, v_patient, t.id, p_starts_at, v_ends, 'scheduled', t.modality, 'marketplace', v_token);

  perform set_config('medicos.access_origin', v_prev_origin, true); return v_token;
end;
$$;

revoke all on function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text)
  to anon, authenticated;
