-- =============================================================================
-- MedicOS · citas, cobros y facturas con el criterio de patients (T-036.1)
--
-- Qué cambia:
--   1. appointments, transactions, invoices: la política "for all" se separa en
--      select, update y delete (mismo filtro por médico). Sin política ni
--      privilegio de insert para anon ni authenticated: las filas solo las crean
--      funciones security definer, y el id siempre lo pone la base.
--   2. Update solo por columna:
--        appointments: consultation_type_id, starts_at, ends_at, status,
--          modality, reminder_sent_at, reminder_confirmed_at, cancelled_at.
--        transactions: amount, status, method, settled_at.
--        invoices: ninguna (una factura emitida no se edita).
--      Fuera quedan los ids, el médico, el paciente, las referencias, los
--      tokens de los enlaces públicos y las fechas de alta.
--   3. public.load_sample_data(p_data jsonb): carga en una sola transacción el
--      juego ficticio de ejemplo (fichas, citas, cobros y facturas). Las filas
--      se enlazan por claves de ejemplo; la base crea los ids, resuelve los
--      tipos de consulta por nombre y toma el paciente de la cita o del cobro.
--      Solo en un consultorio sin fichas, citas, cobros ni facturas y solo con
--      datos del juego demo. Todo o nada; errores genéricos.
--   4. Se elimina public.load_sample_patients(jsonb): la reemplaza la anterior.
--   5. public.current_doctor_id(): misma firma y cuerpo, con search_path vacío.
--   6. patients, appointments, transactions, invoices: sin truncate, references
--      ni trigger para la API, y sin select ni delete para anon.
--
-- Sin columnas, NOT NULL, check ni unique nuevos: se aplica sobre una base con
-- filas existentes sin tocarlas.
--
-- Lo que no cambia:
--   - book_appointment y cancel_booking (security definer) siguen creando y
--     cancelando citas como hoy; corren como su dueño.
--   - Bitácora (ADR 002): los triggers existentes escriben una línea 'create'
--     por fila, origen 'app', actor el médico.
--   - Consentimiento (ADR 005 y 006): la carga no escribe en privacy_consents.
--   - service_role conserva sus privilegios de tabla (criterio de T-034).
--
-- Errores (mensaje) de load_sample_data: not_allowed, sample_not_empty,
-- invalid_sample.
--
-- Despliegue: inmediatamente ANTES de la app nueva, en el mismo despliegue.
-- Con la app anterior solo falla "Cargar ejemplos" en su primer paso, sin
-- escribir nada; el alta manual, la reserva y el panel funcionan en ambos
-- órdenes.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Sin insert directo en citas, cobros y facturas
-- ---------------------------------------------------------------------------
drop policy "appointments: solo del médico" on public.appointments;
create policy "appointments: el médico ve las suyas" on public.appointments
  for select to authenticated
  using (doctor_id = public.current_doctor_id());
create policy "appointments: el médico edita las suyas" on public.appointments
  for update to authenticated
  using (doctor_id = public.current_doctor_id())
  with check (doctor_id = public.current_doctor_id());
create policy "appointments: el médico borra las suyas" on public.appointments
  for delete to authenticated
  using (doctor_id = public.current_doctor_id());

drop policy "transactions: solo del médico" on public.transactions;
create policy "transactions: el médico ve los suyos" on public.transactions
  for select to authenticated
  using (doctor_id = public.current_doctor_id());
create policy "transactions: el médico edita los suyos" on public.transactions
  for update to authenticated
  using (doctor_id = public.current_doctor_id())
  with check (doctor_id = public.current_doctor_id());
create policy "transactions: el médico borra los suyos" on public.transactions
  for delete to authenticated
  using (doctor_id = public.current_doctor_id());

drop policy "invoices: solo del médico" on public.invoices;
create policy "invoices: el médico ve las suyas" on public.invoices
  for select to authenticated
  using (doctor_id = public.current_doctor_id());
create policy "invoices: el médico edita las suyas" on public.invoices
  for update to authenticated
  using (doctor_id = public.current_doctor_id())
  with check (doctor_id = public.current_doctor_id());
create policy "invoices: el médico borra las suyas" on public.invoices
  for delete to authenticated
  using (doctor_id = public.current_doctor_id());

-- Defensa en profundidad: además de no tener política, sin el privilegio.
revoke insert on public.appointments, public.transactions, public.invoices from public, anon, authenticated;

-- Privilegios por defecto que la app no usa (mismo criterio que doctors y clinics, 20261206):
-- nadie de la API vacía, referencia ni pone triggers en estas tablas, y anon no tiene políticas
-- en ninguna de las cuatro. Los caminos de visitantes (reserva, enlace de cita, autofactura) son
-- funciones security definer y no dependen de estos privilegios.
revoke truncate, references, trigger
  on public.patients, public.appointments, public.transactions, public.invoices
  from public, anon, authenticated;
revoke select, delete
  on public.patients, public.appointments, public.transactions, public.invoices
  from public, anon;

-- ---------------------------------------------------------------------------
-- 2. Update solo por columna (mismo patrón que doctors, clinics y patients)
-- ---------------------------------------------------------------------------
revoke update on public.appointments, public.transactions, public.invoices from public, anon, authenticated;
grant update (
  consultation_type_id, starts_at, ends_at, status, modality, reminder_sent_at, reminder_confirmed_at, cancelled_at
) on public.appointments to authenticated;
grant update (amount, status, method, settled_at) on public.transactions to authenticated;
-- invoices: ninguna columna editable (la política de update queda para cuando se abra alguna).

-- ---------------------------------------------------------------------------
-- 3. Datos de ejemplo (onboarding), en una sola transacción
-- ---------------------------------------------------------------------------
-- Recibe un objeto con cuatro arreglos (patients, appointments, transactions,
-- invoices). Cada fila trae una clave de ejemplo (key, texto de 1 a 64, única en
-- su arreglo) y sus referencias por clave:
--   cita   → patient_key y consultation_type (nombre de un tipo del médico);
--   cobro  → appointment_key (el paciente sale de la cita);
--   factura → transaction_key (el paciente sale del cobro; solo cobros pagados).
-- Cualquier otra clave (ids, doctor_id, tokens, moneda) se ignora. Devuelve
-- cuántas filas creó en cada tabla.
create function public.load_sample_data(p_data jsonb)
returns table (patients integer, appointments integer, transactions integer, invoices integer)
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
  v_patients jsonb;
  v_appointments jsonb;
  v_transactions jsonb;
  v_invoices jsonb;
  v_types jsonb;
  v_patient_ids jsonb;
  v_appointment_ids jsonb;
  v_transaction_ids jsonb;
  -- Ventana de fechas del juego (se mueve a la semana actual).
  v_oldest timestamptz := now() - interval '1 year';
  v_latest_past timestamptz := now() + interval '5 minutes';
  v_latest_future timestamptz := now() + interval '90 days';
  -- Correo vacío o del dominio reservado de ejemplo (igual que las fichas).
  c_email constant text := '^([a-z0-9._%+-]{1,64}@example\.com)?$';
begin
  perform set_config('medicos.access_origin', 'app', true);
  if v_doctor is null then raise exception 'not_allowed'; end if;

  select c.time_zone into v_time_zone
  from public.doctors d join public.clinics c on c.id = d.clinic_id
  where d.id = v_doctor;
  if v_time_zone is null then raise exception 'not_allowed'; end if;
  v_today := (now() at time zone v_time_zone)::date;

  -- Forma y tamaño antes del candado (topes reflejados en sample-rows.ts).
  if coalesce(jsonb_typeof(p_data), '') <> 'object' then raise exception 'invalid_sample'; end if;
  v_patients := p_data -> 'patients';
  v_appointments := p_data -> 'appointments';
  v_transactions := p_data -> 'transactions';
  v_invoices := p_data -> 'invoices';
  if coalesce(jsonb_typeof(v_patients), '') <> 'array'
     or coalesce(jsonb_typeof(v_appointments), '') <> 'array'
     or coalesce(jsonb_typeof(v_transactions), '') <> 'array'
     or coalesce(jsonb_typeof(v_invoices), '') <> 'array'
     or jsonb_array_length(v_patients) not between 1 and 200
     or jsonb_array_length(v_appointments) > 2500
     or jsonb_array_length(v_transactions) > 2000
     or jsonb_array_length(v_invoices) > 800 then
    raise exception 'invalid_sample';
  end if;

  -- Mismo candado que create_patient y book_appointment.
  perform pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0));

  -- Solo en un consultorio vacío: un solo uso, no sustituye al alta normal.
  if exists (select 1 from public.patients x where x.doctor_id = v_doctor)
     or exists (select 1 from public.appointments x where x.doctor_id = v_doctor)
     or exists (select 1 from public.transactions x where x.doctor_id = v_doctor)
     or exists (select 1 from public.invoices x where x.doctor_id = v_doctor) then
    raise exception 'sample_not_empty';
  end if;

  -- Tipos de consulta del médico por nombre (si se repite un nombre, el activo).
  select jsonb_object_agg(t.name, t.id) into v_types
  from (
    select distinct on (ct.name) ct.name, ct.id
    from public.consultation_types ct
    where ct.doctor_id = v_doctor
    order by ct.name, ct.active desc, ct.id
  ) t;

  begin
    -- -----------------------------------------------------------------------
    -- Validación de todo el juego antes de escribir (todo o nada)
    -- -----------------------------------------------------------------------
    -- Fichas: reglas de person_input_error y solo datos del juego demo
    -- (celular "+52 NN 0000 NNNN" de la central ficticia, correo vacío o de
    -- example.com). El alta no puede quedar en el futuro.
    if exists (
      select 1
      from jsonb_to_recordset(v_patients) as r(
        key text, first_name text, last_name text, date_of_birth date, email text, phone text, created_at timestamptz
      )
      where r.key is null
         or char_length(r.key) not between 1 and 64
         or r.created_at is null
         or r.created_at < now() - interval '10 years'
         or r.created_at > v_latest_past
         or coalesce(r.phone, '') !~ '^\+52 [1-9][0-9] 0000 [0-9]{4}$'
         or lower(btrim(coalesce(r.email, ''))) !~ c_email
         or public.person_input_error(
              public.person_name_normalize(r.first_name),
              public.person_name_normalize(r.last_name),
              r.date_of_birth,
              replace(r.phone, ' ', ''),
              lower(btrim(coalesce(r.email, ''))),
              v_today
            ) is not null
    ) or (
      select count(distinct r.key) <> count(*) from jsonb_to_recordset(v_patients) as r(key text)
    ) then
      raise exception 'invalid_sample';
    end if;

    -- Citas: ficha y tipo resueltos, fechas en la ventana, recordatorios en el
    -- pasado y folio externo nulo o con la forma del demo.
    if exists (
      with p as materialized (
        select r.key from jsonb_to_recordset(v_patients) as r(key text)
      ),
      a as materialized (
        select *
        from jsonb_to_recordset(v_appointments) as r(
          key text, patient_key text, consultation_type text, starts_at timestamptz, ends_at timestamptz,
          status public.appointment_status, modality public.consultation_modality, channel public.booking_channel,
          external_booking_id text, reminder_sent_at timestamptz, reminder_confirmed_at timestamptz
        )
      )
      select 1
      from a left join p on p.key = a.patient_key
      where p.key is null
         or a.key is null
         or char_length(a.key) not between 1 and 64
         or a.consultation_type is null
         or not coalesce(v_types ? a.consultation_type, false)
         or a.starts_at is null or a.ends_at is null
         or a.starts_at < v_oldest or a.starts_at > v_latest_future
         or a.ends_at <= a.starts_at or a.ends_at > a.starts_at + interval '12 hours'
         or a.status is null or a.modality is null or a.channel is null
         or (a.external_booking_id is not null and a.external_booking_id !~ '^DOC-[0-9]{7}$')
         or (a.reminder_sent_at is not null and a.reminder_sent_at not between v_oldest and v_latest_past)
         or (a.reminder_confirmed_at is not null and (
               a.reminder_sent_at is null
               or a.reminder_confirmed_at < a.reminder_sent_at
               or a.reminder_confirmed_at > v_latest_past))
    ) or (
      select count(distinct r.key) <> count(*) from jsonb_to_recordset(v_appointments) as r(key text)
    ) then
      raise exception 'invalid_sample';
    end if;

    -- Cobros: una cita del juego (a lo más un cobro por cita), monto en rango
    -- y fechas en el pasado.
    if exists (
      with a as materialized (
        select r.key from jsonb_to_recordset(v_appointments) as r(key text)
      ),
      t as materialized (
        select *
        from jsonb_to_recordset(v_transactions) as r(
          key text, appointment_key text, amount integer, status public.payment_status,
          method public.payment_method, created_at timestamptz, settled_at timestamptz
        )
      )
      select 1
      from t left join a on a.key = t.appointment_key
      where a.key is null
         or t.key is null
         or char_length(t.key) not between 1 and 64
         or t.amount is null or t.amount not between 0 and 1000000
         or t.status is null or t.method is null
         or t.created_at is null or t.created_at not between v_oldest and v_latest_past
         or (t.settled_at is not null and t.settled_at not between v_oldest and v_latest_past)
    ) or (
      select count(distinct r.key) <> count(*) or count(distinct r.appointment_key) <> count(*)
      from jsonb_to_recordset(v_transactions) as r(key text, appointment_key text)
    ) then
      raise exception 'invalid_sample';
    end if;

    -- Facturas: un cobro pagado del juego (a lo más una por cobro), receptor
    -- ficticio (RFC con prefijo DEMO o DEM, correo vacío o de example.com) y
    -- montos en rango.
    if exists (
      with t as materialized (
        select r.key, r.status
        from jsonb_to_recordset(v_transactions) as r(key text, status public.payment_status)
      ),
      i as materialized (
        select *
        from jsonb_to_recordset(v_invoices) as r(
          key text, transaction_key text, folio text, uuid text, issued_at timestamptz,
          receiver_rfc text, receiver_name text, receiver_tax_regime text, receiver_postal_code text,
          receiver_cfdi_use text, receiver_email text, subtotal_amount integer, isr_withheld integer
        )
      )
      select 1
      from i left join t on t.key = i.transaction_key
      where t.key is null
         or t.status is distinct from 'paid'
         or i.key is null
         or char_length(i.key) not between 1 and 64
         or coalesce(i.folio, '') !~ '^[A-Z]{1,4}-[0-9]{1,9}$'
         or coalesce(i.uuid, '') !~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$'
         or i.issued_at is null or i.issued_at not between v_oldest and v_latest_past
         or coalesce(i.receiver_rfc, '') !~ '^DEMO?[0-9]{6}XX[0-9]$'
         or i.receiver_name is null or char_length(btrim(i.receiver_name)) not between 1 and 254
         or coalesce(i.receiver_tax_regime, '') !~ '^[0-9]{3}$'
         or coalesce(i.receiver_postal_code, '') !~ '^[0-9]{5}$'
         or coalesce(i.receiver_cfdi_use, '') !~ '^[A-Z][0-9]{2}$'
         or coalesce(i.receiver_email, '') !~ c_email
         or i.subtotal_amount is null or i.subtotal_amount not between 0 and 1000000
         or i.isr_withheld is null or i.isr_withheld not between 0 and i.subtotal_amount
    ) or (
      select count(distinct r.key) <> count(*) or count(distinct r.transaction_key) <> count(*)
      from jsonb_to_recordset(v_invoices) as r(key text, transaction_key text)
    ) then
      raise exception 'invalid_sample';
    end if;

    -- -----------------------------------------------------------------------
    -- Escritura: ids nuevos de la base (cada src se materializa una vez, así
    -- cada clave conserva su id) y médico de la sesión en cada fila.
    -- -----------------------------------------------------------------------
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
      from jsonb_to_recordset(v_patients) as r(
        key text, first_name text, last_name text, date_of_birth date, email text, phone text, created_at timestamptz
      )
    ),
    ins as (
      insert into public.patients (id, doctor_id, first_name, last_name, date_of_birth, email, phone, created_at)
      select src.new_id, v_doctor, src.first_name, src.last_name, src.date_of_birth, src.email, src.phone, src.created_at
      from src
      returning id
    )
    select jsonb_object_agg(src.key, ins.id) into v_patient_ids
    from src join ins on ins.id = src.new_id;

    with src as materialized (
      select
        r.key,
        gen_random_uuid() as new_id,
        (v_patient_ids ->> r.patient_key)::uuid as patient_id,
        (v_types ->> r.consultation_type)::uuid as consultation_type_id,
        r.starts_at, r.ends_at, r.status, r.modality, r.channel,
        r.external_booking_id, r.reminder_sent_at, r.reminder_confirmed_at
      from jsonb_to_recordset(v_appointments) as r(
        key text, patient_key text, consultation_type text, starts_at timestamptz, ends_at timestamptz,
        status public.appointment_status, modality public.consultation_modality, channel public.booking_channel,
        external_booking_id text, reminder_sent_at timestamptz, reminder_confirmed_at timestamptz
      )
    ),
    ins as (
      insert into public.appointments (
        id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, modality, channel,
        external_booking_id, reminder_sent_at, reminder_confirmed_at
      )
      select src.new_id, v_doctor, src.patient_id, src.consultation_type_id, src.starts_at, src.ends_at,
             src.status, src.modality, src.channel, src.external_booking_id, src.reminder_sent_at,
             src.reminder_confirmed_at
      from src
      returning id
    )
    select coalesce(jsonb_object_agg(src.key, ins.id), '{}'::jsonb) into v_appointment_ids
    from src join ins on ins.id = src.new_id;

    -- El paciente del cobro es el de su cita (ya guardada, del mismo médico).
    with src as materialized (
      select
        r.key,
        gen_random_uuid() as new_id,
        ap.id as appointment_id,
        ap.patient_id,
        r.amount, r.status, r.method, r.created_at, r.settled_at
      from jsonb_to_recordset(v_transactions) as r(
        key text, appointment_key text, amount integer, status public.payment_status,
        method public.payment_method, created_at timestamptz, settled_at timestamptz
      )
      join public.appointments ap
        on ap.id = (v_appointment_ids ->> r.appointment_key)::uuid and ap.doctor_id = v_doctor
    ),
    ins as (
      insert into public.transactions (id, doctor_id, appointment_id, patient_id, amount, status, method, created_at, settled_at)
      select src.new_id, v_doctor, src.appointment_id, src.patient_id, src.amount, src.status, src.method,
             src.created_at, src.settled_at
      from src
      returning id
    )
    select coalesce(jsonb_object_agg(src.key, ins.id), '{}'::jsonb) into v_transaction_ids
    from src join ins on ins.id = src.new_id;

    -- El paciente de la factura es el de su cobro.
    insert into public.invoices (
      doctor_id, transaction_id, patient_id, folio, uuid, issued_at, receiver_rfc, receiver_name,
      receiver_tax_regime, receiver_postal_code, receiver_cfdi_use, receiver_email, subtotal_amount, isr_withheld
    )
    select v_doctor, tx.id, tx.patient_id, r.folio, r.uuid, r.issued_at, r.receiver_rfc, btrim(r.receiver_name),
           r.receiver_tax_regime, r.receiver_postal_code, r.receiver_cfdi_use, r.receiver_email,
           r.subtotal_amount, r.isr_withheld
    from jsonb_to_recordset(v_invoices) as r(
      transaction_key text, folio text, uuid text, issued_at timestamptz,
      receiver_rfc text, receiver_name text, receiver_tax_regime text, receiver_postal_code text,
      receiver_cfdi_use text, receiver_email text, subtotal_amount integer, isr_withheld integer
    )
    join public.transactions tx
      on tx.id = (v_transaction_ids ->> r.transaction_key)::uuid and tx.doctor_id = v_doctor;

    -- Cada fila validada debe haberse escrito (ninguna referencia perdida).
    if (select count(*) from public.appointments x where x.doctor_id = v_doctor) <> jsonb_array_length(v_appointments)
       or (select count(*) from public.transactions x where x.doctor_id = v_doctor) <> jsonb_array_length(v_transactions)
       or (select count(*) from public.invoices x where x.doctor_id = v_doctor) <> jsonb_array_length(v_invoices) then
      raise exception 'invalid_sample';
    end if;
  exception when others then
    -- Sin detalle: ni qué fila ni por qué. Lo escrito en el bloque se revierte.
    raise exception 'invalid_sample';
  end;

  perform set_config('medicos.access_origin', v_prev_origin, true);
  return query select
    jsonb_array_length(v_patients),
    jsonb_array_length(v_appointments),
    jsonb_array_length(v_transactions),
    jsonb_array_length(v_invoices);
end;
$$;

revoke all on function public.load_sample_data(jsonb) from public, anon, service_role;
grant execute on function public.load_sample_data(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. La carga anterior (solo fichas) deja de existir
-- ---------------------------------------------------------------------------
-- Una app anterior que la llame falla en su primer paso, sin escribir nada.
drop function public.load_sample_patients(jsonb);

-- ---------------------------------------------------------------------------
-- 5. current_doctor_id(): search_path vacío (cuerpo ya calificado)
-- ---------------------------------------------------------------------------
create or replace function public.current_doctor_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.doctors where user_id = auth.uid()
$$;

revoke all on function public.current_doctor_id() from public, anon;
grant execute on function public.current_doctor_id() to authenticated;
