# T-009.4 · Pantalla Ajustes › Actividad y registro de lecturas · frontend

**Estado:** en revisión. Sin commit.
**Archivos nuevos:** `src/app/(doctor)/settings/activity/page.tsx`, `src/app/(doctor)/error.tsx`,
`src/features/activity/{activity-params.ts,labels.ts,activity-list.tsx,activity-filters.tsx}`.
**Modificados:** `settings-tabs.tsx` (quinta pestaña), `settings/layout.tsx` (descripción), ficha del
paciente (`recordView` + enlace "Ver actividad"), detalle de cita y recibo (`recordView`).

## Qué hace
- `/settings/activity`: lista de solo lectura agrupada por día (`groupActivityByDay`, zona del
  consultorio), iconos neutros (sin rojo en borrados), paciente en negrita con enlace a su ficha
  ("Paciente eliminado" si no existe). Filtros `?tipo=lecturas|cambios`, `?paciente=` (título
  "Actividad de X" y "Quitar filtro"), `?antes=<id>` ("Ver anteriores" / "Volver a lo más reciente").
  Nota fija de 5 años; en demo, aviso de bitácora de ejemplo.
- `recordView` con `await` tras `notFound()` en ficha, cita y recibo; nunca en `generateMetadata`.
  Enlaces nuevos con `prefetch={false}`; no se agregó `loading.tsx`.
- `error.tsx` en `(doctor)`: mensaje breve y "Reintentar". El recibo (`/receipts`) está fuera de
  `(doctor)`, así que si `recordView` falla ahí se ve el error genérico de Next.

## Verificación
`tsc`, `lint` y `build` en verde (con T-009.3 ya conectado). Playwright (build + start), escritorio y
390 px: sin scroll horizontal; 50 líneas por página, filtros Todo/Lecturas/Cambios, "Ver anteriores"
(`antes=751`) y "Volver" funcionan; filtro por paciente desde "Ver actividad"; ficha, cita y recibo
abren con 200; cero errores/avisos de consola (sin violaciones de CSP). Capturas en el scratchpad.

## Pendiente / notas
- No pude probar contra Supabase real (solo demo): `recordView` en demo no hace nada.
- Para qa: comprobar a mano que el prefetch no crea lecturas en modo Supabase.

- Hallazgo bajo de seguridad: títulos de ficha de paciente, detalle de cita y recibo ahora son genéricos (`metadata` estática, sin leer datos antes de `recordView`).
- Ajustes de revisión: cursor limitado a bigint, id de paciente validado por fuente (uuid en Supabase), encabezados por día h3, texto de Ajustes y `receipts/error.tsx`.
