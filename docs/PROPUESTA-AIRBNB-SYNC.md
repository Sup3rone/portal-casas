# Sincronización con Airbnb: auditoría y plan adaptado (Ronda 1)

**11-dic-2026 · Estado: plan aprobado por Gabriel el 11-dic; fase A implementada (ver §6.A), el resto pendiente.**
Origen: paquete «Propuesta: sincronización autónoma de propiedades Airbnb» (03-dic-2026, documento externo, no está en el repo).
Esta ronda es de solo lectura: no se instaló nada, no se tocó la base, no se llamó a Airbnb ni a ningún correo.

Convención: **[hecho]** comprobado en el código o en GitHub; **[hipótesis]** sin comprobar; **[propuesta]** decisión a aprobar.

---

## 1. Resumen

La mitad de la propuesta ya existe en el portal: la lectura iCal de Airbnb (fases F1–F4 del 3-dic, T-5674/5676/5677/5704) y la importación del CSV de ingresos (T-5742). Hacen ya lo que pide la propuesta: no pierden datos, distinguen reserva de bloqueo, protegen contra SSRF, deduplican y separan por dueño.

Faltan tres cosas, y una de ellas es la causa del problema que ya vimos con Del Canto:

1. **El portal no publica su calendario.** Lo que se aparta o bloquea en el portal no llega a Airbnb, así que alguien lo bloquea a mano en Airbnb y ese bloqueo vuelve por iCal sin nombre («Bloqueado en la plataforma»).
2. **El sync no corre cada 3 h.** GitHub programa 8 corridas al día y en la práctica hace 1–3 [hecho, ver §3].
3. **No se leen los correos de Airbnb**, que son la única fuente oficial con el nombre del huésped al momento de reservar (el CSV llega después y a mano).

**Recomendación:** en este orden, (A) exportar el calendario del portal a Airbnb, (B) hacer confiable la frecuencia del sync, (C) guardar el nombre del huésped en la reserva y (D) leer los correos cuando haya muestras reales. No construir el modelo genérico de la propuesta (`PropertyConnection`, `SourceEvent`, `SyncRun`, `Outbox`): para una operación de pocas casas duplica tablas que ya existen.

---

## 2. Inventario técnico [hecho]

| Pieza | Qué hay | Dónde |
|---|---|---|
| Framework | Next.js 16 (App Router), React 19, Tailwind 4, next-intl (es/en/fr) | `apps/web/package.json`, `apps/web/AGENTS.md` |
| Base y ORM | Neon Postgres + Drizzle; SQL manual aplicado Respaldo → main antes del deploy | `packages/db/src/schema.ts`, `scripts/sql/`, `README.md` |
| Autenticación y roles | Auth.js 5; ADMIN, COLLABORATOR (dueño), DESIGNER, CLIENT, VIEWER; acceso por casa con `managedResource` | `apps/web/src/lib/auth.ts`, `property-access.ts` |
| Hosting | Vercel **Hobby**: un solo cron diario (`/api/cron/daily`, 06:00 MX) | `vercel.json` |
| Jobs | Cron diario de Vercel + GitHub Actions `ical-sync.yml` («cada 3 h») contra `/api/cron/ical` con `CRON_SECRET` | `.github/workflows/ical-sync.yml:13`, `apps/web/src/app/api/cron/ical/route.ts` |
| Correo | Solo **envío**: Gmail SMTP con contraseña de aplicación, o Resend. No hay dominio propio. No existe recepción | `apps/web/src/lib/mailer.ts:7-14` |
| Archivos | Vercel Blob | `docs/CONTEXTO.md` (Fase C1) |
| Pruebas | Offline `scripts/test-*.cjs` con SQLite en memoria (sin Neon), 102 pasan | `scripts/test-property-access.cjs` |
| Despliegue | `main` se despliega en Vercel al mergear; el merge lo hace el equipo de Emmanuel | — |

### Modelo de datos que ya cubre la propuesta

| Entidad de la propuesta | Ya existe como | Notas |
|---|---|---|
| PropertyConnection (iCal) | `IcalFeed` (`schema.ts:161`): url, source, lastAttemptAt, lastSyncedAt, lastError | Hasta 5 por casa (`ical-feeds.ts:12`) |
| ExternalCalendarBlock | `Booking` con `icalFeedId` + `icalUid` + `icalKind` (`schema.ts:172`) | Reserva, bloqueo y limpieza separados |
| Reservation | `Booking` (directas, iCal) + `Message` (consulta) + `BlockDate` (bloqueo/apartado, `schema.ts:209`) | **No guarda el nombre del huésped** |
| PayoutTransaction | `AirbnbTransaction` (`schema.ts:471`): código, huésped, importes en `numeric(12,2)`, por dueño | Unique por dueño + `rowKey` |
| Importación con hash | `AirbnbImport` (`schema.ts:450`): sha256 del archivo, unique por dueño | El mismo archivo no entra dos veces |
| SyncRun | Solo el último estado por feed | No hay historial de corridas |
| ReviewIssue | `feedAlerts` del calendario (feeds con error) | No hay bandeja de incidencias |
| Outbox, exportación iCal, correo | No existen | — |

---

## 3. Lo que ya hace el sync iCal, contra la propuesta

| Regla de la propuesta | Estado | Dónde |
|---|---|---|
| HTTPS, host público, sin credenciales en URL | Hecho, al dar de alta y tras redirecciones | `ical-feeds.ts:15-26`, `ical-sync-runner.ts:44` |
| Tamaño máximo y calendario completo | Hecho (2 MB, exige `END:VCALENDAR`) | `ical-sync.ts:67-78` |
| Error/HTML/timeout no tocan el estado | Hecho (`FEED_ERRORS`, 8 s por feed) | `ical-sync-runner.ts:19,39` |
| Feed vacío requiere confirmación | Hecho: segunda lectura ≥ 30 min después | `ical-sync-runner.ts:41` |
| Bloqueo ≠ reserva | Hecho por SUMMARY («Reserved» / «Not available») + limpieza deducida | `ical-sync.ts:14-45` |
| Código de confirmación sin guardar enlace ni teléfono | Hecho | `ical-sync.ts:47-55` |
| No borrar pasado ni filas con datos propios | Hecho | T-5674 en `docs/DIAGNOSTICO-ICAL-SYNC.md` |
| Fechas all-day sin desfase | Hecho | `ical-sync.ts:57-64` |
| Refrescar antes de una consulta pública | Hecho (si el sync tiene más de 10 min, espera como mucho 4 s) | `ical-sync-runner.ts:185-190` |
| Evento ausente: dos lecturas antes de liberar | **Distinto**: una estancia futura sin datos propios se libera en la primera lectura válida | ver D07 |
| ETag / 304 | No | Poco valor: el `.ics` de Airbnb pesa KB |
| DNS público que resuelve a IP privada | No cubierto (documentado) | `DIAGNOSTICO-ICAL-SYNC.md`, T-5674 |
| Frecuencia | **Programado cada 3 h; corre 1–3 veces al día** | medido abajo |

**Corridas reales de `ical-sync.yml` [hecho, `gh run list`, 11-dic]:** 4-dic 2, 5-dic 3, 6-dic 3, 7-dic 2, 8-dic 2, 9-dic 2, 10-dic 1, 11-dic 1. GitHub descarta corridas programadas cuando hay carga; el propio documento T-5676 lo advierte («best effort»). Con el cron diario de Vercel, una reserva nueva de Airbnb puede tardar **más de 12 h** en verse en el portal.

---

## 4. Brechas

| # | Brecha | Efecto hoy | Fase |
|---|---|---|---|
| B1 | El portal no exporta su calendario | Apartados, bloqueos y reservas directas no bloquean Airbnb; se bloquea a mano y vuelve sin nombre (caso Del Canto) | A |
| B2 | El sync corre 1–3 veces al día | Riesgo de doble reserva y calendario atrasado | B |
| B3 | `Booking` no guarda nombre del huésped | Reservas directas sin cuenta y bloqueos manuales sin «quién» | C |
| B4 | No se leen correos de Airbnb | El nombre de Airbnb solo llega con el CSV, a mano y días después | D |
| B5 | Sin historial de lo que el sync retira | No se puede auditar por qué se liberó una fecha | B |
| B6 | Sin bandeja de incidencias | Conflictos entre fuentes solo se ven en la tarjeta del calendario | E |

---

## 5. Arquitectura propuesta (adaptada al repo)

```mermaid
flowchart TD
  A[Airbnb .ics por anuncio] -->|cron confiable, B| S[ical-sync-runner existente]
  S --> BK[(Booking: icalUid, icalKind, código)]
  CSV[CSV de cobros, manual] --> I[importAirbnbCsv existente] --> TX[(AirbnbTransaction)]
  M[Correos de Airbnb] -->|D: reenvío a buzón dedicado + IMAP| P[Parser versionado] --> EV[(BookingEmailEvent, nuevo)]
  EV -->|por código, por dueño| BK
  H[Apartado / bloqueo / reserva directa en el portal] --> BD[(BlockDate / Booking)]
  BD -->|A: /calendar/<token>.ics, sin datos del huésped| X[Airbnb importa el calendario del portal]
  BK --> CAL[Calendario del panel]
  TX --> CAL
  BD --> CAL
```

Reglas que se conservan: código de confirmación + dueño + canal como identidad; un bloqueo nunca se vuelve reserva; el correo solo agrega datos (nombre, huéspedes) y estados explícitos; ninguna cancelación se deduce de que algo desaparezca; las finanzas siguen saliendo del CSV.

---

## 6. Fases

### A. Exportar el calendario del portal a Airbnb (resuelve B1) — **implementada el 11-dic**

Cómo quedó (difiere del plan en un punto): el token va en una **tabla aparte `CalendarExport`**, no en una columna de `Property`, para que nunca salga en las lecturas de la casa completa y para que nada de lo existente dependa de que el SQL esté aplicado. Archivos: `scripts/sql/calendar-export.sql`, `apps/web/src/lib/calendar-export.ts`, `apps/web/src/app/api/calendar/[file]/route.ts`, `apps/web/src/app/api/properties/[id]/calendar-export/route.ts`, `apps/web/src/components/panel/CalendarExportEditor.tsx`, prueba `scripts/test-calendar-export.cjs`. Un fallo de base responde 503 y nunca un calendario vacío (Airbnb liberaría las fechas). La ficha muestra la última lectura del enlace (de quien sea: Airbnb o alguien que lo abrió), para confirmar el piloto.

Plan original:

- `GET /api/calendar/<token>.ics` por casa: VEVENT de día completo para `BlockDate` (bloqueos y apartados) y `Booking` directas. **Excluye todo lo que vino de un iCal** (evita el eco Airbnb → portal → Airbnb). Sin nombres, teléfonos ni motivos: `SUMMARY:Not available`. UID estable (`blockdate-<id>@…`, `booking-<id>@…`), `DTEND` exclusivo y `DTSTAMP` en UTC.
- Token opaco por casa, revocable desde la ficha de la propiedad (implementado como tabla `CalendarExport`, ver arriba). Rollback: borrar el token (el enlace deja de responder) y quitar el calendario en Airbnb.
- Ficha de la propiedad: «Calendario para Airbnb», con copiar enlace, regenerar y advertencia de que Airbnb refresca aprox. cada 3 h.
- Piloto con una casa: generar el `.ics`, revisarlo, conectarlo en Airbnb, crear un bloqueo de prueba a futuro, ver que llega y retirarlo.
- Pruebas: UID estable, `DTEND` exclusivo, sin PII, sin eco de filas iCal, token ajeno o revocado → 404, casa sin token → 404 (T20 de la propuesta).

### B. Frecuencia confiable y rastro del sync (resuelve B2 y B5)

- Llamar `/api/cron/ical` cada 30 min desde un cron externo gratuito, con **secreto propio** (`ICAL_CRON_SECRET`) que solo sirve para esa ruta, sin reutilizar `CRON_SECRET` (que también dispara correos). Conservar GitHub como respaldo.
- Registrar lo que el sync retira (feed, UID, fechas, cuándo) en una tabla pequeña o en el log estructurado sin URL.
- Pruebas: secreto equivocado → 401, el secreto del cron diario no abre esta ruta, corrida sin cambios no escribe.

### C. Nombre del huésped en la reserva (resuelve B3)

- SQL aditivo: `Booking.guestName text null`, `Booking.guestNameSource text null` (`manual` | `csv` | `email`), y lo mismo en `BlockDate` para apartados sin consulta.
- Tarjeta del calendario: «Anotar quién rentó» para bloqueos y reservas sin nombre (solo quien gestiona la casa). El nombre del CSV y del correo llena el campo solo si está vacío o viene de una fuente de menor rango; lo escrito a mano no se sobrescribe.

### D. Correos de Airbnb (resuelve B4), **bloqueado hasta tener muestras**

- Ingestión recomendada: filtro en el Gmail del anfitrión que reenvía solo los remitentes de Airbnb a un **buzón Gmail dedicado**, y el portal lo lee por **IMAP** con contraseña de aplicación desde la misma ruta de cron. Sin dominio propio, sin OAuth y sin servicios de pago.
- Tabla nueva `BookingEmailEvent`: dueño, `messageId` único, tipo (confirmada / modificada / cancelada / pago), código, fechas, nombre, huéspedes, hash del contenido, estado de proceso. Sin cuerpo completo del correo.
- Parser versionado por idioma y tipo, construido **solo** sobre muestras reales redactadas. Lo no reconocido va a revisión. Sin IA en el flujo.
- Reglas: idempotente por `messageId`; una confirmación vieja no reactiva una cancelación; una cancelación solo cambia el estado con un correo explícito, nunca borra la fila; remitente no verificado → aislado.
- Pruebas: T07–T12 de la propuesta con las muestras redactadas.

### E. Bandeja de incidencias mínima (B6)

Lista para el dueño con: fechas en conflicto entre fuentes, feeds con error, correos no reconocidos y pagos del CSV sin reserva. Cada incidencia se resuelve con un clic auditado. Sin motor genérico.

**Fuera de alcance:** precios, mensajes, editar anuncios o cancelar en Airbnb (requiere su API, solo por invitación), scraping, sesiones automatizadas, Gmail API con Pub/Sub.

---

## 7. Qué se sincroniza, qué se infiere y qué es manual

| Dato | Origen | Tipo |
|---|---|---|
| Fechas ocupadas en Airbnb | `.ics` de Airbnb | Sincronizado |
| Reserva vs bloqueo | SUMMARY del `.ics` | Sincronizado (texto de Airbnb) |
| Días de limpieza | Bloqueo de 1–2 noches pegado a una reserva | **Inferido** (`ical-sync.ts:30-35`) |
| Código de confirmación | Enlace del `.ics`, CSV, correo | Sincronizado |
| Nombre del huésped de Airbnb | CSV (hoy), correo (fase D) | Sincronizado con retraso; manual el CSV |
| Nombre en reserva directa sin cuenta | Consulta única con esas fechas | **Inferido** (calendario, PR #63) |
| Quién está detrás de un bloqueo de Airbnb | Nadie lo manda | **Manual** (fase C) |
| Importes y comisiones | CSV | Manual (importación) |
| Cancelación | Correo explícito (fase D) o el `.ics` deja de traerla | Correo: sincronizado. `.ics`: solo libera fechas futuras sin datos propios |
| Bloqueos del portal en Airbnb | Exportación (fase A) | Sincronizado, aprox. 3 h de retraso de Airbnb |

---

## 8. Costos (MXN al mes, adicionales)

| Concepto | Costo | Nota |
|---|---|---|
| Cron externo cada 30 min | 0 | Servicios gratuitos que llaman una URL con cabecera |
| GitHub Actions (respaldo) | 0 | Repo público |
| Buzón Gmail dedicado + IMAP | 0 | Límites de Gmail suficientes para este volumen [hipótesis: verificar] |
| Neon y Vercel Blob | ≈ 0 | Filas pequeñas, sin archivos nuevos |
| Vercel Pro (opcional) | ≈ USD 20 por usuario (~MXN 360–400) | Solo si se quiere el cron dentro de Vercel; además, Hobby es para uso no comercial: **verificar** con los términos vigentes |
| Desarrollo | — | No estimado en horas (lo pide la propuesta) |

Sin comisiones por reserva ni PMS intermediario.

---

## 9. Seguridad

- Tokens de exportación: opacos (≥ 128 bits), revocables, nunca en logs. El `.ics` exportado no lleva datos del huésped.
- `ICAL_CRON_SECRET` y la contraseña IMAP solo en variables de Vercel; nunca en git ni en el chat.
- Correo: no se cargan recursos remotos, no se abren enlaces ni adjuntos, el contenido nunca es instrucción; se guarda lo extraído, no el cuerpo.
- Permisos: exportación y bandeja solo para quien gestiona la casa; ingresos y nombres de Airbnb solo para el dueño (se respeta T-5742).
- LFPDPPP: el portal ya trata nombres de huéspedes; agregar el correo como fuente debe quedar en el aviso de privacidad [pendiente legal, no es dictamen].

---

## 10. Decisiones para aprobar

| # | Decisión | Recomendada |
|---|---|---|
| D01 | Reutilizar `IcalFeed`/`Booking`/`AirbnbTransaction`; no crear el modelo genérico | Sí |
| D02 | Cron externo cada 30 min con secreto propio (sin Vercel Pro por ahora) | Sí |
| D03 | Exportar el calendario del portal a Airbnb (fase A) como primera fase | Sí |
| D04 | Correo por reenvío a buzón Gmail dedicado + IMAP, no Gmail API | Sí, cuando haya muestras |
| D05 | Identidad por código de confirmación + dueño + canal | Sí (ya es así) |
| D06 | Un bloqueo nunca es reserva confirmada | Sí (ya es así) |
| D07 | Mantener la liberación rápida de estancias futuras ausentes del `.ics`, pero registrar cada retiro | Sí: Airbnb es la autoridad de su calendario y esperar dos lecturas atrasa fechas libres hasta 12 h más |
| D08 | Bandeja de incidencias mínima, no genérica | Sí, después de A–C |
| D09 | Piloto con una casa para la exportación antes de conectar el resto | Sí |
| D10 | Sin scraping ni API privada; API oficial solo con invitación | Sí |
| D11 | Nombre del huésped como columna en `Booking`/`BlockDate` (fase C) | Sí |

---

## 11. Lo que se necesita del anfitrión

- Para A: acceso a Airbnb de la casa piloto para pegar el enlace del calendario del portal.
- Para B: crear la cuenta del cron externo y poner `ICAL_CRON_SECRET` en Vercel (equipo de Emmanuel).
- Para D: 2–3 correos reales de cada tipo (nueva reserva, modificación, cancelación, pago) exportados y **redactados**; crear el buzón Gmail dedicado con su contraseña de aplicación; configurar el filtro de reenvío.
- Folio para cada fase y quién aprueba el merge.

## 12. No comprobado

- Si el `.ics` que Airbnb exporta vuelve a listar como «Not available» las fechas que importó de otro calendario (eco). La fase A no depende de eso: el calendario del portal ya pinta primero lo propio (PR #63).
- Si Airbnb acepta un `.ics` servido desde `*.vercel.app` y cada cuánto lo lee para esta cuenta.
- Formato real de los correos de Airbnb de esta cuenta e idioma.
- Límites actuales de IMAP y reenvío de Gmail para este volumen.
- Términos vigentes de Vercel Hobby para un sitio comercial.
