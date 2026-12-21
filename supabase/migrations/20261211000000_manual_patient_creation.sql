-- =============================================================================
-- MedicOS · alta manual de pacientes desde el panel (T-032.1)
--
-- Qué agrega:
--   1. public.person_name_normalize(text): normaliza un nombre igual que
--      book_appointment (NFC, espacios repetidos a uno, sin espacios al inicio
--      ni al final). Pura.
--   2. public.person_input_error(...): las reglas de nombre, celular, correo y
--      fecha de nacimiento de book_appointment, en el mismo orden; devuelve el
--      código del primer error o null. Pura: recibe "hoy" como parámetro.
--   3. public.create_patient(...): alta manual del médico con sesión. Es
--      security invoker: corre con los permisos del médico, así que la RLS de
--      patients ("patients: solo del médico") limita la búsqueda de duplicados
--      y el insert a su propio consultorio. Valida en la base, toma el mismo
--      candado por médico que la reserva en línea y avisa de duplicados
--      probables (mismo consultorio, misma fecha de nacimiento y mismos 10
--      dígitos de celular) antes de crear. El médico confirma enviando los ids
--      que vio (p_acknowledged, 20 como máximo: el mismo tope que la lista de
--      coincidencias); se crea solo si todas las coincidencias actuales están
--      confirmadas.
--
-- Lo que no cambia:
--   - book_appointment queda igual (pasar a usar las funciones 1 y 2 es de
--     T-030).
--   - Bitácora (ADR 002): el trigger existente de patients registra el alta
--     ('create', origen 'app', actor auth.uid()). Un aviso de duplicado no
--     escribe nada y no deja línea.
--   - Consentimiento (ADR 005 y 006): create_patient no tiene parámetro de
--     consentimiento ni escribe en privacy_consents; la ficha nace "sin
--     consentimiento registrado".
--   - Sin tablas, columnas ni políticas nuevas; sin datos personales nuevos.
--
-- Errores (mensaje de la excepción): not_allowed, invalid_name,
-- invalid_phone, invalid_email, invalid_birth_date, too_many_acknowledged.
--
-- Despliegue: solo agrega funciones, no cambia ninguna firma existente. Va en
-- el mismo despliegue que la app; aplicarla antes que la app también es
-- seguro (nunca la app antes: el alta fallaría con un error genérico).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Normalización de nombres (la misma expresión que book_appointment)
-- ---------------------------------------------------------------------------
create function public.person_name_normalize(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(normalize(coalesce(p, ''), NFC), ' {2,}', ' ', 'g'), ' ')
$$;

-- ---------------------------------------------------------------------------
-- 2. Reglas de los datos de la persona (mismas reglas y orden que
--    book_appointment; ADR 004 §2). Nombres ya normalizados, correo ya sin
--    espacios en los extremos y en minúsculas.
-- ---------------------------------------------------------------------------
create function public.person_input_error(
  p_first text,
  p_last text,
  p_date_of_birth date,
  p_phone text,
  p_email text,
  p_today date
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- Letras latinas: A-Z, Latin-1 (sin × ni ÷) y Latin Extended-A (ADR 004 §2).
  c_name_re constant text :=
    '^[A-Za-zÀ-ÖØ-öø-ſ][A-Za-zÀ-ÖØ-öø-ſ ''’.-]*$';
  v_first text := coalesce(p_first, '');
  v_last text := coalesce(p_last, '');
  v_phone text := coalesce(p_phone, '');
  v_email text := coalesce(p_email, '');
begin
  if char_length(v_first) not between 2 and 80 or char_length(v_last) not between 2 and 80
     or v_first !~ c_name_re or v_last !~ c_name_re then
    return 'invalid_name';
  end if;

  -- Celular: +52 y 10 dígitos que no empiezan con 0 ni son todos iguales.
  if v_phone !~ '^\+52[1-9][0-9]{9}$' or v_phone ~ '^\+52([0-9])\1{9}$' then
    return 'invalid_phone';
  end if;

  if v_email <> '' and (
       length(v_email) > 254
       or v_email !~ '^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$'
     ) then
    return 'invalid_email';
  end if;

  -- Fecha de nacimiento: no posterior a hoy (en el consultorio); 120 años como máximo.
  if p_today is null or p_date_of_birth is null or p_date_of_birth > p_today
     or p_date_of_birth < (p_today - interval '120 years')::date then
    return 'invalid_birth_date';
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Alta manual (security invoker: la RLS de patients aplica a todo)
-- ---------------------------------------------------------------------------
-- Devuelve una fila 'created' con la ficha nueva, o una fila 'duplicate' por
-- cada coincidencia (orden created_at, id; tope 20) sin escribir nada.
create function public.create_patient(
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
security invoker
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

  -- Zona del consultorio (visible por RLS para el propio médico).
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
  -- Sin nulos: un null en el arreglo haría que "id <> all (v_ack)" nunca fuera verdadero
  -- y se crearía la ficha sin confirmar las coincidencias.
  v_ack := array_remove(v_ack, null);

  -- Mismo candado que book_appointment: serializa altas y reservas del consultorio.
  perform pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0));

  -- Duplicado probable: misma fecha de nacimiento y mismos 10 dígitos de celular
  -- (las fichas antiguas pueden guardar el celular con espacios). Se avisa si
  -- alguna coincidencia no está entre las confirmadas.
  if exists (
    select 1 from public.patients p
    where p.doctor_id = v_doctor
      and p.date_of_birth = p_date_of_birth
      and right(regexp_replace(p.phone, '[^0-9]', '', 'g'), 10) = right(p_phone, 10)
      and p.id <> all (v_ack)
  ) then
    return query
      select 'duplicate'::text, p.id, p.first_name, p.last_name, p.created_at
      from public.patients p
      where p.doctor_id = v_doctor
        and p.date_of_birth = p_date_of_birth
        and right(regexp_replace(p.phone, '[^0-9]', '', 'g'), 10) = right(p_phone, 10)
      order by p.created_at, p.id
      limit 20;
    perform set_config('medicos.access_origin', v_prev_origin, true); return;
  end if;

  insert into public.patients as np (doctor_id, first_name, last_name, date_of_birth, email, phone)
  values (v_doctor, v_first, v_last, p_date_of_birth, v_email, p_phone)
  returning np.id, np.created_at into v_id, v_created;

  perform set_config('medicos.access_origin', v_prev_origin, true);
  return query select 'created'::text, v_id, v_first, v_last, v_created;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Permisos: solo el médico con sesión (authenticated)
-- ---------------------------------------------------------------------------
-- Las dos funciones puras no leen datos; authenticated las necesita porque
-- create_patient corre con sus permisos.
revoke all on function public.person_name_normalize(text) from public, anon, service_role;
grant execute on function public.person_name_normalize(text) to authenticated;

revoke all on function public.person_input_error(text, text, date, text, text, date) from public, anon, service_role;
grant execute on function public.person_input_error(text, text, date, text, text, date) to authenticated;

revoke all on function public.create_patient(text, text, date, text, text, uuid[]) from public, anon, service_role;
grant execute on function public.create_patient(text, text, date, text, text, uuid[]) to authenticated;
