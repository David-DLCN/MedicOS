# T-033 · Casilla del aviso desmarcada tras un error · frontend

**Estado:** corregido y verificado en local. Sin commit.

**Causa (confirmada):** React 19 reinicia el `<form action={…}>` después de cada acción. La casilla controlada
queda desmarcada en el DOM y el estado sigue en `true`. Los campos de texto, fecha, correo y celular no se
afectan (la prueba en vivo ahora lo comprueba).

**Arreglo:** `src/components/ui/submit-without-reset.ts`: `onSubmit` que llama a la acción dentro de
`startTransition`, sin el reinicio. Se conservan `action` (envío antes de hidratar), `useActionState`,
`pending` y el foco en el error. Sin cambios de estilo.

**Por qué así:** `onReset` con `preventDefault` se probó y no sirve (React ignora los eventos que se disparan
mientras aplica cambios). Sincronizar `checked` tras cada `state` habría que repetirlo por cada campo.

**También aplicado** (casillas o listas con el mismo reinicio): horario y reglas de reserva
(`website-form`), título y régimen fiscal (`profile-form`), modalidad (`consultation-types-editor`), título
(`onboarding-form`) y confirmación de revocación (`revoke-consent-form`). En estos cinco no se reprodujo el
fallo ni se probó el arreglo en el navegador.

**Efecto menor:** el campo trampa de la reserva ya no se vacía solo tras un error.

**Pruebas:** en `e2e/live/booking.spec.ts` se quitaron `test.fail()` y la re-marcación manual.

| Comando | Resultado |
|---|---|
| `npx tsc --noEmit` y `npm run lint` | sin errores |
| `npm test` | 745 pasadas |
| `npm run test:e2e:live` | 10 pasadas, sin fallos esperados |
| `npm run build` y `npx playwright test` (demo) | 50 pasadas |
