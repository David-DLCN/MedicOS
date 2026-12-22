# Publicar MedicOS en Vercel

Guía para el dueño del producto. Se puede seguir desde el celular: cada parte es una lista corta.

Contexto técnico: [ADR 007](../equipo/decisiones/007-proteccion-en-el-borde.md). Esta guía **no es
asesoría legal**; lo legal queda como pregunta al final.

> **NO VERIFICADO.** No pudimos consultar la documentación oficial de Vercel al escribir esta guía.
> Todo lo que dice sobre planes, nombres de menús y opciones del firewall es lo que creemos, **no**
> algo comprobado. Confírmalo en tu panel de Vercel y en su página de precios antes de decidir.

## Contenido

1. Antes del primer despliegue
2. Variables de entorno
3. Vistas previas
4. Firewall de Vercel
5. Modo de desafío (solo durante un ataque)
6. Límites de Auth en Supabase
7. Hobby o Pro (no verificado)
8. Después del primer despliegue
9. Preguntas abiertas

---

## 1. Antes del primer despliegue

Primero la base, después la app.

1. Crea (o abre) el proyecto de Supabase de **producción**.
2. En Supabase › SQL Editor, aplica las migraciones de `supabase/migrations/` **una por una y en
   orden** de nombre (la fecha va al inicio). La lista y sus reglas están en el `README.md`, sección
   "Base de datos".
3. Asegúrate de que esté incluida `20261214000000_role_statement_timeouts.sql`.
   - Fija un tiempo máximo por consulta para los visitantes y para los médicos.
   - Va **antes** de abrir las páginas públicas (reserva, cita, factura).
   - No cambia ninguna función: se puede aplicar antes que el código, sin esperar.
   - Si el SQL Editor muestra un error de permisos al aplicarla, **detente** y avisa al líder
     técnico. No la cambies a mano.
4. Revisa los límites de Auth (sección 6).
5. En Authentication › URL Configuration pon la *Site URL* con tu dominio y agrega el dominio en
   *Redirect URLs*.
6. Ahora sí: crea el proyecto en Vercel desde el repositorio y define las variables (sección 2).
   La región de las funciones ya viene fijada en `vercel.json` (`iad1`, junto a Supabase en
   `us-east-1`): no la cambies en el panel.

Regla fija: los tiempos máximos de consulta **no** se cambian desde el panel de Supabase. Si hay
que cambiarlos, se hace con una migración nueva en el repositorio.

## 2. Variables de entorno

En Vercel › tu proyecto › Settings › Environment Variables. Aquí van **solo los nombres**; los
valores los copias del panel de Supabase y de tu dominio. Nunca pegues valores en el chat ni en el
repositorio.

**Producción** (entorno *Production*):

- `NEXT_PUBLIC_SUPABASE_URL`: la dirección del proyecto de Supabase.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: la llave **pública** (empieza con `sb_publishable_`).
  - Si tu proyecto solo tiene la llave antigua, usa en su lugar `NEXT_PUBLIC_SUPABASE_ANON_KEY`
    (la llave `anon`). Una de las dos, no ambas.
- `NEXT_PUBLIC_SITE_URL`: tu dominio con `https://`, sin diagonal al final.

**Nunca** agregues la llave `service_role` ni la `secret` (`sb_secret_…`), en ningún entorno. La
app no la necesita. Si alguna vez la pegaste por error, avisa al líder técnico para cambiarla en
Supabase.

Las pone Vercel solas (no las crees):

- `VERCEL_ENV`
- `VERCEL_GIT_COMMIT_SHA`

Importante:

- Las variables `NEXT_PUBLIC_*` se fijan **al compilar**. Si cambias una, vuelve a desplegar
  (Deployments › Redeploy) para que se apliquen.
- Para comprobar que quedaron bien, abre `/api/health` en tu dominio (sección 8). Nunca muestra
  los valores, solo si están y de qué tipo es la llave.

## 3. Vistas previas

Vercel crea una vista previa por cada rama o pull request.

- Las vistas previas **nunca** usan la base de producción.
- Recomendado: no definas las variables de Supabase en el entorno *Preview*. Así las vistas
  previas abren la **demo** con datos ficticios.
- Si algún día necesitas probar con base real, usa un proyecto de Supabase **de pruebas**, sin
  datos de pacientes, y activa la protección de despliegues de Vercel (que pida iniciar sesión).
- Al crear cada variable de la sección 2, marca **solo** *Production*.

## 4. Firewall de Vercel

Las reglas limitan cuántas peticiones puede hacer **una misma IP** en poco tiempo a las páginas
que no piden sesión. El resto del sitio ya exige iniciar sesión.

Dónde: Vercel › tu proyecto › Firewall (puede aparecer como "Firewall" o "WAF"; no verificado).

### Rutas a proteger

Estas son las rutas públicas. El asterisco (`*`) es cualquier valor (el nombre del médico o el
código del enlace).

<!-- rutas-publicas:inicio -->
```text
/medicos/*/agendar
/cita/*
/cita/*/calendario
/facturar/*
/api/health
/login
```
<!-- rutas-publicas:fin -->

(Una ruta por línea, sin espacios. Una prueba automática lee este bloque: si cambias una ruta,
la prueba avisa si ya no existe.)

### Reglas a crear

Crea una regla de **límite de frecuencia** (*Rate Limit*) por cada grupo. En todas:

- Contar por **IP**.
- Acción al pasarse: **denegar** con código 429 (no "desafío").
- Los números (cuántas peticiones y en cuánto tiempo) **no están en este archivo**: captura los
  que te pasó el líder técnico, en la letra que corresponde.

Primero crea cada regla en modo **registro** (*Log*), si tu panel lo ofrece. Déjala así unos días,
mira si toca a gente real y después cámbiala a **denegar**.

**Regla A · Envío de la reserva**

- Ruta: empieza con `/medicos/` y termina con `/agendar`.
- Método: **POST** (es el envío del formulario).
- Es la más estricta de todas.

**Regla B · Página de reserva**

- Ruta: empieza con `/medicos/` y termina con `/agendar`.
- Método: **GET**.

**Regla C · Enlaces de cita y de factura**

- Ruta: empieza con `/cita/` **o** empieza con `/facturar/`.
- Cualquier método (incluye el botón "Cancelar" y la descarga del calendario).

**Regla D · Estado del sistema**

- Ruta: es exactamente `/api/health`.
- Cualquier método.

**Regla E · Inicio de sesión**

- Ruta: empieza con `/login`.
- Método: **POST** (entrar, crear cuenta, pedir el correo para cambiar contraseña).

Criterio de los números, por si tienes que ajustarlos:

- **Generosos.** Muchos pacientes comparten IP: el Wi-Fi del consultorio y los datos móviles
  (miles de personas detrás de una sola IP).
- Más estrictos en los envíos (reserva, inicio de sesión) que en ver una página.
- Nunca por debajo de lo que haría una familia que reserva desde la sala de espera.
- Si un paciente real reporta un bloqueo, **sube** el número de esa regla y avisa al líder
  técnico. No borres la regla.

## 5. Modo de desafío (solo durante un ataque)

Vercel puede pedir a cada visitante una comprobación automática del navegador antes de entrar
(*Attack Challenge Mode*; nombre no verificado).

- **No** lo dejes encendido siempre. Puede impedir que el calendario del celular descargue la
  cita y que funcionen algunos envíos de formularios (no verificado).
- Úsalo solo si el panel muestra un pico de tráfico anormal y el sitio se pone lento o falla.

Para encenderlo:

1. Vercel › tu proyecto › Firewall.
2. Activa el modo de desafío.
3. Avisa al líder técnico con la hora.

Para apagarlo:

1. Mismo lugar, desactívalo cuando el tráfico vuelva a lo normal (revisa la gráfica del firewall).
2. Abre `/medicos`, una página de reserva y un enlace de cita de prueba para confirmar que todo
   carga.

## 6. Límites de Auth en Supabase

En Supabase › Authentication. Revísalos antes de abrir el registro de médicos. No escribas los
valores en ningún archivo ni chat público.

- **Rate Limits:** correos por hora, inicios de sesión, registros y verificaciones. Confirma que
  existen y que no están en "sin límite".
- **Correo (SMTP):** el correo de fábrica de Supabase envía muy pocos mensajes por hora. Antes de
  tener médicos reales, configura un proveedor de correo propio (decisión tuya; pide ayuda al
  líder técnico).
- **Registro de cuentas:** decide si cualquiera puede crear cuenta o solo por invitación durante el
  piloto.
- **Confirmar correo:** que esté activo.
- **Contraseñas:** longitud mínima y, si tu plan lo ofrece, el rechazo de contraseñas filtradas.
- **CAPTCHA de Auth:** no lo actives desde el panel por tu cuenta: exige un cambio en la app al
  mismo tiempo. Pregunta antes al líder técnico.

## 7. Hobby o Pro (no verificado)

> **NO VERIFICADO.** Lo que sigue es lo que creemos, no lo que dice Vercel hoy. Confírmalo en tu
> panel (Firewall y Settings › Billing) y en la página de precios de Vercel **antes de elegir**.
> Esta guía no decide el plan.

Lo que creemos de **Hobby** (gratis):

- Funciona el despliegue, el dominio propio, HTTPS y las variables de entorno.
- Incluye la protección automática de la plataforma contra ataques grandes.
- Las reglas del firewall y los límites de frecuencia podrían no estar, o estar muy limitados
  (pocas reglas). Confirma cuántas reglas de *Rate Limit* te deja crear.
- **Uso comercial:** creemos que Hobby es solo para proyectos personales, sin fines comerciales.
  MedicOS cobrará a médicos. Revisa los términos de Vercel (y con tu abogado si hay duda).

Lo que creemos de **Pro** (de pago, por miembro del equipo):

- Permite uso comercial.
- Más reglas del firewall y límites de frecuencia configurables.
- Tiempos máximos de función más amplios y más uso incluido.
- Protección de despliegues para las vistas previas.

Qué pasa si tu plan **no** permite reglas de frecuencia:

- Siguen activas las otras protecciones (tiempos máximos de función y de consulta, y los límites
  por enlace y por médico dentro de la base).
- Las inundaciones contra las rutas públicas quedan como **riesgo aceptado** hasta cambiar de
  plan. Esa decisión es tuya y queda anotada en el tablero.

## 8. Después del primer despliegue

Marca cada punto. Usa solo datos ficticios.

1. [ ] Abre `/api/health`: dice modo **en vivo**, la llave es **publishable** o **anon** (nunca
   *secret* ni *service_role*) y Supabase responde.
2. [ ] Abre `/medicos`, un perfil y su página de reserva: cargan sin errores.
3. [ ] Haz una reserva de prueba con un médico de prueba y datos inventados. Abre el enlace de la
   cita y descarga el calendario.
4. [ ] Inicia sesión como médico de prueba y abre el panel.
5. [ ] Pide al líder técnico revisar los encabezados de seguridad en producción (tarea T-027.6).
6. [ ] En Vercel › Functions (o Observability) confirma que las funciones muestran un tiempo
   máximo de **15 s** (no verificado dónde aparece).
7. [ ] Crea las reglas A a E de la sección 4, primero en modo registro.
8. [ ] Con el líder técnico, prueba **una** regla desde una sola red hasta ver la respuesta de
   límite. Luego espera a que se libere y confirma que la página vuelve a cargar.
9. [ ] Confirma que las vistas previas abren la **demo** (sección 3).
10. [ ] Borra la reserva y el médico de prueba si no los vas a usar.
11. [ ] Tras una o dos semanas, revisa con el líder técnico la gráfica del firewall y pasa las
    reglas de registro a denegar.

## 9. Preguntas abiertas

Para el dueño del producto (y su abogado en lo legal):

1. **Plan de Vercel:** ¿Hobby o Pro? ¿Hobby permite uso comercial? ¿Tu plan permite reglas de
   límite de frecuencia y cuántas?
2. ~~**Región de Supabase:** ¿dónde está o estará el proyecto?~~ **Respondida:** Supabase está en
   `us-east-1`; las funciones de Vercel van en `iad1` (Washington D.C.), fijado en `vercel.json`.
3. **Dominio:** ¿cuál será? Va en `NEXT_PUBLIC_SITE_URL`, en Supabase y en el aviso de privacidad.
4. **Vistas previas:** ¿demo (recomendado) o un proyecto de Supabase de pruebas?
5. ~~**Proyecto de producción:** ¿ya existe? Si sí, ¿qué migraciones tiene aplicadas?~~
   **Respondida:** el proyecto de producción es DraftProject y tiene las 13 migraciones hasta
   `20261214000000_role_statement_timeouts.sql`. Las siguientes se aplican en orden, solo las nuevas.
6. **Registro de médicos:** ¿abierto o por invitación durante el piloto?
7. **Correo:** ¿qué proveedor de correo usará Supabase Auth?
8. **Aviso de privacidad (legal):** el firewall de Vercel procesa la IP de cada visitante para
   contar peticiones (MedicOS no la guarda). ¿Debe el aviso mencionar al proveedor de hosting y de
   base de datos como encargados, y su ubicación fuera de México (los dos en Estados Unidos, región
   este)? Pregunta para tu abogado.
