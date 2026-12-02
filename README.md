# MedicOS

El sistema operativo para médicos independientes y consultorios pequeños.

> **Estado:** prototipo del MVP (Fase 5 completada: panel, Citas, Pacientes, Finanzas y Ajustes). **Todos los datos son ficticios**:
> pacientes, citas y cifras se generan de forma determinista. No hay backend, autenticación ni
> pagos reales, y el prototipo **no** cumple ninguna normativa sanitaria.

> **Diseño:** toda pantalla debe cumplir [`docs/guia-de-diseno.md`](docs/guia-de-diseno.md)
> (5 paletas con una función cada una, una sola fuente, menú de 5 secciones como máximo, textos breves).
> Las instrucciones para agentes de código están en [`AGENTS.md`](AGENTS.md).

## Puesta en marcha

Requisitos: Node.js 20 o superior (probado con 22).

```bash
npm ci
npm run dev        # http://localhost:3000
```

Comprobaciones:

```bash
npx tsc --noEmit   # tipos
npm run lint       # ESLint
npm run build      # build de producción
```

## Modo demo y modo real

| | Modo demo | Modo real (Supabase) |
| --- | --- | --- |
| Cuándo | Sin variables de Supabase | Con `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| Datos | Ficticios, deterministas | Los del médico, en PostgreSQL |
| Acceso | Abierto | Inicio de sesión; cada médico ve **solo** sus datos (Row Level Security) |
| Hora | UTC (para que la demo no cambie) | Hora del consultorio (Monterrey, UTC−6) |

### Activar el modo real

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. **SQL Editor** → pega y ejecuta, **en orden**, cada archivo de [`supabase/migrations/`](supabase/migrations)
   (esquema inicial, calendarios `.ics` y reserva en línea).
3. **Authentication → URL Configuration**: *Site URL* = `http://localhost:3000` mientras desarrollas
   en local (después, tu dominio); en *Redirect URLs* añade `http://localhost:3000/**` y la de tu dominio.
   Los enlaces de confirmación y de «¿Olvidaste tu contraseña?» solo funcionan hacia esas direcciones.
4. **Project Settings → API Keys / Data API**: copia la *Project URL* y la clave **pública**
   (*publishable* o *anon*). Nunca uses la *service_role / secret key* en la app.
5. En Vercel (**Settings → Environment Variables**) y en un `.env.local` (ver `.env.example`)
   define `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`, y vuelve a desplegar.

Al entrar por primera vez, el médico crea su cuenta, configura su consultorio (nombre, especialidad,
ciudad) y puede **cargar datos de ejemplo** en su cuenta para explorar la app.

### Seguridad de los datos

- `supabase/migrations/`: tablas, funciones y políticas. Toda tabla con datos del médico tiene
  `doctor_id`, Row Level Security y llaves foráneas compuestas `(doctor_id, id)` para que ninguna
  fila pueda apuntar a datos de otro médico.
- La autofactura pública usa un **token aleatorio** por cobro y una función que devuelve solo lo
  necesario (`self_invoice_context`).
- Probado en PostgreSQL 16: un médico no puede leer, modificar ni insertar datos de otro, y un
  visitante sin sesión no ve pacientes.

## Stack

| Capa | Elección | Nota |
| --- | --- | --- |
| Framework | Next.js 15 (App Router) + React 19 + TypeScript estricto | |
| Estilos | Tailwind CSS v4 con tokens semánticos en `src/app/globals.css` (paleta de 4 colores) | Componentes al estilo shadcn/ui, escritos a mano (sin CLI) |
| Gráficos | Recharts | |
| Iconos | lucide-react | |
| Datos | Demo en memoria o Supabase (PostgreSQL + Auth) según la configuración | `@supabase/ssr` con sesión en cookies |
| Despliegue | Vercel (previsto) | |

## Estructura

```
src/
  app/
    page.tsx                 # "/" → reservado al marketplace futuro; hoy redirige a /dashboard
    (doctor)/                # Doctor OS: todas las pantallas del médico comparten AppShell
      layout.tsx
      dashboard/             # Panel (implementado)
      appointments/          # Agenda día/semana (?date=YYYY-MM-DD&view=day|week) y detalle /[id]
      patients/              # Listado (?q=&segment=&sort=&page=) y perfil /[id] con carpeta de documentos
      finance/               # Resumen por periodo, pendientes y movimientos (?period=&status=&method=&page=)
      settings/              # Pestañas: perfil, consultas e integraciones (solo lectura)
    receipts/[transactionId] # Recibo de honorarios imprimible / PDF (fuera del menú, para imprimir)
    facturar/[token]         # Autofactura CFDI pública para el paciente (sin cuenta, pensada para celular)
    (doctor)/finance/close   # Cierre de caja diario
  components/
    ui/                      # Primitivas reutilizables: Card, Badge, Button, Table, Avatar, EmptyState
    layout/                  # AppShell, Sidebar, navegación, PageHeader
    charts/                  # Gráficos (componentes cliente)
  features/                  # Lógica de presentación por módulo (dashboard, appointments, finance…)
  lib/
    config.ts                # Locale, moneda, zona horaria, "hoy" de la demo
    format.ts                # Formateo de dinero, fechas y números (Intl)
    domain/                  # Tipos de dominio, métricas puras, utilidades de fecha
    data/
      repository.ts          # ÚNICO punto de acceso a datos para la UI
      mock/                  # Semilla y generador determinista de datos ficticios
```

## Decisiones de arquitectura

1. **La UI solo lee datos a través de `lib/data/repository.ts`.** Las funciones son `async` y
   devuelven los tipos de `lib/domain/types.ts`. Para conectar Supabase se reimplementa ese
   archivo; los componentes no cambian.
2. **Las métricas son funciones puras** (`lib/domain/metrics.ts`). Ningún número del panel está
   escrito a mano en un componente.
3. **Datos ficticios coherentes.** El generador crea primero las citas y *deriva* los pagos de
   ellas: los ingresos siempre corresponden a consultas concretas. Reglas: las consultas
   realizadas se cobran (las recientes pueden quedar pendientes); las reservas online se
   prepagan; las inasistencias conservan el pago; las cancelaciones se reembolsan.
4. **Dinero en unidades menores** (`{ amount: 90000, currency: "MXN" }`) para evitar errores de
   coma flotante.
5. **Fechas en UTC y un "hoy" fijo** (`DEMO_NOW` en `lib/config.ts`) para que la demo sea
   estable y el HTML del servidor coincida con el del cliente. Las zonas horarias por consultorio
   llegarán con el backend.
6. **Multi-tenencia preparada:** cada entidad lleva `doctorId`, y el médico pertenece a un
   `Clinic`. Hoy solo hay un médico.
7. **Pagos agnósticos del proveedor.** `Transaction` no contiene identificadores de Stripe ni de
   Shopify. Los datos propios de cada proveedor irán en tablas aparte.

## Funciones añadidas tras la Fase 5

- **Carpeta de documentos del paciente** (perfil del paciente): acepta cualquier tipo de archivo
  (hasta 25 MB), lo clasifica (resultados, recetas, imagen, informes…) y lista también los
  recibos. En la demo, los archivos subidos se guardan **solo en el navegador** (IndexedDB,
  `features/documents/document-store.ts`). En producción irán a almacenamiento privado y
  cifrado por médico.
- **Recibos de honorarios** para reembolso de seguros médicos: uno por pago cobrado, con folio y
  datos de facturación del médico (`lib/domain/receipts.ts`). No son facturas fiscales: ver
  "Decisiones abiertas".
- **Doctoralia integrado, no sustituido**: canal de reserva propio en la agenda y plan técnico en
  [`docs/integraciones/doctoralia.md`](docs/integraciones/doctoralia.md).

- **Facturación CFDI 4.0 con autofactura**: cada pago cobrado tiene un enlace que el médico comparte
  (por ejemplo, por WhatsApp). El paciente captura RFC, nombre, régimen, C.P. y uso (D01 por
  defecto; G03 si es empresa) y ve su factura: honorarios **exentos de IVA** y **retención del
  10 % de ISR** cuando factura una persona moral (`lib/domain/invoicing.ts`). En la demo no se
  timbra: en producción se conectará un PAC certificado con la e.firma (CSD) del médico.
- **Cierre de caja diario** (`lib/domain/cash-close.ts`): cobrado por método, efectivo esperado,
  prepagos en línea y consultas sin cobrar. La suma de cierres coincide con los ingresos del mes.

- **Recordatorios por WhatsApp** (`lib/domain/reminders.ts`): 24 h antes de la cita; el paciente
  confirma respondiendo «1». La agenda muestra quién confirmó, y el detalle de la cita el mensaje y
  su historial. En la demo no se envían mensajes: en producción se usará WhatsApp Business
  Platform con plantillas aprobadas por Meta.

- **Alta y Ajustes editables (modo real)**: autocompletado de ciudades de México
  (`lib/catalogs/mx-locations.ts`) y especialidades médicas (`lib/catalogs/medical-specialties.ts`),
  teléfono de 10 dígitos guardado en formato E.164, y edición del perfil, consultorio, datos fiscales
  (RFC, régimen, C.P., cédula) y de las consultas y procedimientos (crear, editar, desactivar).

- **Importar calendarios `.ics`** (Citas → «Importar calendario»): Google, Outlook o Apple. Zonas
  horarias, eventos de todo el día y repetidos (`lib/calendar/ics.ts`, con `ical.js`). Se guardan como
  tiempo ocupado en `calendar_events` (migración `20261124000000_calendar_events.sql`), sin duplicar al
  reimportar, y se ven en la agenda del día y de la semana.
- **Perfil en modo ver/editar**: bloqueado por defecto; «Editar perfil» → «Guardar cambios» / «Cancelar».
  El régimen fiscal del médico se limita a 612 o 626 (RESICO).

- **Lado del paciente (sin cuenta)**: `/` es el directorio de médicos (filtros por especialidad y ciudad);
  `/medicos/<slug>` es la página de cada médico (biografía, cédula, dirección, horario, precios) con selector
  de consulta → día → hora; `/medicos/<slug>/agendar` pide nombre, fecha de nacimiento, celular, correo
  opcional y el consentimiento del [aviso de privacidad](src/app/(public)/privacidad/page.tsx); `/cita/<token>`
  es el enlace privado del paciente (ver, agregar al calendario, cómo llegar, cancelar).
  Las reglas viven en la base de datos (`book_appointment` en `20261201000000_online_booking.sql`): horario,
  anticipación mínima, días hacia adelante, choques con citas y calendarios importados, máximo 3 reservas
  pendientes por teléfono. Los visitantes solo llaman funciones; no leen tablas.
- **Ajustes → Página web**: dirección pública, biografía, dirección del consultorio, horario semanal, reglas de
  reserva y botón Publicar. Las reservas llegan a la agenda como «Reserva online».

## Decisiones abiertas

- **Aviso de privacidad**: el texto de `/privacidad` es un borrador; revisarlo con un abogado antes de
  recibir pacientes reales.
- **Pago en línea al reservar** (Stripe Connect) y **cuentas de paciente** (historial de citas en un solo lugar).

- **Infraestructura de pagos para el marketplace.** Stripe Connect encaja de forma natural con
  muchos médicos, comisiones de plataforma, pagos a médicos y reembolsos por cita. Shopify no
  está pensado para repartir pagos entre varios proveedores, así que necesita una evaluación
  aparte antes de adoptarlo.
- **Proveedor de timbrado (PAC)** para CFDI 4.0 y gestión de los CSD de cada médico.
- **Expediente clínico**: cuando se guarde historia clínica real, cumplir la NOM-024-SSA3-2012 y la
  NOM-004-SSA3-2012.
- Moneda, locale y zona horaria por consultorio (hoy: MXN, `es-MX`, UTC en `lib/config.ts`; mercado inicial: México, empezando por el norte).
- Autenticación y autorización (probablemente Supabase Auth con Row Level Security por `doctorId`).
- Modo oscuro (los tokens ya lo permiten).

## Próximos pasos

1. Registrar pacientes y citas reales desde la app (hoy el modo real lee datos; aún no hay formularios de alta).
2. Documentos del paciente en Supabase Storage (hoy se guardan en el navegador).
4. Timbrado CFDI real con un PAC y envío de recordatorios por WhatsApp Business.
5. Aviso de privacidad y consentimiento (LFPDPPP) antes de guardar datos reales de pacientes.
