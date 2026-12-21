-- =============================================================================
-- MedicOS · confianza del consentimiento y revocación desde el panel
-- (ADR 006, fase A, T-031.3)
--
-- Qué cambia:
--   1. Cuatro check nuevos en public.privacy_consents (ADR 006 §1 y §4):
--      in_clinic sin versión 'legacy'; in_clinic solo 'unverified'; 'legacy'
--      solo 'unverified'; una revocación solo en consultorio. Así ninguna fila
--      guardada puede hacer fallar el cálculo de confianza: los errores de
--      evaluación solo vienen de la configuración global (políticas). Las
--      filas existentes (backfill legacy y reservas en línea) los cumplen.
--   2. public.privacy_consent_trust(canal, verificación, versión): nivel de
--      confianza (3 consultorio, 2 en línea verificado, 1 en línea sin
--      verificar, 0 legacy). Otra combinación → invalid_consent_trust.
--   3. Dos funciones de política (preguntas legales abiertas, valor
--      provisional y conservador):
--        privacy_consent_restore_policy()    = 'in_clinic'
--        privacy_consent_revocation_erases() = false
--   4. public.privacy_consent_current(médico, paciente): id del evento que
--      decide el estado vigente (recorrido con resistencia, ADR 006 §3).
--   5. privacy_consent_needs_new (misma firma): valida las dos políticas al
--      inicio y, con 'reuse_previous', mira el evento que decide.
--   6. public.privacy_consent_revoke(paciente, versión): la primera escritura
--      del panel sobre privacy_consents. Solo el médico con sesión, sobre
--      pacientes de su consultorio; canal, evento, fecha, verificación y
--      recorded_by los fija la función. Idempotente.
--   7. purge_privacy_consents (misma firma): conserva siempre el evento que
--      decide y el más reciente de cada paciente que existe (ADR 006 §6).
--
-- Lo que no cambia:
--   - book_appointment (firma, errores y orden de validación). Ninguna
--     respuesta pública depende de si el paciente revocó (ADR 006 §5, R2).
--   - access_log: la revocación deja 'create consent' con origen 'app' y el
--     usuario como actor, por el trigger existente.
--   - Sin tablas ni columnas nuevas; sin datos personales nuevos (solo ids,
--     fechas y valores de catálogo). Sin campo de motivo ni texto libre.
--
-- Cambiar una política (ADR 006 §2, R6). Las respuestas legales (a), (b),
-- (d), (e) y (f) siguen abiertas; estos valores son provisionales:
--   - Restablecer tras revocación: migración nueva con "create or replace" de
--     public.privacy_consent_restore_policy() ('in_clinic' | 'verified' |
--     'any_booking'). Endurecer (hacia 'in_clinic') basta con esa línea.
--     Relajar NO: exige su propia tarea (efecto solo hacia adelante y nueva
--     prueba de la invariante de la purga). Otro valor → invalid_consent_policy
--     en reservas, revocación, estado vigente y purga.
--   - Revocar borra: solo está implementado false. Cualquier otro valor hace
--     fallar la revocación y la purga (invalid_consent_policy); borrar exige
--     su propia tarea.
--   - Espejo en el dominio: PRIVACY_CONSENT_RESTORE_POLICY en
--     src/lib/domain/privacy.ts (test:db comprueba que coinciden).
--
-- Despliegue: no cambia la firma de ninguna función existente; se puede
-- aplicar antes que la app (la app sin el botón simplemente no la llama).
-- Va después de 20261211000000_manual_patient_creation.sql.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Check nuevos (ADR 006 §1, §4; R1 y R5)
-- ---------------------------------------------------------------------------
alter table public.privacy_consents
  add constraint privacy_consents_in_clinic_not_legacy
    check (channel <> 'in_clinic' or notice_version <> 'legacy'),
  add constraint privacy_consents_in_clinic_unverified
    check (channel <> 'in_clinic' or verification = 'unverified'),
  add constraint privacy_consents_legacy_unverified
    check (notice_version <> 'legacy' or verification = 'unverified'),
  -- Quitar este check exige su propio ADR (canal nuevo de revocación, R5).
  add constraint privacy_consents_revoked_in_clinic
    check (event <> 'revoked' or channel = 'in_clinic');

-- ---------------------------------------------------------------------------
-- 2. Confianza de un evento (ADR 006 §1)
-- ---------------------------------------------------------------------------
-- 3 en consultorio · 2 en línea verificado · 1 en línea sin verificar · 0 legacy.
-- Cualquier otra combinación (también con nulos) falla cerrada.
-- Errores (mensaje): invalid_consent_trust.
create function public.privacy_consent_trust(p_channel text, p_verification text, p_notice_version text)
returns smallint
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_channel is null or p_verification is null or p_notice_version is null then
    raise exception 'invalid_consent_trust';
  end if;
  if p_channel = 'in_clinic' and p_verification = 'unverified' and p_notice_version <> 'legacy' then
    return 3;
  elsif p_channel = 'online_booking' and p_verification = 'verified' and p_notice_version <> 'legacy' then
    return 2;
  elsif p_channel = 'online_booking' and p_verification = 'unverified' and p_notice_version <> 'legacy' then
    return 1;
  elsif p_channel = 'online_booking' and p_verification = 'unverified' and p_notice_version = 'legacy' then
    return 0;
  end if;
  raise exception 'invalid_consent_trust';
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Políticas (ADR 006 §2). Provisionales; ver la cabecera para cambiarlas.
-- ---------------------------------------------------------------------------
-- (a) ¿Qué restablece un consentimiento tras una revocación?
-- 'in_clinic' (solo uno en consultorio) | 'verified' | 'any_booking'.
create function public.privacy_consent_restore_policy()
returns text
language sql
stable
set search_path = ''
as $$
  select 'in_clinic'
$$;

-- (b) ¿Revocar borra los registros anteriores? Solo false está implementado.
create function public.privacy_consent_revocation_erases()
returns boolean
language sql
stable
set search_path = ''
as $$
  select false
$$;

-- ---------------------------------------------------------------------------
-- 4. Estado vigente (ADR 006 §3)
-- ---------------------------------------------------------------------------
-- Id del evento que decide, o null sin eventos. Orden único (R4, el mismo que
-- la purga y, invertido, sortConsents del dominio): hora truncada a
-- milisegundos; a igual hora, granted antes que revoked (la revocación
-- prevalece); luego id. Recorrido: una revocación siempre decide y su
-- resistencia la fija la política; un granted decide solo si su confianza es
-- >= la resistencia actual (empieza en 0), y su resistencia es su confianza.
-- La política se valida al inicio, también sin eventos.
-- Errores (mensaje): invalid_consent_policy, invalid_consent_trust.
create function public.privacy_consent_current(p_doctor uuid, p_patient uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_revocation_resistance smallint;
  v_resistance smallint := 0;
  v_trust smallint;
  v_deciding uuid;
  r record;
begin
  v_revocation_resistance := case public.privacy_consent_restore_policy()
    when 'in_clinic' then 3
    when 'verified' then 2
    when 'any_booking' then 1
  end;
  if v_revocation_resistance is null then
    raise exception 'invalid_consent_policy';
  end if;

  for r in
    select c.id, c.event, c.channel, c.verification, c.notice_version
    from public.privacy_consents c
    where c.doctor_id = p_doctor and c.patient_id = p_patient
    order by date_trunc('milliseconds', c.occurred_at), (c.event = 'revoked'), c.id
  loop
    if r.event = 'revoked' then
      v_deciding := r.id;
      v_resistance := v_revocation_resistance;
    else
      v_trust := public.privacy_consent_trust(r.channel, r.verification, r.notice_version);
      if v_trust >= v_resistance then
        v_deciding := r.id;
        v_resistance := v_trust;
      end if;
    end if;
  end loop;

  return v_deciding;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. ¿Hace falta un evento nuevo en esta reserva? (misma firma)
-- ---------------------------------------------------------------------------
-- Valida las dos políticas primero (R1): un valor inválido hace fallar todas
-- las reservas por igual, con paciente nuevo o existente y con cualquier
-- política. Con 'reuse_previous' devuelve false solo si el evento que decide
-- es granted con la misma versión; si no hay, es revoked o es de otra
-- versión → true. El estado solo decide si se inserta un evento: la respuesta
-- de la reserva es la misma (R2).
-- Errores (mensaje): invalid_consent_policy.
create or replace function public.privacy_consent_needs_new(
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
  v_restore text := public.privacy_consent_restore_policy();
  v_deciding uuid;
  v_last record;
begin
  if v_policy is null or v_policy not in ('per_booking', 'reuse_previous') then
    raise exception 'invalid_consent_policy';
  end if;
  if v_restore is null or v_restore not in ('in_clinic', 'verified', 'any_booking') then
    raise exception 'invalid_consent_policy';
  end if;
  if coalesce(p_patient_is_new, true) or v_policy = 'per_booking' then
    return true;
  end if;

  -- reuse_previous
  v_deciding := public.privacy_consent_current(p_doctor, p_patient);
  if v_deciding is null then
    return true;
  end if;
  select c.event, c.notice_version into v_last
  from public.privacy_consents c
  where c.id = v_deciding;
  return not (v_last.event = 'granted' and v_last.notice_version = p_version);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Revocación desde el panel (ADR 006 §4)
-- ---------------------------------------------------------------------------
-- Registra que el paciente revocó su consentimiento, en persona, en el
-- consultorio. Devuelve el id del evento (el nuevo o, si el estado vigente ya
-- es revocó, el que decide, sin insertar).
-- Orden: políticas → sesión y consultorio → paciente del médico (fila
-- bloqueada for share) → versión del aviso → candado por médico (el mismo de
-- book_appointment) → ¿ya revocó? → insert.
-- Solo el paciente y la versión vienen de parámetros; canal 'in_clinic',
-- evento 'revoked', 'unverified', sin cita, fecha now() y
-- recorded_by = auth.uid() los fija la función.
-- Mismo error para paciente inexistente y de otro consultorio.
-- Errores (mensaje): invalid_consent_policy, not_allowed, patient_not_found,
-- notice_version_invalid.
create function public.privacy_consent_revoke(p_patient uuid, p_notice_version text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev_origin text := current_setting('medicos.access_origin', true);
  v_restore text := public.privacy_consent_restore_policy();
  v_erases boolean := public.privacy_consent_revocation_erases();
  v_user uuid := auth.uid();
  v_doctor uuid;
  v_current uuid;
  v_event text;
  v_id uuid;
begin
  perform set_config('medicos.access_origin', 'app', true);
  if v_restore is null or v_restore not in ('in_clinic', 'verified', 'any_booking')
     or v_erases is distinct from false then
    raise exception 'invalid_consent_policy';
  end if;

  v_doctor := public.current_doctor_id();
  if v_user is null or v_doctor is null then
    raise exception 'not_allowed';
  end if;

  perform 1 from public.patients p
  where p.id = p_patient and p.doctor_id = v_doctor
  for share;
  if not found then
    raise exception 'patient_not_found';
  end if;

  if not public.privacy_notice_accepts(p_notice_version) then
    raise exception 'notice_version_invalid';
  end if;

  -- Serializa con las reservas y con otra revocación del mismo consultorio.
  perform pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0));

  -- Idempotente: doble clic o dos pestañas no duplican la revocación.
  v_current := public.privacy_consent_current(v_doctor, p_patient);
  if v_current is not null then
    select c.event into v_event from public.privacy_consents c where c.id = v_current;
    if v_event = 'revoked' then
      perform set_config('medicos.access_origin', v_prev_origin, true); return v_current;
    end if;
  end if;

  insert into public.privacy_consents
    (doctor_id, patient_id, appointment_id, event, notice_version, channel, verification, recorded_by)
  values (v_doctor, p_patient, null, 'revoked', p_notice_version, 'in_clinic', 'unverified', v_user)
  returning id into v_id;

  perform set_config('medicos.access_origin', v_prev_origin, true); return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Purga según confianza (misma firma; ADR 006 §6)
-- ---------------------------------------------------------------------------
-- Valida las políticas al inicio (si una es inválida, falla la purga entera).
-- Borra por lotes un evento vencido solo si el paciente ya no existe, o si no
-- es el evento que decide (privacy_consent_current) ni el más reciente del
-- paciente (mismo orden que privacy_consent_current). Así purgar nunca cambia
-- el estado vigente de un paciente que existe. El trigger
-- privacy_consents_retention garantiza que nunca borre filas recientes.
-- Devuelve cuántas filas borró.
-- Errores (mensaje): invalid_consent_policy.
create or replace function public.purge_privacy_consents(p_limit integer default 10000)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_restore text := public.privacy_consent_restore_policy();
  v_erases boolean := public.privacy_consent_revocation_erases();
  v_count integer;
begin
  if v_restore is null or v_restore not in ('in_clinic', 'verified', 'any_booking')
     or v_erases is distinct from false then
    raise exception 'invalid_consent_policy';
  end if;

  delete from public.privacy_consents
  where id in (
    select c.id from public.privacy_consents c
    where c.occurred_at < now() - public.privacy_consent_retention()
      and (
        not exists (select 1 from public.patients p where p.id = c.patient_id)
        or (
          exists (
            select 1 from public.privacy_consents n
            where n.doctor_id = c.doctor_id and n.patient_id = c.patient_id
              and (date_trunc('milliseconds', n.occurred_at), n.event = 'revoked', n.id)
                > (date_trunc('milliseconds', c.occurred_at), c.event = 'revoked', c.id)
          )
          and c.id is distinct from public.privacy_consent_current(c.doctor_id, c.patient_id)
        )
      )
    order by c.occurred_at, c.id
    limit greatest(coalesce(p_limit, 10000), 0)
  );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Permisos
-- ---------------------------------------------------------------------------
-- Internas: ningún rol de la app ni service_role las ejecuta
-- (privacy_consent_current recibe el médico como parámetro).
revoke all on function public.privacy_consent_trust(text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.privacy_consent_restore_policy() from public, anon, authenticated, service_role;
revoke all on function public.privacy_consent_revocation_erases() from public, anon, authenticated, service_role;
revoke all on function public.privacy_consent_current(uuid, uuid) from public, anon, authenticated, service_role;

-- Revocación: solo el médico con sesión (el médico sale de current_doctor_id()).
revoke all on function public.privacy_consent_revoke(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.privacy_consent_revoke(uuid, text) to authenticated;

-- privacy_consent_needs_new y purge_privacy_consents conservan sus permisos
-- ("create or replace" con la misma firma no los toca): la primera, ninguno
-- para la app; la purga, solo service_role. book_appointment no cambia.
