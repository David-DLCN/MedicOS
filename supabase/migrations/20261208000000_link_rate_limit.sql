-- =============================================================================
-- MedicOS · límites de frecuencia en los enlaces públicos (ADR 003, T-026.1)
--
-- Qué limita: las funciones que abren datos de un paciente con solo un token
-- en la URL (booking_view, self_invoice_context y cancel_booking). El límite
-- vive dentro de ellas, así que cubre a Next y a las llamadas directas a la API
-- con la llave pública por igual.
--
--   1. Tabla public.link_rate_limit: una fila por enlace usado (alcance + id de
--      la cita o del cobro), con el inicio de la ventana y un contador.
--   2. link_rate_limit_take: suma una petición y dice si cabe (0) o cuántos
--      segundos faltan para que se abra la ventana. Umbrales en un solo lugar.
--   3. purge_link_rate_limit: limpieza perezosa (filas de más de 1 día), sin
--      pg_cron; la llama link_rate_limit_take de vez en cuando.
--   4. access_log_public_view: ventana de duplicados de los enlaces de 10 a
--      60 minutos (ADR 003 §5, modifica ADR 002 §3).
--   5. booking_view, self_invoice_context y cancel_booking: toman el límite
--      después de encontrar la fila y antes de registrar o cambiar nada. Si se
--      excede, fallan con 'rate_limited' (detail = segundos de espera) y la
--      transacción entera se revierte: ni lectura en la bitácora, ni
--      cancelación, ni incremento del contador.
--
-- No guarda IP ni datos personales: solo el id interno, una hora y un número.
-- Solo cuenta tokens que existen: un token inventado no crea fila.
-- Nueva función pública con token: debe llamar a link_rate_limit_take antes de
-- registrar o escribir. T-002 (reserva) y T-016 (autofactura) agregan alcances
-- ampliando el check de scope y los umbrales de link_rate_limit_take en una
-- migración nueva.
-- Firmas, retornos y permisos de las funciones públicas no cambian
-- ("create or replace" conserva execute para anon y authenticated).
-- book_appointment no cambia.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tabla de contadores
-- ---------------------------------------------------------------------------
-- Sin llave foránea: entity_id es el id de la cita o del cobro (nunca el token).
create table public.link_rate_limit (
  scope text not null check (scope in ('booking_link', 'invoice_link')),
  entity_id uuid not null,
  window_started_at timestamptz not null,
  hits integer not null check (hits > 0),
  primary key (scope, entity_id)
);

comment on table public.link_rate_limit is
  'Límite de frecuencia por enlace público (ADR 003). Sin datos personales. Solo la tocan funciones security definer.';

create index link_rate_limit_window_idx on public.link_rate_limit (window_started_at);

-- RLS activada y sin políticas: nadie de la app la lee ni la escribe.
alter table public.link_rate_limit enable row level security;
revoke all on public.link_rate_limit from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.link_rate_limit from service_role;

-- ---------------------------------------------------------------------------
-- 2. Purga perezosa (más de 1 día)
-- ---------------------------------------------------------------------------
-- Por lotes; nunca espera filas en uso (skip locked). Devuelve filas borradas.
create function public.purge_link_rate_limit(p_limit integer default 500)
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
    where r.window_started_at < now() - interval '1 day'
    limit greatest(coalesce(p_limit, 500), 0)
    for update skip locked
  );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Tomar una petición del límite
-- ---------------------------------------------------------------------------
-- Devuelve 0 si la petición cabe, o los segundos (>= 1) que faltan para que se
-- abra la ventana. Ventana fija: si venció, se reinicia con esta petición.
-- El candado de la fila ordena las peticiones simultáneas del mismo enlace.
-- Errores (mensaje): invalid_scope, invalid_entity.
create function public.link_rate_limit_take(p_scope text, p_entity uuid)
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
  -- Umbrales (ADR 003 §2): un solo lugar.
  case p_scope
    when 'booking_link' then
      v_limit := 30;
      v_window := interval '10 minutes';
    when 'invoice_link' then
      v_limit := 30;
      v_window := interval '10 minutes';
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

revoke all on function public.purge_link_rate_limit(integer) from public, anon, authenticated, service_role;
revoke all on function public.link_rate_limit_take(text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Bitácora: ventana de duplicados de los enlaces a 60 minutos
-- ---------------------------------------------------------------------------
-- Igual que en 20261207000000_access_log.sql salvo la ventana (ADR 003 §5,
-- modifica ADR 002 §3 solo para booking_link e invoice_link; la app sigue en
-- 1 minuto en record_view). Conserva el candado y los permisos.
create or replace function public.access_log_public_view(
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
      and l.occurred_at > now() - interval '60 minutes'
  ) then
    return;
  end if;

  insert into public.access_log (doctor_id, action, entity, entity_id, patient_id, origin, actor_user_id)
  values (p_doctor, 'view', p_entity, p_id, p_patient, p_origin, v_actor);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Funciones públicas con token: toman el límite
-- ---------------------------------------------------------------------------
-- Cancelación por el paciente: 'cancelled' | 'already_cancelled' | 'too_late' | 'not_found'.
-- Igual que en 20261207000000_access_log.sql, más el límite (orden de
-- candados: la fila de la cita y luego la del contador).
-- Errores (mensaje): rate_limited (detail = segundos de espera).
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
  v_wait integer;
begin
  perform set_config('medicos.access_origin', 'booking_link', true);
  select ap.id, ap.status, ap.starts_at, d.booking_notice_minutes into a
  from public.appointments ap join public.doctors d on d.id = ap.doctor_id
  where ap.booking_token = p_token
  for update of ap;
  if not found then perform set_config('medicos.access_origin', v_prev_origin, true); return 'not_found'; end if;

  v_wait := public.link_rate_limit_take('booking_link', a.id);
  if v_wait > 0 then
    raise exception 'rate_limited' using detail = v_wait::text;
  end if;

  if a.status = 'cancelled' then perform set_config('medicos.access_origin', v_prev_origin, true); return 'already_cancelled'; end if;
  if a.status not in ('scheduled', 'confirmed')
     or a.starts_at - make_interval(mins => a.booking_notice_minutes) < now() then
    perform set_config('medicos.access_origin', v_prev_origin, true); return 'too_late';
  end if;
  update public.appointments set status = 'cancelled', cancelled_at = now() where id = a.id;
  perform set_config('medicos.access_origin', v_prev_origin, true); return 'cancelled';
end;
$$;

-- Lo que ve el paciente en su enlace privado.
-- Igual que en 20261207000000_access_log.sql (mismo jsonb; null si el token no
-- existe), más el límite antes de registrar la lectura.
-- Errores (mensaje): rate_limited (detail = segundos de espera).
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
  v_wait integer;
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

  v_wait := public.link_rate_limit_take('booking_link', v_appointment);
  if v_wait > 0 then
    raise exception 'rate_limited' using detail = v_wait::text;
  end if;

  perform public.access_log_public_view(v_doctor, 'appointment', v_appointment, v_patient, 'booking_link');
  return v_result;
end;
$$;

-- Datos mínimos para la página pública de autofactura, buscando por token.
-- Igual que en 20261207000000_access_log.sql (mismo tipo de retorno), pero
-- primero busca el cobro pagado y toma el límite; luego devuelve la fila y
-- registra la lectura.
-- Errores (mensaje): rate_limited (detail = segundos de espera).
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
  v_wait integer;
begin
  select tr.id, tr.doctor_id, tr.patient_id into v_transaction, v_doctor, v_patient
  from public.transactions tr
  where tr.invoice_token = p_token and tr.status = 'paid';

  if not found then
    return;
  end if;

  v_wait := public.link_rate_limit_take('invoice_link', v_transaction);
  if v_wait > 0 then
    raise exception 'rate_limited' using detail = v_wait::text;
  end if;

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

  perform public.access_log_public_view(v_doctor, 'transaction', v_transaction, v_patient, 'invoice_link');
end;
$$;

-- book_appointment, cancel_booking, booking_view y self_invoice_context
-- conservan execute para anon y authenticated; access_log_public_view sigue
-- sin execute para la app (create or replace no toca los permisos).
