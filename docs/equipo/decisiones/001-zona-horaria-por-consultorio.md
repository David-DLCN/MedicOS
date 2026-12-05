# 001 · Zona horaria IANA por consultorio

**Fecha:** 2026-12-04 · **Estado:** aceptada (T-001) · **Afecta a:** dominio, backend-supabase, frontend, qa

## Contexto

- `src/lib/config.ts` fija `timeZone` ("America/Monterrey" en vivo, "UTC" en demo) y
  `utcOffsetMinutes` (-360 / 0) para **toda la aplicación**.
- `src/lib/domain/dates.ts` desplaza instantes con ese desfase fijo; `addDays` suma 24 h exactas;
  `availability.ts` calcula los horarios como `inicio del día + minutos`. Con un desfase fijo y
  días de 24 h, todo falla en zonas con horario de verano.
- Tijuana (`America/Tijuana`, UTC−8/−7) y Ciudad Juárez (`America/Ciudad_Juarez`, UTC−7/−6)
  siguen el horario de verano de EE. UU. (2026: 8 de marzo y 1 de noviembre). Monterrey,
  Chihuahua y Hermosillo no tienen horario de verano, pero sus desfases son distintos.
- La base de datos **ya guarda** `clinics.time_zone` (default `'America/Monterrey'`, migración
  `20261201000000_online_booking.sql`) y `book_appointment` ya valida el horario con
  `p_starts_at at time zone d.time_zone`: la regla SQL es correcta con zonas IANA. Lo que falta:
  la columna no tiene validación, la app no la lee y las funciones públicas no la devuelven.
- Las páginas públicas muestran médicos de **distintos consultorios en la misma petición**
  (directorio, inicio), así que una zona global por proceso es incorrecta por diseño.
- `qa` montará Vitest (T-004): la API de fechas debe ser pura y fácil de probar.

## Opciones

1. **Seguir con desfase fijo, pero por consultorio** (columna `utc_offset_minutes`). Barato, pero
   sigue mal en Tijuana y Juárez medio año. Descartada.
2. **Librería de zonas** (`date-fns-tz`, `luxon`, `@js-temporal/polyfill`). Correcta, pero agrega
   peso al cliente (el widget de reserva corre en el navegador) y otra API que aprender. `Temporal`
   nativo aún no está en todos los navegadores objetivo. Descartada por ahora.
3. **Intl nativo + zona explícita en cada llamada.** `Intl.DateTimeFormat#formatToParts` ya trae
   la base de datos de zonas (tzdata) en Node y en los navegadores. Las funciones de `dates.ts`
   reciben la zona como **último argumento obligatorio**. **Elegida.**
4. Zona en un contexto global (React context / `AsyncLocalStorage`). Menos cambios en las
   llamadas, pero mezcla servidor y cliente, esconde la dependencia y complica las pruebas.
   Descartada.

## Decisión

1. **Fuente de verdad:** `clinics.time_zone` (texto IANA). Se valida con un `check` contra una
   lista permitida de zonas de México. La demo usa `"UTC"` (constante `DEMO_TIME_ZONE`), que **no**
   está permitida en la base de datos: así la demo se ve igual que hoy.
2. **Lista permitida** (canónicas de tzdata ≥ 2022g; `src/lib/domain/time-zones.ts` y el `check`
   SQL deben coincidir):

   | Zona IANA | Regla vigente | Ciudades del catálogo |
   |---|---|---|
   | `America/Tijuana` | UTC−8, verano de EE. UU. | Todo B.C. |
   | `America/Hermosillo` | UTC−7 fijo | Todo SON |
   | `America/Mazatlan` | UTC−7 fijo | B.C.S., SIN, NAY (salvo Bahía de Banderas) |
   | `America/Ciudad_Juarez` | UTC−7, verano de EE. UU. | Ciudad Juárez |
   | `America/Ojinaga` | UTC−6, verano de EE. UU. | (frontera de CHIH; sin ciudad en el catálogo) |
   | `America/Chihuahua` | UTC−6 fijo | Resto de CHIH |
   | `America/Matamoros` | UTC−6, verano de EE. UU. | Reynosa, Matamoros, Nuevo Laredo, Río Bravo (TAMPS); Piedras Negras, Acuña (COAH) |
   | `America/Monterrey` | UTC−6 fijo | N.L., resto de COAH y TAMPS, DGO |
   | `America/Bahia_Banderas` | UTC−6 fijo | Bahía de Banderas |
   | `America/Mexico_City` | UTC−6 fijo | Centro y sur (resto de estados, incluido ZAC) |
   | `America/Merida` | UTC−6 fijo | YUC, CAMP |
   | `America/Cancun` | UTC−5 fijo | Q. ROO |

   Ojo: "Matamoros, COAH" (zona `America/Monterrey`) no es "Matamoros, TAMPS". El dominio debe
   comprobar la tabla contra `zone1970.tab` antes de cerrarla.
3. **Asignación:** la zona se **deduce de la ciudad** del catálogo (`timeZoneForCity`) al crear el
   consultorio y cada vez que cambia la ciudad en Ajustes. El médico no elige un dato técnico
   (pendiente de confirmar con el dueño del producto: ver T-001 en la nota del arquitecto).
4. **API de fechas:** funciones puras en `src/lib/domain/dates.ts` con la zona como último
   argumento obligatorio (`startOfDay(date, timeZone)`), implementadas con `Intl` y formateadores
   en caché por zona. "Sumar días" significa **días de calendario** del consultorio, no 24 h.
   Horas que no existen (salto de primavera) se mueven hacia adelante; horas repetidas (otoño)
   toman el primer instante.
5. **Formato:** `src/lib/format.ts` deja de leer una zona global: `formatDate(valor, formato, zona)`
   y `formatTime(valor, zona)`, con la zona al final y obligatoria para que TypeScript marque toda
   llamada vieja.
6. **Cómo llega a la UI:** `Clinic.timeZone` en el contexto del consultorio (panel del médico);
   `PublicDoctor.clinic.timeZone`, `BookingView.clinic.timeZone` y `SelfInvoiceView.timeZone` en
   las páginas públicas. Los componentes reciben `timeZone` como prop (texto serializable, sirve
   igual en componentes de servidor y de cliente).
7. **SQL:** no se cambian las reglas de `book_appointment` (ya usa `at time zone`). Se agrega el
   `check`, se verifica que el Postgres conoce todas las zonas, y las funciones públicas devuelven
   la zona.
8. Se eliminan `APP_CONFIG.timeZone` y `APP_CONFIG.utcOffsetMinutes`.

## Consecuencias

- Cambio amplio pero mecánico: unos 45 archivos cambian de firma. TypeScript encuentra todas las
  llamadas porque la zona es obligatoria. Todo T-001 se confirma en **un solo commit**.
- El widget de reserva sigue calculando en el navegador del paciente, ahora en la hora del
  consultorio aunque el paciente esté en otra zona.
- Navegadores viejos podrían no conocer `America/Ciudad_Juarez` (tzdata 2022g). `dates.ts` cae a
  una zona equivalente (`America/Denver`, mismas reglas hoy) si `Intl` la rechaza.
- Agregar una zona nueva exige migración (cambiar el `check`) y cambio en `time-zones.ts`.
- Si México vuelve a cambiar sus reglas, basta con actualizar Node, los navegadores y Postgres
  (tzdata); los datos guardados (instantes UTC) no se tocan.
- La demo sigue en `UTC` y con los mismos datos: no cambia lo que se ve.
