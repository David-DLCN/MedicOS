# Instrucciones para agentes (Codex, Claude y otros)

MedicOS es un SaaS para médicos independientes. Hoy es un prototipo: un panel del médico con
**datos ficticios**. Lee el `README.md` para conocer la arquitectura.

## Reglas de diseño (obligatorias)

Cumple **`docs/guia-de-diseno.md`** en toda pantalla nueva o modificada. En resumen:

- Colores **solo** de los tokens de `src/app/globals.css`: 5 paletas con su función (panel en
  azul cielo y pizarra, pacientes en menta con `data-palette="patient"`, reportes en laguna con
  `data-palette="print"`, aqua para avisos y marca) y `danger` (rojo, **solo para problemas**).
  Nada de naranja, ámbar ni amarillo, ni colores escritos a mano. Detalle en la guía, sección 5.
- El color de acento va solo en la acción principal de cada pantalla; nada de pastillas,
  sombras de color, manchas decorativas ni tarjetas flotantes (revisión Unslop, `unslop/`).
- **Sin fondos oscuros.** Texto oscuro sobre fondo claro con buen contraste.
- **Una sola fuente** sans-serif (Inter). Sin `font-mono` ni `font-serif`.
- Menú principal con **5 secciones como máximo**, nombres de una o dos palabras. Lo
  específico va en un segundo nivel (pirámide invertida).
- Textos breves; cifras y términos clave en negrita; **el subrayado solo para enlaces**;
  espacio en blanco generoso.
- Iconos SVG (lucide-react) en lugar de imágenes. Las fotos, optimizadas con `next/image`.

## Reglas de código

- La UI lee datos **solo** a través de `src/lib/data/repository.ts`, que elige la fuente demo
  (`lib/data/mock/source.ts`) o Supabase (`lib/data/supabase/source.ts`). Ambas implementan
  `DataSource` (`lib/data/types.ts`): cualquier función nueva va en las dos.
- Cambios de base de datos: nueva migración en `supabase/migrations/` con RLS en toda tabla nueva.
- Fechas de calendario con `lib/domain/dates.ts` (respeta la zona horaria del consultorio); fechas
  sin hora (nacimiento) con `formatCalendarDate`.
- Ninguna cifra se escribe a mano en un componente: se calcula en `src/lib/domain/metrics.ts`.
- Los datos de prueba se separan de la presentación. Nunca se usan datos reales de pacientes.
- El dinero se guarda en unidades menores (céntimos). Las fechas, en ISO UTC.
- TypeScript estricto, sin `any`. Componentes pequeños y reutilizables (`src/components/ui`).
- Nada de pagos reales ni secretos en el código.

## Antes de dar algo por terminado

```bash
npx tsc --noEmit
npm run lint
npm run build
```

Revisa también la pantalla en escritorio y en móvil (390 px, sin scroll horizontal).
