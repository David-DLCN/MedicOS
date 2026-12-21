-- T-027.1 · Tiempo máximo por consulta para los roles de la API (ADR 007, capa 4).
--
-- Por qué: una consulta larga, venga de Next o de la API directa de Supabase con la llave
-- pública, ocupa una conexión. Con un tope por rol, Postgres la corta (error 57014).
-- Los valores coinciden con los de fábrica de Supabase; aquí quedan explícitos, versionados
-- y probados (cambiarlos en el panel sin migración queda prohibido, ADR 007).
--
-- No se tocan service_role, postgres ni authenticator: las migraciones y las purgas de
-- pg_cron corren como postgres y no deben quedar limitadas.
-- La espera de candados (pg_advisory_xact_lock por médico) cuenta dentro del tiempo.
-- Idempotente: volver a correrla deja los mismos valores.

-- Visitantes sin sesión (reserva pública, enlaces con token, directorio): 3 s.
alter role anon set statement_timeout = '3s';

-- Médicos con sesión (panel, alta de pacientes, datos de muestra): 8 s.
alter role authenticated set statement_timeout = '8s';

-- PostgREST lee la configuración de los roles al recargar: que la tome sin reiniciar.
notify pgrst, 'reload config';
