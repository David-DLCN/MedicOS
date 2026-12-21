-- =============================================================================
-- MedicOS · altas de pacientes solo por funciones (T-034.1)
--
-- Qué cambia:
--   1. patients: la política "for all" se separa en select, update y delete
--      (mismo filtro por médico). Sin política de insert y sin privilegio de
--      insert para anon ni authenticated: nadie crea fichas con un insert
--      directo desde la API.
--   2. public.create_patient(...): misma firma, mismas validaciones, mismo
--      candado por médico; pasa a security definer (ya no hay insert por
--      RLS). Sin RLS de respaldo: cada consulta filtra por el médico de la
--      sesión (current_doctor_id()).
--      Duplicados: el aviso y la regla de bloqueo usan el mismo conjunto, las
--      20 coincidencias más recientes (created_at desc, id desc). Se crea si
--      todas las mostradas están confirmadas.
--   3. public.load_sample_patients(p_rows jsonb): carga las fichas ficticias
--      de ejemplo (onboarding). Solo en un consultorio sin pacientes, de 1 a
--      200 filas, con las reglas de person_input_error y solo con datos del
--      juego demo (celular de la central ficticia 0000, correo vacío o del
--      dominio reservado example.com). El médico y los ids los pone la base:
--      devuelve la correspondencia entre la clave de cada fila y el id nuevo.
--      Cualquier fila mala: excepción genérica y no se escribe nada.
--   4. patients: el médico solo puede actualizar las columnas de datos de la
--      persona (nombre, apellidos, nacimiento, correo y celular); nunca el id,
--      el médico ni la fecha de alta. La bitácora y los consentimientos guardan
--      el id de la ficha y sobreviven a su borrado: un id no debe pasar nunca
--      a otra ficha.
--
-- Lo que no cambia:
--   - book_appointment (security definer) sigue creando fichas como hoy.
--   - Citas, cobros y facturas siguen con su política "for all".
--   - Bitácora (ADR 002): el trigger existente escribe una línea 'create' por
--     ficha, origen 'app', actor auth.uid() (el médico, también en definer).
--   - Consentimiento (ADR 005 y 006): ninguna de las dos funciones escribe en
--     privacy_consents.
--
-- Errores (mensaje): create_patient igual que antes (not_allowed,
-- invalid_name, invalid_phone, invalid_email, invalid_birth_date,
-- too_many_acknowledged); load_sample_patients: not_allowed,
-- sample_not_empty, invalid_sample.
--
-- Despliegue: inmediatamente ANTES de la app nueva, en el mismo despliegue.
-- Con la app anterior solo falla "Cargar ejemplos" (con su mensaje, sin dejar
-- nada a medias); el alta manual y la reserva funcionan en ambos órdenes.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. patients: sin insert directo
-- ---------------------------------------------------------------------------
drop policy "patients: solo del médico" on public.patients;

create policy "patients: el médico ve los suyos" on public.patients
  for select to authenticated
  using (doctor_id = public.current_doctor_id());
create policy "patients: el médico edita los suyos" on public.patients
  for update to authenticated
  using (doctor_id = public.current_doctor_id())
  with check (doctor_id = public.current_doctor_id());
create policy "patients: el médico borra los suyos" on public.patients
  for delete to authenticated
  using (doctor_id = public.current_doctor_id());

-- Defensa en profundidad: además de no tener política, sin el privilegio.
revoke insert on public.patients from public, anon, authenticated;

-- Update solo por columna (mismo patrón que doctors y clinics, T-021). Las
-- funciones security definer (book_appointment, create_patient) corren como
-- su dueño y no dependen de estos permisos.
revoke update on public.patients from public, anon, authenticated;
grant update (first_name, last_name, date_of_birth, email, phone) on public.patients to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Alta manual (security definer, filtro explícito por médico)
-- ---------------------------------------------------------------------------
-- Devuelve una fila 'created' con la ficha nueva, o una fila 'duplicate' por
-- cada una de las 20 coincidencias más recientes sin escribir nada.
create or replace function public.create_patient(
  p_first_name text,
  p_last_name text,
  p_date_of_birth date,
  p_phone text,
  p_email text,
  p_acknowledged uuid[] default '{}'
)
returns table (outcome text, patient_id uuid, first_name text, last_name text, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev_origin text := current_setting('medicos.access_origin', true);
  v_doctor uuid := public.current_doctor_id();
  v_time_zone text;
  v_today date;
  v_first text;
  v_last text;
  -- Correo: sin espacios en blanco al inicio ni al final, en minúsculas (como book_appointment).
  v_email text := lower(regexp_replace(coalesce(p_email, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  v_error text;
  v_ack uuid[] := coalesce(p_acknowledged, '{}');
  v_id uuid;
  v_created timestamptz;
begin
  perform set_config('medicos.access_origin', 'app', true);
  if v_doctor is null then raise exception 'not_allowed'; end if;

  -- Zona del consultorio del médico de la sesión.
  select c.time_zone into v_time_zone
  from public.doctors d join public.clinics c on c.id = d.clinic_id
  where d.id = v_doctor;
  if v_time_zone is null then raise exception 'not_allowed'; end if;
  v_today := (now() at time zone v_time_zone)::date;

  v_first := public.person_name_normalize(p_first_name);
  v_last := public.person_name_normalize(p_last_name);
  v_error := public.person_input_error(v_first, v_last, p_date_of_birth, p_phone, v_email, v_today);
  if v_error is not null then raise exception '%', v_error; end if;

  -- Tope de confirmaciones (MAX_DUPLICATE_CANDIDATES en la app): nunca hacen falta más
  -- ids que coincidencias se muestran. Se rechaza antes del candado y sin escribir nada.
  if cardinality(v_ack) > 20 then raise exception 'too_many_acknowledged'; end if;
  -- Sin nulos: un null en el arreglo haría que "id <> all (v_ack)" nunca fuera verdadero.
  v_ack := array_remove(v_ack, null);

  -- Mismo candado que book_appointment: serializa altas y reservas del consultorio.
  perform pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0));

  -- Duplicado probable: misma fecha de nacimiento y mismos 10 dígitos de celular
  -- (las fichas antiguas pueden guardar el celular con espacios). Aviso y regla
  -- sobre el mismo conjunto: las 20 coincidencias más recientes. Si alguna no
  -- está confirmada, se devuelven todas y no se escribe nada.
  return query
    with shown as (
      select p.id, p.first_name, p.last_name, p.created_at
      from public.patients p
      where p.doctor_id = v_doctor
        and p.date_of_birth = p_date_of_birth
        and right(regexp_replace(p.phone, '[^0-9]', '', 'g'), 10) = right(p_phone, 10)
      order by p.created_at desc, p.id desc
      limit 20
    )
    select 'duplicate'::text, sh.id, sh.first_name, sh.last_name, sh.created_at
    from shown sh
    where exists (select 1 from shown x where x.id <> all (v_ack))
    order by sh.created_at desc, sh.id desc;
  if found then perform set_config('medicos.access_origin', v_prev_origin, true); return; end if;

  insert into public.patients as np (doctor_id, first_name, last_name, date_of_birth, email, phone)
  values (v_doctor, v_first, v_last, p_date_of_birth, v_email, p_phone)
  returning np.id, np.created_at into v_id, v_created;

  perform set_config('medicos.access_origin', v_prev_origin, true);
  return query select 'created'::text, v_id, v_first, v_last, v_created;
end;
$$;

revoke all on function public.create_patient(text, text, date, text, text, uuid[]) from public, anon, service_role;
grant execute on function public.create_patient(text, text, date, text, text, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Fichas de ejemplo (onboarding)
-- ---------------------------------------------------------------------------
-- Recibe un arreglo JSON de fichas ficticias con las claves key (texto que la
-- app usa para enlazar citas y cobros; no es el id), first_name, last_name,
-- date_of_birth, email, phone y created_at. Cualquier otra clave se ignora: el
-- médico es siempre el de la sesión y el id lo genera la base. Devuelve una
-- fila (sample_key, patient_id) por ficha creada.
create function public.load_sample_patients(p_rows jsonb)
returns table (sample_key text, patient_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev_origin text := current_setting('medicos.access_origin', true);
  v_doctor uuid := public.current_doctor_id();
  v_time_zone text;
  v_today date;
begin
  perform set_config('medicos.access_origin', 'app', true);
  if v_doctor is null then raise exception 'not_allowed'; end if;

  select c.time_zone into v_time_zone
  from public.doctors d join public.clinics c on c.id = d.clinic_id
  where d.id = v_doctor;
  if v_time_zone is null then raise exception 'not_allowed'; end if;
  v_today := (now() at time zone v_time_zone)::date;

  -- Forma y tamaño antes del candado (SAMPLE_PATIENT_MAX en la app).
  if coalesce(jsonb_typeof(p_rows), '') <> 'array' then
    raise exception 'invalid_sample';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 200 then
    raise exception 'invalid_sample';
  end if;

  -- Mismo candado que create_patient y book_appointment.
  perform pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0));

  -- Solo en un consultorio vacío: un solo uso, no sustituye a create_patient.
  if exists (select 1 from public.patients p where p.doctor_id = v_doctor) then
    raise exception 'sample_not_empty';
  end if;

  begin
    -- Todas las filas válidas o ninguna, y solo datos del juego demo: celular
    -- "+52 NN 0000 NNNN" (central ficticia, forma y largo fijos; se guarda así)
    -- y correo vacío o de example.com. Nombres normalizados y correo en
    -- minúsculas. El alta no puede quedar en el futuro (margen de reloj).
    if exists (
      select 1
      from jsonb_to_recordset(p_rows) as r(
        key text, first_name text, last_name text, date_of_birth date, email text, phone text, created_at timestamptz
      )
      where r.key is null
         or char_length(r.key) not between 1 and 64
         or r.created_at is null
         or r.created_at < now() - interval '10 years'
         or r.created_at > now() + interval '5 minutes'
         or coalesce(r.phone, '') !~ '^\+52 [1-9][0-9] 0000 [0-9]{4}$'
         or lower(btrim(coalesce(r.email, ''))) !~ '^([a-z0-9._%+-]{1,64}@example\.com)?$'
         or public.person_input_error(
              public.person_name_normalize(r.first_name),
              public.person_name_normalize(r.last_name),
              r.date_of_birth,
              replace(r.phone, ' ', ''),
              lower(btrim(coalesce(r.email, ''))),
              v_today
            ) is not null
    ) or (
      select count(distinct r.key) <> count(*)
      from jsonb_to_recordset(p_rows) as r(key text)
    ) then
      raise exception 'invalid_sample';
    end if;

    -- Ids nuevos de la base (src se materializa una vez: cada clave conserva su id).
    return query
      with src as materialized (
        select
          r.key,
          gen_random_uuid() as new_id,
          public.person_name_normalize(r.first_name) as first_name,
          public.person_name_normalize(r.last_name) as last_name,
          r.date_of_birth,
          lower(btrim(coalesce(r.email, ''))) as email,
          r.phone,
          r.created_at
        from jsonb_to_recordset(p_rows) as r(
          key text, first_name text, last_name text, date_of_birth date, email text, phone text, created_at timestamptz
        )
      ),
      ins as (
        insert into public.patients (id, doctor_id, first_name, last_name, date_of_birth, email, phone, created_at)
        select src.new_id, v_doctor, src.first_name, src.last_name, src.date_of_birth, src.email, src.phone, src.created_at
        from src
        returning id
      )
      select src.key, ins.id from src join ins on ins.id = src.new_id;
    perform set_config('medicos.access_origin', v_prev_origin, true);
  exception when others then
    -- Sin detalle: ni qué fila ni por qué.
    raise exception 'invalid_sample';
  end;
end;
$$;

revoke all on function public.load_sample_patients(jsonb) from public, anon, service_role;
grant execute on function public.load_sample_patients(jsonb) to authenticated;
