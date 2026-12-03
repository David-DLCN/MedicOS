# Guía de diseño de MedicOS

Reglas obligatorias para cualquier pantalla nueva o modificada. Se basan en el artículo
*"Reglas para un buen sitio web"* (DISEÑO WEB, Medium), adaptado a una aplicación SaaS para
médicos. Cada regla indica **cómo se aplica aquí** y **cómo comprobarla**.

---

## 1. La app es para el usuario, no para nosotros

El usuario principal es el **médico independiente**. Más adelante también lo serán sus
**pacientes**, en el marketplace.

- Cada pantalla responde a una pregunta del médico ("¿qué tengo hoy?", "¿cuánto he cobrado?").
  Si un elemento no ayuda a responderla, no va.
- **Resalta lo importante.** Hay un dato o acción principal por bloque: cifras grandes y
  titulares cortos. El resto, en texto secundario (`text-muted`). Si todo pesa igual, nada destaca.
- **Lenguaje preciso para usuarios capacitados.** El médico es un profesional: términos
  exactos ("Consulta de seguimiento", "Teleconsulta", "No asistió"), sin explicaciones obvias.
  En las pantallas para pacientes, en cambio, no se da nada por sabido.
- **Coherencia** entre todas las pantallas y con cualquier material de la marca (logo, colores,
  tipografía). Todo sale de los tokens de `src/app/globals.css`.

## 2. Diseñar primero el contenido, después la pantalla

Antes de programar una pantalla, responde por escrito:

1. ¿Qué quiere conseguir el médico aquí?
2. ¿Qué información o acciones le ofrecemos?
3. ¿Con qué frecuencia cambia este contenido?

**Estructura en pirámide invertida:**

- **Primer nivel** (menú principal): lo general, visible para todos. Máximo **5 secciones**.
  Hoy son: Panel, Citas, Pacientes, Finanzas y Ajustes.
- **Segundo nivel** (detalle): lo específico, para quien quiere profundizar. Por ejemplo,
  `/appointments/[id]` o `/patients/[id]`.
- No se añade una sexta sección al menú: lo nuevo entra dentro de una sección existente, como
  subsección o pestaña. La estructura debe poder crecer sin volverse confusa.
- Solo se crean secciones de "novedades" si alguien va a actualizarlas de verdad.

## 3. Contenido útil

En el panel del médico, el "contenido" son **sus datos**: deben ser correctos, coherentes y
fáciles de encontrar.

- Ninguna cifra se escribe a mano en un componente: todo se calcula en
  `src/lib/domain/metrics.ts`.
- El marketplace (fase futura) seguirá los consejos del artículo para profesionales:
  - perfil y CV del médico, especialidad y artículos o conocimientos que quiera compartir;
  - **precios claros y transparentes** de cada tipo de consulta;
  - **opiniones creíbles** de pacientes reales, nunca textos promocionales inventados;
  - contenido actualizado, con fuentes enlazadas cuando se cite a alguien. Esto también ayuda
    en los buscadores.

## 4. El menú es esencial

- **Nombres cortos e indicativos.** Se entiende qué hay antes de abrirlo. Una o dos palabras,
  sin nombres compuestos. Por eso es "Ajustes" y no "Ajustes e integraciones": las
  integraciones son una subsección dentro de Ajustes.
- La sección activa siempre se distingue (`aria-current="page"`).
- Las listas y catálogos siguen convenciones conocidas: por fecha, alfabético, por estado.

## 5. Paletas de color, una fuente

Cinco paletas, cada una con una función. Los componentes **nunca** usan los colores directamente: usan
los tokens semánticos de `src/app/globals.css` (`primary`, `info`, `muted`…) y cada zona del producto
elige su paleta con `data-palette` en un contenedor.

| Paleta | Tonos (claro → oscuro) | Ambiente | Función en MedicOS |
| --- | --- | --- | --- |
| **Aqua** | `#F1FFFD` `#BDF5EF` `#4AD8C6` `#00A3A3` `#005357` | Alerta, receptivo, moderno | Avisos y alertas (`info`) y el logotipo (`brand`) |
| **Sky** | `#FFFFFF` `#EDF6FF` `#B7D7F0` `#5A9BD5` `#1F3F66` | Minimalista, claro, tranquilizador | Acciones y agenda del médico (`primary` en la app del médico) |
| **Slate** | `#F7F8FA` `#D9DEE6` `#8C96A6` `#394150` `#0F172A` | Enfocado, técnico, controlado | Neutros de todo el producto: fondos, bordes, texto, paneles |
| **Lagoon** | `#F3FBFB` `#CDEEEE` `#6FD0CC` `#1A9E9B` `#0C4E4C` | Limpio, nítido, seguro | Documentos imprimibles: recibos e informes (`data-palette="print"`) |
| **Mint** | `#F6FBF9` `#D7EFE6` `#8FD1BD` `#3F9F86` `#1F4F45` | Fresco, estéril, tranquilizador | Portal del paciente: landing, directorio, reserva, autofactura (`data-palette="patient"`) |

Reglas:

- **Contraste (WCAG AA).** El texto y los botones rellenos usan el tono más oscuro de cada paleta. Los
  tonos medios (`#5A9BD5`, `#3F9F86`, `#00A3A3`, `#1A9E9B`) solo van en gráficos grandes, iconos y bordes:
  sobre blanco no llegan a 4.5:1. `#8C96A6` es demasiado claro para texto, así que el texto secundario
  usa mezclas de `#394150` y `#8C96A6` (`muted` 7.9:1, `subtle` 5.7:1).
- **Rojo** (`#B42323`) es el único color fuera de las paletas y se reserva para errores y problemas
  (inasistencia, pago fallido, cobros vencidos).
- **Prohibido:** naranja, ámbar, amarillo y cualquier color escrito a mano en un componente
  (`bg-teal-300`, `#ff…`).
- **Sin fondos oscuros** en la interfaz: las secciones destacadas usan el tono claro de la paleta
  (`primary-soft`) con texto oscuro.

**Fuentes: una sola familia sans-serif** (Inter, cargada con `next/font`).

- Sin fuentes con serifa, decorativas ni monoespaciadas en la interfaz.
- La jerarquía se marca con tamaño y peso, no con más familias.

## 6. Textos breves y pensados para pantalla

- Títulos cortos que digan qué hay. Una descripción de una línea como máximo bajo cada título.
- **Negrita** (`font-semibold` o `font-medium`) para los términos y cifras clave, para que se
  entiendan de un vistazo.
- **El subrayado se reserva para los enlaces.** No se subraya texto para destacarlo.
- Espacio en blanco generoso. No se amontonan bloques: si una pantalla necesita más de unas
  6 u 8 tarjetas, el contenido se divide en un segundo nivel.
- Los enlaces externos y la información adicional van al final del bloque.

## 7. Cuidado con las imágenes

- Para la navegación y los estados se usan **iconos SVG** (lucide-react): pesan muy poco y ayudan
  a entender.
- Toda fotografía (por ejemplo, la del médico en el marketplace) se sirve con `next/image`, en
  un formato comprimido moderno (WebP o AVIF) y al tamaño en que se muestra.
- Ninguna imagen es solo decorativa si ralentiza la carga.

## 8. Aprovechar el medio

- **Retroalimentación:** cuando exista el backend, el médico tendrá un canal visible para enviar
  comentarios sobre MedicOS. En el marketplace, los pacientes podrán dejar opiniones verificadas.
- Los datos se actualizan solos: los avisos del panel se generan a partir de la actividad y
  nunca se escriben a mano.

## 9. Accesible y fácil de tocar

Revisado con las reglas de UI/UX Pro Max (accesibilidad, toque y formularios). Ninguna
recomendación de estilo de esa skill (degradados, neumorfismo, glassmorphism) sustituye a esta guía.

- **Todo lo que se toca mide al menos 40 px de alto** (botones, horarios, enlaces sueltos como
  «Ver todos»), con 8 px entre uno y otro. Un enlace dentro de un párrafo queda exento.
- **Texto de 12 px como mínimo**, también en calendarios y etiquetas pequeñas.
- **Cada campo tiene su etiqueta** ligada con `htmlFor`/`id`, nunca solo un placeholder. El
  error va debajo del campo, unido con `aria-describedby`, y marca el campo con `aria-invalid`.
- **Si un envío falla, el foco va al primer campo con error**, además del aviso general.
- **El foco se ve siempre** y el encabezado fijo no lo tapa (`scroll-padding-top` en `html`).
- **Se respeta «reducir movimiento»** del sistema: sin animaciones para quien lo pida.
- **Contraste**: texto normal 4.5:1 como mínimo; el color nunca es la única señal.

---

## Lista de comprobación antes de terminar una pantalla

- [ ] ¿Responde a una pregunta clara del médico? ¿Lo más importante destaca?
- [ ] ¿El menú sigue teniendo 5 secciones o menos, con nombres de una o dos palabras?
- [ ] ¿Solo usa tokens de color de la tabla? ¿El rojo aparece únicamente para problemas?
- [ ] ¿Una sola fuente, sin `font-mono` ni `font-serif`?
- [ ] ¿Textos cortos, cifras clave en negrita y nada subrayado salvo enlaces?
- [ ] ¿Espacio suficiente y nada amontonado?
- [ ] ¿Iconos SVG, y ninguna imagen sin optimizar?
- [ ] ¿Funciona en móvil (390 px) sin scroll horizontal?
- [ ] ¿Todo lo que se toca mide 40 px o más y cada campo tiene su etiqueta y su error ligados?
