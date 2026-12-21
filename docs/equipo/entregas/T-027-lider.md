# T-027 · Protección en el borde (líder técnico)

**Fecha:** 2026-12-21 · **Estado:** hecha la parte de código; T-027.5 y T-027.6 esperan al dueño.

## Qué cambia

- ADR 007 (aceptado): capas de protección, de la plataforma hacia la base.
- Migración `20261214000000_role_statement_timeouts.sql`: `anon` 3 s y `authenticated` 8 s.
- `maxDuration = 15` en el layout raíz y en los tres `route.ts`.
- Guía para el dueño: `docs/despliegue/vercel.md`.
- Pruebas: `tests/db/role-timeouts.db.test.ts` y `tests/deploy/edge-protection.test.ts`.
- `docs/arquitectura.md` con la sección "Protección en el borde" (T-027.7).

## Orden de despliegue

La migración nueva va **antes del primer despliegue público**. No cambia firmas ni depende del código;
se aplica en cualquier momento después de `20261213000000`.

## Decisiones (reversibles)

- **Sin `vercel.json` por ahora:** lo único que aportaría es la región de funciones, y depende de la
  región de Supabase (pregunta al dueño). Sin `headers` ni `rewrites`, para no pisar la CSP de T-007.
- **Sin caché de páginas HTML:** el nonce de la CSP obliga a generarlas por petición y los enlaces con
  token muestran datos de pacientes.
- **Umbrales del firewall fuera del repositorio:** el repo es público. La guía nombra las reglas y el
  criterio; los números se entregaron en el resumen al jefe del equipo.
- **3 s / 8 s:** las funciones públicas medidas tardan menos de 25 ms (menos del 1 % del límite).
- **`/login` en las reglas del firewall:** Auth se llama desde el servidor y Supabase ve la IP de Vercel.

## Sin verificar

- La documentación de Vercel no se pudo consultar (red del entorno). Todo lo de Hobby vs Pro y los
  nombres de menús en la guía está marcado como **NO VERIFICADO**.
- Que el SQL Editor de Supabase acepte `alter role` sobre `anon` y `authenticated`.

## Preguntas para el dueño

1. ¿Hobby o Pro? ¿Hobby permite uso comercial? ¿El plan permite reglas de frecuencia en el firewall?
2. ¿Región del proyecto de Supabase? (desbloquea T-027.5)
3. ¿Dominio?
4. ¿Vistas previas en modo demo (recomendado)?
5. ¿Existe ya el proyecto de producción y qué migraciones tiene?
6. ¿Registro de médicos abierto o por invitación durante el piloto?
7. ¿Proveedor de correo para Supabase Auth?
8. Para su abogado: ¿el aviso de privacidad debe mencionar a Vercel y Supabase como encargados?

## Pendiente

- T-027.5 (`vercel.json` con la región) y T-027.6 (reglas en el panel y verificación en producción).
- Posible tarea nueva: captcha en `/login` o reenvío de la IP del cliente a Auth (junto con T-028).
