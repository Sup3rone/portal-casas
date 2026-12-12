# Diagnóstico — sync iCal no idempotente (T-4680, fase 1)

**Fecha:** 9 de noviembre de 2026. **Rama:** `alia/T-4680_ical-dedup-uid` (desde `main`). **Tipo:** solo lectura; no se cambió código.

Fuentes: código de `main`; consultas de solo lectura a **Respaldo** (`ep-solitary-shadow`); simulación con el arnés de tests del repo (SQLite en memoria y node-ical simulado, script temporal `scripts/diag-ical-twice.cjs`, que no se commitea). No se consultó producción.

## 1. De dónde viene el evento y dónde termina

| Paso | Dónde | Qué hace |
|---|---|---|
| Disparo | `CalendarBoard.tsx:54`, botón «Sincronizar» | `POST /api/ical/sync`. Lo ven ADMIN en `/admin/calendario` y `/panel/calendario`. **No hay cron.** |
| Feeds | `IcalFeed` (`id`, `propertyId`, `url`, `source`) | Se filtran por propiedades gestionadas y se omiten las anuales (`skippedAnnual`). **No existe UI ni API para crear feeds**: hoy se dan de alta solo por SQL. |
| Descarga y parseo | `node-ical@0.27.2`, `fromURL` | Devuelve un objeto indexado por UID. Las ediciones de una instancia (RECURRENCE-ID) van en `event.recurrences` y las RRULE en `event.rrule`; el sync no usa ninguna de las dos. |
| Escritura | `api/ical/sync/route.ts:45` | `INSERT` en `Booking` (`id` UUID nuevo, `propertyId`, `icalFeedId`, `startDate`, `endDate` como `toISOString().slice(0,10)`, `source` = `airbnb` si el feed es airbnb y **`google` en cualquier otro caso**). |
| UID | — | **No se guarda.** Solo se mete en un arreglo local para contar los eventos sincronizados. |

**Qué hace única una fila de `Booking` hoy:** solo su `id` UUID, distinto en cada inserción. En Respaldo, `Booking` tiene `Booking_pkey` e `idx_booking_property_dates`, este último **no único**. No existe ninguna restricción por feed+UID ni por feed+fechas.

## 2. Qué pasa al sincronizar (comprobado en el arnés)

Feed con dos eventos: `r1` (reserva, del 1 al 5 de marzo) y `b1` (bloqueo, del 10 al 12 de marzo).

| Sync | Feed | Filas del feed | Resultado |
|---|---|---|---|
| 1.ª | r1, b1 | 2 | Correcto |
| 2.ª | **El mismo feed** | **4** | ❌ Las dos filas se duplican |
| 3.ª | r1 con `STATUS:CANCELLED`, b1 ausente | **5** | ❌ La cancelada se inserta como ocupada; b1 nunca se borra |
| 4.ª | r1 movida un día (mismo UID) | **6** | ❌ Se crea una fila nueva; las fechas viejas siguen bloqueadas |

Además:
- **No es transaccional.** Si un feed falla a mitad del proceso, el endpoint devuelve 500 y deja insertadas las filas de los feeds anteriores. Un error de red en un feed corta los demás.
- **No guarda `lastSyncedAt`**, porque la columna no existe; el código registra «Skipping lastSyncedAt update».

## 3. Efecto en lo que ve la gente

| Consumidor | Qué hace con `Booking` | Efecto de los duplicados y de las filas fantasma |
|---|---|---|
| Ficha pública: `AvailabilityCalendar` (`casas/[slug]/page.tsx:58`) | Marca como ocupado cualquier día dentro de un rango | Los duplicados exactos no se notan, pero **cancelaciones y cambios de fecha dejan días bloqueados para siempre**: noches que no se pueden vender |
| Búsqueda `/casas` (`casas/page.tsx:58`) | `NOT EXISTS Booking` en el rango | La propiedad **desaparece de la búsqueda** en esas fechas fantasma |
| Consulta `POST /api/messages` (`:41-52`) | Rechaza fechas ocupadas | Rechaza consultas en fechas que en realidad están libres |
| Panel `CalendarBoard` / `panel/consultas` | Lista cada fila | Muestra entradas repetidas. **No se pueden desbloquear desde la UI**: `isUnlockableBlock` solo acepta `host-block`; se limpian solo por SQL |

## 4. Causa raíz y dónde corregir

**Causa raíz:** `route.ts` hace un `INSERT` incondicional por cada `VEVENT` y no guarda ni compara el UID, así que no hay nada que permita reconocer un evento ya importado. Tampoco hay reconciliación: nunca se borra ni se actualiza lo que dejó de estar en el feed.

**Dónde corregir:** dentro del bucle por feed de `api/ical/sync/route.ts`. Hay que reemplazar el `INSERT` por evento por una **reconciliación por feed**: el conjunto de UIDs vigentes del feed (sin los `CANCELLED`) pasa a ser la verdad de ese feed. Lo que coincide se inserta o se actualiza, y lo que no está se borra, incluidas las filas antiguas sin UID.

## 5. Otros hallazgos

- `Booking.summary` **existe en Respaldo** pero no está en `schema.ts` ni en ningún `scripts/sql`. Es una deriva del esquema; hay que confirmar si también existe en main.
- Cualquier feed que no sea airbnb se marca como `google`, aunque sea Booking.com o VRBO.
- Las fechas de los eventos de día completo dependen de la zona horaria del servidor (`toISOString`). En Vercel (UTC) es correcto; en un servidor con zona UTC+ se correrían un día.
- **Respaldo no tiene feeds ni filas iCal** (`IcalFeed` vacío; `Booking` tiene 4 manuales), así que allí no hay duplicados que limpiar.
- **Producción no se revisó.** Consulta de solo lectura para hacerlo:

```sql
SELECT "icalFeedId", "startDate", "endDate", count(*) AS copias
FROM "Booking" WHERE "icalFeedId" IS NOT NULL
GROUP BY 1, 2, 3 HAVING count(*) > 1 ORDER BY copias DESC;
```

## 6. Propuesta de corrección (fase 2, pendiente de aprobar)

**A) Recomendada: UID persistido y restricción en la base.**
1. SQL (aplicar en Respaldo y luego en main): columna `Booking.icalUid text` e índice **único parcial** `(icalFeedId, icalUid) WHERE icalFeedId IS NOT NULL`. La clave del UID incluye el RECURRENCE-ID cuando existe.
2. Una sentencia atómica por feed, que revalida el permiso: inserta o actualiza las fechas por `(icalFeedId, icalUid)` y borra las filas del feed cuyo UID ya no viene, o que no tienen UID (filas antiguas).
3. Los eventos `STATUS:CANCELLED` no entran en el conjunto vigente, así que se borran.
4. Si un feed falla al descargarse, **no se toca** ninguna de sus filas; se reporta en la respuesta (`failedFeeds`) y se sigue con los demás.
5. Test de regresión: el mismo feed dos veces da una fila por UID; también cubre cancelada, ausente, movida, feed caído y filas antiguas sin UID.

**B) Sin SQL:** reemplazar por feed (borrar todas sus filas e insertar las vigentes), deduplicando por UID en memoria. Es más simple y cabe mejor en 2 h, pero la base no lo garantiza: dos sincronizaciones al mismo tiempo podrían duplicar.

Se recomienda **A**: la base garantiza la unicidad aunque luego se añada un cron o haya reintentos, que es justo el riesgo del alta en Airbnb.

## 7. Fase 2 implementada (opción A)

| Pieza | Cambio |
|---|---|
| `scripts/sql/booking-ical-uid.sql` | `Booking.icalUid` e índice único parcial `Booking_icalFeed_uid_unique (icalFeedId, icalUid) WHERE icalFeedId IS NOT NULL`. No modifica filas. |
| `packages/db/src/schema.ts` | La misma columna y el mismo índice. |
| `apps/web/src/lib/ical-sync.ts` | Funciones puras: `isCalendar` (sin `VCALENDAR` cuenta como feed caído), `feedEvents` (una entrada por UID+RECURRENCE-ID, sin `CANCELLED`, y `nouid:<inicio>:<fin>` estable si falta el UID) e `icalDay` (los eventos de día completo usan la fecha local, no UTC). |
| `apps/web/src/app/api/ical/sync/route.ts` | Por feed: inserta o actualiza por `(icalFeedId, icalUid)` revalidando el permiso, y después borra las filas del feed que no están vigentes, incluidas las antiguas sin UID. Un feed caído o que devuelve HTML se salta sin tocar sus filas (`failedFeeds`). Si no se pudo leer ningún feed, responde 502. La respuesta añade `removed`. |
| `CalendarBoard.tsx` + `messages` | Si algún feed no se pudo leer, avisa «Sincronizado, pero N calendarios externos no se pudieron leer…» (es/en/fr). |
| `scripts/test-ical-idempotent.cjs` | Regresión: el mismo feed 2–3 veces da una fila por UID con el mismo id; una reserva movida actualiza su fila; cancelada y ausente se retiran; las filas antiguas sin UID se reemplazan; un feed caído o HTML conserva sus fechas; si ninguno se lee, 502; un calendario vacío válido limpia; manual y host-block quedan intactos; un colaborador solo reconcilia sus feeds. **Falla contra el `route.ts` anterior.** |

**Por qué no es una sola transacción:** el driver `neon-http` no tiene transacciones interactivas. Se ordenó para que un fallo parcial sea seguro: primero inserta o actualiza (el índice único impide duplicados aunque haya dos sincronizaciones a la vez) y después borra. Si el borrado falla, quedan fechas de más bloqueadas hasta el siguiente sync; nunca se liberan fechas por error.

**Sin resolver en esta tarea:** las RRULE no se expanden (se importa solo la primera ocurrencia, igual que antes; Airbnb no usa RRULE), los feeds que no son Airbnb se siguen marcando como `google`, y la deriva de `Booking.summary` sigue ahí.

## 8. Dar de alta el feed de Airbnb (cuando tengan el enlace)

> **Actualización 10-11-2026 (T-4739):** ya hay pantalla. En `/panel/propiedades/[id]` → «Calendarios externos (iCal)» se pega el enlace `.ics`, se elige la plataforma (Airbnb, Booking.com, VRBO, Google u otra) y se pulsa «Sincronizar ahora». Lo pueden hacer el ADMIN o el colaborador dueño. El SQL de abajo queda solo como respaldo manual.

Antes no había pantalla para hacerlo. En **Respaldo**, y después en main:

```sql
-- 1) Buscar la propiedad
SELECT id, slug, "rentalType" FROM "Property" WHERE slug = '<slug-de-la-casa>';
-- 2) Alta del feed (la URL de exportación de Airbnb lleva un token: no compartirla)
INSERT INTO "IcalFeed" (id, "propertyId", url, source)
VALUES (gen_random_uuid()::text, '<id-de-la-propiedad>', '<url .ics de Airbnb>', 'airbnb');
```

La propiedad tiene que ser `nocturna` o `ambas`: las `anual` se omiten.

## 9. Alta desde el panel (T-4739, 10-11-2026)

| Pieza | Ubicación |
|---|---|
| Servicio | `apps/web/src/lib/ical-feeds.ts`: validación del enlace, alta, edición, quitar y `bookingSourceFor` |
| API | `POST/GET /api/properties/[id]/ical-feeds`, `PATCH/DELETE /api/properties/[id]/ical-feeds/[feedId]` (ADMIN o dueño; `managedProperties`) |
| UI | `components/panel/IcalFeedsEditor.tsx`, en la ficha de la propiedad junto a tarifas y disponibilidad (se oculta en renta anual, como ellas) |
| Test | `scripts/test-ical-feeds.cjs` |

- **Enlace:** solo `https` (`webcal://` se convierte en `https://`), máximo 2000 caracteres. Se rechazan `localhost`, IPs literales, `.local`/`.internal`, hosts sin punto, puertos distintos de 443 y credenciales en la URL: el servidor descarga el enlace y no debe poder sondear la red interna. **Límite:** no se resuelve el DNS, así que un dominio público que apunte a una IP privada no se detecta; el riesgo es bajo porque solo lo usan ADMIN y dueños autenticados.
- **Tope y duplicados:** hasta 5 calendarios por propiedad y sin enlaces repetidos (409).
- **El token es privado:** en la lista se muestra recortado (host + final); completo solo al editar.
- **Origen al sincronizar:** `Booking.source` ahora es `airbnb`, `booking`, `vrbo` u `other` según el feed. Los feeds antiguos (`MANUAL` o `google`) siguen como `google`. El calendario muestra Airbnb y Google con su nombre y los demás como externos.
- **Quitar:** borra el feed y sus fechas importadas, que son espejo del calendario externo, **salvo** que alguna tenga desglose (renta, aseo, impuestos) o atribución de referido capturados. En ese caso responde 409 y no toca nada; se puede editar el enlace en su lugar.
- **Sin SQL:** `IcalFeed` ya existía.

### 9.1 Crear la propiedad con su calendario (T-4739)

- **El `.ics` de Airbnb NO trae datos del anuncio.** Comprobado el 10-11-2026 con un enlace real: cabecera `PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN`, sin `X-WR-CALNAME`, y solo eventos «Airbnb (Not available)» con fechas y UID. No hay título, descripción, fotos, dirección ni capacidad. Por eso no se puede crear una ficha «desde el enlace». Leer la página del anuncio (*scraping*) se descartó: va contra los términos de Airbnb, se rompe sin aviso y no hay API pública.
- **Lo que sí hay:** en «Nueva propiedad», un campo opcional «Calendario externo». El enlace viaja en el mismo `POST /api/properties`; sus claves (`icalUrl`, `icalSource`) se separan antes de `propertyInput`, que rechaza claves desconocidas.
  - El enlace se valida **antes** de crear la ficha: si es inválido, responde 400 `INVALID_ICAL_URL` y no se crea nada.
  - Después se crea el feed, el cliente sincroniza y se abre la ficha con `?ical=synced|syncFailed|feedFailed`, que el editor de calendarios muestra como aviso.
  - En renta anual el campo se oculta y el servidor lo ignora.
- **Título provisional:** si el enlace es de Airbnb, el formulario ofrece rellenar los títulos vacíos con «Airbnb · anuncio {número}», sacado de la URL (`lib/ical-link.ts`), para editarlo antes de guardar.

### 9.2 Sincronización automática (T-4739, plan Hobby)

- **Cron diario único:** `vercel.json` → `0 12 * * *` → `/api/cron/daily` (06:00 CDMX; en Hobby Vercel lo puede correr dentro de esa hora). Sincroniza todos los feeds de propiedades no anuales, con 4 en paralelo y 8 s como máximo por feed. El día 1 (hora MX) envía además el reporte mensual. Hobby permite pocos cron jobs y como mucho uno al día, por eso es uno solo.
- **Antes de cada consulta pública** (`/api/messages`, solo renta nocturna/ambas): si los calendarios de **esa** casa no se sincronizaron en los últimos **10 minutos**, se refrescan antes de comprobar disponibilidad. Se espera como máximo **~4 s** en total. Si Airbnb tarda o falla, la consulta sigue con las fechas guardadas y el fallo queda registrado. Así, una fecha recién reservada en Airbnb no se puede consultar. Es una descarga saliente por petición pública, acotada por el rate limit de consultas (5 cada 15 min por IP) y por la ventana de 10 min por casa.
- **El botón «Sincronizar ahora»** se mantiene, con la misma respuesta que antes.
- **Estado por calendario** (`IcalFeed.lastAttemptAt`, `lastSyncedAt`, `lastError`, SQL `scripts/sql/ical-feed-sync-status.sql`): el panel muestra «Última sincronización», el error del último intento (`TIMEOUT`, `NOT_A_CALENDAR`, `FETCH_FAILED`) y un aviso si pasan más de 36 h sin sincronizar con éxito.
- **La lógica vive en `lib/ical-sync-runner.ts`** (upsert por UID y luego retiro, sin cambios respecto a T-4680), compartida por el botón, el cron y la consulta. `node-ical` se carga en cada sync, así que los tests pueden sustituirlo; los tests que ya existían pasan sin cambios.
- ⚠️ **SQL antes del deploy:** sin las columnas nuevas fallan **la ficha de la propiedad en el panel** y agregar calendarios. La sincronización y las consultas siguen funcionando, porque esos pasos atrapan el error, pero sin estado ni refresco por antigüedad.

## T-5674 (Airbnb F1): sync sin pérdida — 3 dic 2026

Hallazgo: tras T-4680 el sync seguía **borrando toda fila del feed ausente en el `.ics`**, incluidas estancias terminadas, filas con importes o referido capturados y, si el feed llegaba vacío, todas las de la casa. Además descargaba con `node-ical.fromURL` sin tope de tamaño ni comprobar que el calendario llegara completo.

Cambio (`apps/web/src/lib/ical-sync-runner.ts`, `ical-sync.ts`), sin SQL ni columnas nuevas:

| Caso | Antes | Ahora |
|---|---|---|
| Fila ausente, futura (inicio ≥ hoy en México) y sin datos propios | Se borra | Se borra (libera fechas, igual que antes) |
| Fila ausente pasada o en curso | Se borra | Se conserva |
| Fila ausente con `rentAmount`/`cleaningCost`/`taxes`/`commissionPercent`/`referralMessageId` | Se borra | Se conserva |
| `.ics` válido sin ningún VEVENT y hay algo que liberar | Borra todo | `EMPTY_FEED`: conserva; libera solo si sigue vacío en una lectura ≥ 30 min después de la primera |
| `.ics` con solo VEVENT `CANCELLED` | Retira | Retira (es evidencia explícita, no «vacío») |
| Respuesta sin `END:VCALENDAR` o con VEVENT sin cerrar | Parseaba lo que llegara | `TRUNCATED`, no toca nada |
| Más de 2 MB | Sin límite | `TOO_LARGE`, no toca nada |
| Redirección a host no público (IP literal, localhost…) | Seguía | `FETCH_FAILED`, no toca nada |

El resultado de cada feed trae `kept`: filas que Airbnb ya no lista pero se conservaron (aviso en panel = fase F3). Pruebas: `scripts/test-ical-no-loss.cjs`; el arnés (`test-property-access.cjs`) simula la descarga con `fetch` a partir del mismo `mockModule('node-ical', { fromURL })`.

No cubierto: DNS de un host público que resuelva a IP privada (mismo límite que el alta del enlace); filas antiguas sin `icalUid` que sean pasadas se conservan y podrían duplicarse si el feed las vuelve a traer (en ensayo, 0 filas iCal sin UID al 3-dic).

## T-5676 (Airbnb F4): sync cada 3 h — 3 dic 2026

Vercel Hobby permite un solo cron diario (`/api/cron/daily`, 06:00 MX). Ese endpoint no se puede llamar más seguido porque también envía los avisos de gastos (cada día) y el reporte mensual (día 1).

- **`GET /api/cron/ical`** (`apps/web/src/app/api/cron/ical/route.ts`): solo `syncAllFeeds()`. Usa el mismo `CRON_SECRET` y falla cerrado. Responde el resumen sin URLs. Devuelve 502 si ningún calendario se pudo leer y 500 si el sync lanza.
- **`.github/workflows/ical-sync.yml`**: cada 3 h, en el minuto 17 UTC, más el botón *Run workflow*. Necesita dos secretos del repo, `ICAL_SYNC_SITE_URL` y `CRON_SECRET` (el mismo valor que en Vercel). Sin ellos, el job termina con un aviso y no llama a nada. Una respuesta distinta de 200 hace fallar el job y GitHub avisa por correo.
- El cron diario de Vercel se queda igual.
- Texto del panel (`icalFeeds.autoSync`): «cada 3 horas». Solo es cierto una vez configurados los secretos.
- Pruebas: `scripts/test-ical-cron.cjs`.
- No cubierto: GitHub retrasa o pausa los horarios programados (best effort) y solo corren desde `main`. Si el dominio tiene Deployment Protection de Vercel, la llamada recibirá 401/403.

## T-5677 (Airbnb F2): reserva vs bloqueo — 3 dic 2026

Feed real de Airbnb (arian-ocean-vallarta, leído en solo lectura el 3-dic y redactado): 9 VEVENT.
- **Reservas:** 4 traen `SUMMARY:Reserved` y una `DESCRIPTION` con «Reservation URL: https://www.airbnb.com/hosting/reservations/details/<código de 10 caracteres>» y «Phone Number (Last 4 Digits)».
- **Bloqueos:** 5 traen `SUMMARY:Airbnb (Not available)`, sin descripción.
- **El feed ya no traía las estancias terminadas** (empieza el 1-dic; las de noviembre no aparecían). Esto confirma que T-5674 era necesario.

Cambio:
- **Columnas nuevas en `Booking`:** `icalKind` (`reservation` / `block` / NULL) y `confirmationCode`. SQL en `scripts/sql/booking-ical-kind.sql`, con rollback. **Aplicarlo antes del deploy.**
- **Clasificación:** `ical-sync.ts`, `icalKind()`. `Reserved` = reserva; `Not available`, `Unavailable` o `Blocked` = bloqueo; cualquier otro texto = NULL, que se trata como antes.
- **Código:** `confirmationCode()` lo saca solo de enlaces `airbnb.*/hosting/reservations/details/…`. Ni el enlace ni los dígitos del teléfono se guardan.
- **Bloqueos (`icalKind = 'block'`):** quedan fuera de `/panel/reservas`, del detalle, del reporte mensual y del aviso de limpieza (`stayOnly()` en `booking-details.ts`). En el calendario siguen ocupando las fechas, con la etiqueta «Bloqueado en la plataforma». En Consultas y en la ficha de la propiedad aparecen como «Bloqueo de airbnb».
- **Pruebas:** `scripts/test-ical-kind.cjs`, con un fixture sintético de la misma estructura.

### T-5677 (ampliación): días de limpieza / preparación

Airbnb no marca «limpieza»: el tiempo de preparación llega como `Airbnb (Not available)`. En arian, los 4 bloqueos de 1 noche caían justo antes de una entrada o justo después de una salida.

- **Regla deducida** (`markCleaning`, `ical-sync.ts`): un bloqueo de 1 a 2 noches (`CLEANING_MAX_NIGHTS`) que termina el día de entrada de una reserva del **mismo feed**, o empieza el día de su salida, se guarda como `icalKind = 'cleaning'`. Lo demás sigue como bloqueo. Es una inferencia: un bloqueo manual corto pegado a una reserva también se leería como limpieza.
- **Calendario:** color propio (teal) y la leyenda «Limpieza / preparación (deducido de la plataforma)». Sigue ocupando las fechas.
- **Reporte mensual** (panel, Excel y PDF): en cada casa, una fila por limpieza (fechas, noches del mes, «Limpieza / preparación (deducido de Airbnb)») debajo de sus reservas. Sin importes, no cuenta como reserva y no cambia los subtotales. En el panel se muestra además el total de noches de limpieza de la casa. Con filtro por referidor no se listan.
- Fuera de Reservas y sin aviso de limpieza propio. El CHECK del SQL admite `'cleaning'`.
- **Calendario, marco por estancia** (`stayFrame`, `CalendarBoard.tsx`): cada día ocupado lleva borde arriba y abajo; el de entrada, borde izquierdo grueso, y el de la última noche, el derecho. Dos estancias seguidas del mismo color se leen como bloques separados. Los bloqueos de la plataforma (`icalKind = 'block'`) tienen color propio (rosa claro) y su propia entrada en la leyenda. QA visual con el componente y el Tailwind reales, sin BD.
- **Paleta del calendario (revisión de ruido visual, 3-dic):**
  - **Antes:** 7 familias genéricas de Tailwind con saturación del 77 al 96 %. El número en blanco sobre `rose-500` (3.67:1) y sobre `blue-500` (3.68:1) **no pasaba WCAG AA**.
  - **Ahora:** rellenos mate claros derivados de la paleta café/papel, con texto oscuro (≥ 8.5:1 en claro y ≥ 8.4:1 en oscuro). El marco usa el tono oscuro de cada tipo (`--stay-frame`). Los bloqueos de la plataforma van rayados, para no distinguirse solo por el color (WCAG 1.4.1). La leyenda lleva un borde de ≥ 5:1 (WCAG 1.4.11).
  - Se revisó con capturas en claro y en oscuro.
  - **Paleta final «Mar»** (elegida por el usuario entre tres opciones, sin rojos ni rosas): Airbnb azul petróleo `#c6d8de`, reserva directa café `#e3d3c4`, limpieza salvia `#d3dfc9`, Google lila gris `#d6d2e2` y bloqueo de la plataforma gris neutro rayado. Contraste del número ≥ 8.9:1 en claro y ≥ 8.4:1 en oscuro.

## T-5704: calendario multi-casa y aviso de sincronización (Airbnb F3)

Rediseño del calendario del panel según el lienzo «Alia for Rent — Rediseño panel de anfitrión» (pantalla Calendario).

- **Una línea de tiempo** para todas las casas (`CalendarBoard.tsx`): una fila por casa y una columna por noche. El nombre de la casa queda fijo al desplazarse de lado. Bajo el nombre van las noches ocupadas del mes.
  - Cada día sigue siendo un botón: el detalle al tocar, el aviso a limpieza, el enlace a la reserva, bloquear con dos clics y desbloquear funcionan igual que antes.
  - Las barras con nombre (`monthSegment`) son solo dibujo (`aria-hidden`), para no leerse dos veces.
  - Se conservan el marco por estancia y la paleta «Mar».
- **Aviso de sincronización (F3):** `occupationCalendar` devuelve `feedAlerts`: los calendarios externos con `lastError`, solo de las casas que gestiona la persona y **sin URL**. El panel muestra un aviso arena (no rojo) con la fuente, la casa, la última sincronización correcta y **Reintentar**, que llama al mismo `POST /api/ical/sync`. `EMPTY_FEED` tiene su propio texto: el calendario llegó vacío y se conservaron las fechas.
- **Leyenda corta:** Airbnb, reserva directa, bloqueo de la plataforma y bloqueo de la propietaria a la vista; limpieza, Google y externo detrás de «Ver otros 3 tipos».
- El botón Sincronizar deja el rosa y pasa a botón neutro.
- Sin SQL: `IcalFeed.lastError` y `lastSyncedAt` ya existían (T-4739).
- **Revisión en celular** (Samsung A25, vertical a 384 px y horizontal a 804 px, con el componente real y datos ficticios):
  - El usuario vio el calendario muy pequeño. Además, en horizontal los días medían 30 px, porque la regla móvil solo se activaba por debajo de 768 px.
  - **Ahora:** filas de 56 px; días de 40 px en escritorio y **44 px en cualquier pantalla táctil** (`pointer: coarse`), sin importar el ancho; textos más grandes. En pantallas angostas la columna del nombre mide 104 px y la ocupación se lee corta («25/31 noches»).
  - Revisión automática en el teléfono: 0 de 129 botones por debajo de 44 × 44 px, sin desborde horizontal, sin texto menor de 12 px y sin errores de consola. Se comprobaron a mano el detalle al tocar un día y el desplazamiento lateral con los nombres fijos.

### T-5704 (ampliación): menú lateral agrupado y «Mis propiedades» (rediseño del panel)

- **Menú** (`panel/layout.tsx`): en escritorio pasa a una columna fija a la izquierda, con grupos **Propiedades / Huéspedes / Negocio** y **Administración** (solo ADMIN).
  - Mismos enlaces por rol que antes; las pruebas de acceso los leen.
  - `PanelNavActive` marca la sección actual con `aria-current`.
  - Estilos en `panel-skin.css`: enlaces planos, el activo con el color de selección y 44 px de alto en pantallas táctiles.
  - El celular conserva su barra inferior y «Más».
- **Mis propiedades** (`panel/page.tsx` + `lib/panel-property-cards.ts`): tarjeta con portada (`Media`), estado, consultas y sin leer, y próxima estancia real (sin bloqueos, limpiezas ni bloqueos del dueño).
  - Editar y Gastos quedan a la vista. En la casa publicada, **Despublicar** pasa al menú ⋯ y pide confirmación. En el borrador, Publicar/Aprobar sigue a la vista.
  - «Crear propiedad» es la acción principal (`panel-primary`).
- **Lección:** dentro de una subconsulta en `sql\`\``, `${properties.id}` sale sin el nombre de la tabla y se resolvía contra la tabla interna (`Media.id`, `Message.id`). Hay que escribir `"Property"."id"`. Lo atrapó la prueba nueva.
- **Tarifas y Mensajes dentro del panel:** antes enlazaban a `/admin/tarifas` y `/admin/mensajes`, que usan otro layout, así que al pulsarlas se perdía el menú. Ahora tienen su ruta en el panel (`/panel/tarifas`, `/panel/mensajes`) con la misma consulta y los mismos permisos:
  - La consulta de mensajes está en `lib/manager-messages.ts`.
  - El contenido de tarifas está en `admin/tarifas/view.tsx`, y se llama como función para revisar los permisos antes de pintar.
  - Las acciones de tarifas vuelven a la página de origen (`returnTo`, que solo acepta `/panel/tarifas` o `/admin/tarifas`).
  - Las rutas `/admin` siguen funcionando; por ejemplo, el enlace del correo de aviso de consulta.
- **Secciones de la propiedad bajo el menú lateral:**
  - En escritorio el riel de secciones (al editar una propiedad) ya no ocupa una columna a la derecha. `RailDock` lo acopla con `createPortal` al hueco `#panel-side-slot` del layout, bajo el menú. En móvil, o donde no exista el hueco, se queda plegable arriba del editor.
  - El CSS oculta el riel en su sitio si el hueco existe (`body:has(#panel-side-slot)`), para que no salte antes de acoplarse.
  - `PanelNavActive` ignora los enlaces del hueco, que son anclas de la propia página.
  - Las filas tienen el estilo del menú: nombre, interruptor y flechas. En pantallas táctiles los objetivos son de 44 px. Revisado en el Samsung en vertical: 0 de 27 objetivos pequeños y sin desborde.

## Sync Airbnb, fase A: el portal exporta su calendario — 11 dic 2026

Plan y razones: `docs/PROPUESTA-AIRBNB-SYNC.md`. Hasta ahora el portal solo **leía** Airbnb; lo que se apartaba o bloqueaba en el portal no llegaba allá, y si alguien lo bloqueaba a mano en Airbnb volvía por iCal como «Bloqueado en la plataforma», sin nombre.

- **`GET /api/calendar/<token>.ics`**: VEVENT de día completo para `BlockDate` (bloqueos y apartados) y `Booking` sin feed con origen `manual` o `host-block`, que no hayan terminado. Nunca lo que vino de un iCal (eco), ni otros orígenes (lista blanca). `SUMMARY:Not available`, sin nombres ni teléfonos. UID estable por fila, `DTEND` exclusivo, CRLF y líneas plegadas a 75. Error de base → 503 con `Retry-After`, nunca vacío.
- **Token**: 192 bits en la tabla `CalendarExport` (una fila por casa), cambiable y revocable desde la ficha («Calendario del portal para Airbnb»). Solo ADMIN o el colaborador que gestiona la casa.
- **SQL**: `scripts/sql/calendar-export.sql` (tabla nueva, aditiva). Sin aplicarlo, la ficha oculta la sección y la ruta responde 503; lo demás no cambia.
- **Piloto**: crear el enlace en una casa, pegarlo en Airbnb (Calendario → Disponibilidad → Conectar calendarios → Importar), crear un bloqueo de prueba a futuro, confirmar que aparece en Airbnb (hasta ~3 h) y que la ficha muestra «Última lectura del enlace» con una hora posterior a la creación, y quitarlo.
- Pruebas: `scripts/test-calendar-export.cjs`.
- No cubierto: si Airbnb devuelve como «Not available» en su propio `.ics` lo que importó del portal (eco). El calendario del panel ya pinta primero lo propio (PR #63), así que no esconde el nombre.

## Sync Airbnb, fase B: sync cada 30 min con cron externo — 11 dic 2026

Medido el 11-dic con `gh run list`: el workflow programado «cada 3 h» corrió 1–3 veces al día (GitHub descarta corridas programadas). Con el cron diario de Vercel, una reserva nueva de Airbnb podía tardar más de 12 h en verse.

- **`ICAL_CRON_SECRET`** (opcional, ≥ 16 caracteres): clave que **solo** abre `GET /api/cron/ical`. El cron diario (`/api/cron/daily`, que manda correos) no la acepta. `CRON_SECRET` sigue sirviendo para GitHub y Vercel. Código: `apps/web/src/lib/cron-auth.ts`.
- **Rastro de lo liberado**: cada fila que el sync retira deja en el log de Vercel una línea `iCal retirado {feedId, propertyId, bookings:[{id,start,end}]}`, sin URL ni datos del huésped. Para un historial que dure más que los logs haría falta una tabla (no incluida).
- Pruebas: `scripts/test-ical-cron.cjs`.

### Configurarlo (equipo con acceso a Vercel)

1. Generar una clave aleatoria de 32+ caracteres (p. ej. `openssl rand -base64 32`) y guardarla en Vercel → Settings → Environment Variables como `ICAL_CRON_SECRET` (Production). Redesplegar.
2. En un servicio de cron gratuito que permita cabeceras (p. ej. cron-job.org), crear un trabajo:
   - URL: `https://<dominio de producción>/api/cron/ical`, método GET.
   - Cabecera: `Authorization: Bearer <ICAL_CRON_SECRET>`.
   - Cada 30 minutos. Avisar por correo si falla (la ruta responde 502 si no pudo leer ningún calendario).
3. Comprobar en el historial del servicio que responde 200 y, en la ficha de una casa, que «Última sincronización» avanza.
4. Cuando funcione, cambiar el texto del panel `icalFeeds.autoSync` («cada 3 horas») a «cada 30 minutos».

Si la clave se filtra, lo peor que puede pasar es una sincronización de más: se cambia en Vercel y en el servicio.
