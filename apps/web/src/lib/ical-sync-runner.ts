import 'server-only';
// Sincronización iCal reutilizable (lógica de T-4680):
//   1) upsert de los eventos vigentes por (icalFeedId, icalUid); 2) retirar los que ya no vienen.
// T-5674: (2) solo retira estancias futuras sin datos propios; un feed vacío se confirma en dos lecturas; la descarga
//   tiene tope de tamaño y exige un calendario completo (END:VCALENDAR).
//   Un feed caído o que no parsea como calendario NO se toca (nunca libera fechas por error).
// T-4739 añade: límite de tiempo por feed, estado por feed (lastAttemptAt/lastSyncedAt/lastError) y tres
// disparadores — botón del panel (gestor), cron diario (sistema) y refresco previo a una consulta pública.
import { db, icalFeeds, properties } from '@portal/db';
import { and, eq, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { calendarTextError, feedEvents, isCalendar, MAX_FEED_BYTES } from './ical-sync';
import { bookingSourceFor, validateIcalUrl } from './ical-feeds';
import { inquiryToday } from './inquiry-validation';
import { AccessError, managedProperties, type PropertyManager } from './property-access';

type Feed = { id: string; propertyId: string; url: string; source: string };
export type FeedResult = { feedId: string; status: 'ok' | 'failed'; events: number; removed: number; kept: number; error?: string };

export const FEED_TIMEOUT_MS = 8_000;
/** Consulta pública: no volver a descargar si se sincronizó hace menos de esto. */
export const INQUIRY_MAX_AGE_MS = 10 * 60_000;
/** Consulta pública: tope de espera total (la consulta nunca se bloquea por Airbnb). */
export const INQUIRY_BUDGET_MS = 4_000;

function withTimeout<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('TIMEOUT')), ms); })])
    .finally(() => clearTimeout(timer));
}

async function markFeed(feedId: string, ok: boolean, error: string | null, now = new Date()) {
  try {
    await db.update(icalFeeds).set(ok ? { lastAttemptAt: now, lastSyncedAt: now, lastError: null } : { lastAttemptAt: now, lastError: error })
      .where(eq(icalFeeds.id, feedId));
  } catch (statusError) { console.error(`iCal: no se pudo guardar el estado del feed ${feedId}:`, statusError); }
}

/** T-5674: errores conocidos de lectura (el resto se guarda como FETCH_FAILED, sin detalles de la URL). */
export const FEED_ERRORS = ['TIMEOUT', 'NOT_A_CALENDAR', 'TRUNCATED', 'TOO_LARGE', 'EMPTY_FEED', 'FETCH_FAILED', 'SAVE_FAILED'] as const;
/** T-5674: un feed vacío solo libera fechas si sigue vacío en una lectura separada al menos esto de la primera. */
export const EMPTY_FEED_CONFIRM_MS = 30 * 60_000;

/**
 * T-5674: descarga el .ics con tope de tamaño y comprueba que llegó completo ANTES de parsearlo.
 * Tras redirecciones, el destino final debe seguir siendo un https público (mismo criterio que al dar de alta el enlace).
 */
async function downloadCalendar(url: string, signal: AbortSignal) {
  const response = await fetch(url, { headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1' }, redirect: 'follow', signal });
  if (!response.ok || (response.url && !validateIcalUrl(response.url))) throw new Error('FETCH_FAILED');
  if (Number(response.headers.get('content-length')) > MAX_FEED_BYTES) throw new Error('TOO_LARGE');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('FETCH_FAILED');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FEED_BYTES) { await reader.cancel(); throw new Error('TOO_LARGE'); }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  const problem = calendarTextError(text);
  if (problem) throw new Error(problem);
  // Carga diferida: se resuelve en cada sync (los tests pueden sustituir node-ical después de cargar este módulo).
  const ical = await import('node-ical');
  return ical.sync.parseICS(text);
}

/**
 * Sincroniza UN feed. `scope` es la condición extra de permiso que se revalida dentro de cada escritura
 * (managedProperties del gestor, o `true` para el sistema). Lanza AccessError solo si el gestor perdió el permiso.
 * `now` solo se inyecta en tests: decide qué es «pasado» (hora de México) y cuándo se confirma un feed vacío.
 */
export async function syncFeed(feed: Feed, scope: SQL, timeoutMs = FEED_TIMEOUT_MS, now = new Date()): Promise<FeedResult> {
  let events, vevents = 0;
  const controller = new AbortController();
  try {
    const parsed = await withTimeout(downloadCalendar(feed.url, controller.signal), timeoutMs);
    if (!isCalendar(parsed)) throw new Error('NOT_A_CALENDAR');
    events = feedEvents(parsed);
    vevents = Object.values(parsed).filter(entry => entry?.type === 'VEVENT').length;
  } catch (error) {
    controller.abort();
    const known = error instanceof Error && (FEED_ERRORS as readonly string[]).includes(error.message);
    const message = known ? (error as Error).message : 'FETCH_FAILED';
    console.warn(`iCal: feed ${feed.id} no se pudo leer (${message}); se conservan sus fechas`);
    await markFeed(feed.id, false, message, now);
    return { feedId: feed.id, status: 'failed', events: 0, removed: 0, kept: 0, error: message };
  }
  const today = inquiryToday(now);
  // T-5674: solo se libera lo que el sync puede volver a traer sin perder nada: estancias que aún no empiezan y
  // sin datos capturados en el portal (importes, referido/comisión). Lo demás se conserva aunque Airbnb ya no lo liste.
  const releasable = sql`"startDate" >= ${today}::date and "rentAmount" is null and "cleaningCost" is null and "taxes" is null
    and "commissionPercent" is null and "referralMessageId" is null`;
  if (vevents === 0) {
    // Un .ics sin ningún VEVENT puede ser real o un fallo de Airbnb (uno con VEVENT CANCELLED sí es evidencia explícita). Si hay algo que liberar, se exige una
    // segunda lectura vacía separada por EMPTY_FEED_CONFIRM_MS antes de tocar nada.
    const [pending] = (await db.execute(sql`
      select count(*) as "n" from "Booking" where "icalFeedId" = ${feed.id} and "propertyId" = ${feed.propertyId} and ${releasable}
    `)).rows as { n: number | string }[];
    if (Number(pending?.n ?? 0) > 0) {
      const [state] = await db.select({ lastError: icalFeeds.lastError, lastAttemptAt: icalFeeds.lastAttemptAt }).from(icalFeeds)
        .where(eq(icalFeeds.id, feed.id)).limit(1);
      const since = state?.lastAttemptAt ? new Date(state.lastAttemptAt).getTime() : NaN;
      const confirmed = state?.lastError === 'EMPTY_FEED' && now.getTime() - since >= EMPTY_FEED_CONFIRM_MS;
      if (!confirmed) {
        console.warn(`iCal: feed ${feed.id} llegó vacío; se conservan sus fechas hasta confirmarlo en otra lectura`);
        // La primera marca fija el inicio de la espera; lecturas vacías intermedias no la reinician.
        if (state?.lastError !== 'EMPTY_FEED') await markFeed(feed.id, false, 'EMPTY_FEED', now);
        return { feedId: feed.id, status: 'failed', events: 0, removed: 0, kept: 0, error: 'EMPTY_FEED' };
      }
    }
  }
  const source = bookingSourceFor(feed.source);
  const guard = and(eq(properties.id, feed.propertyId), eq(icalFeeds.id, feed.id), scope);
  for (const event of events) {
    // Revalidar dueño y relación del feed al escribir, incluso después del fetch remoto.
    const result = await db.execute(sql`
      insert into "Booking" ("id", "propertyId", "icalFeedId", "icalUid", "startDate", "endDate", "source", "icalKind", "confirmationCode")
      select ${crypto.randomUUID()}, ${properties.id}, ${icalFeeds.id}, ${event.uid},
        ${event.startDate}::date, ${event.endDate}::date, ${source}, ${event.kind}, ${event.confirmationCode}
      from ${properties} inner join ${icalFeeds} on ${eq(icalFeeds.propertyId, properties.id)}
      where ${guard}
      on conflict ("icalFeedId", "icalUid") where "icalFeedId" is not null
      do update set "startDate" = excluded."startDate", "endDate" = excluded."endDate", "source" = excluded."source",
        "icalKind" = excluded."icalKind", "confirmationCode" = excluded."confirmationCode"
      returning "id"
    `);
    if (!result.rows.length) throw new AccessError(404);
  }
  const keep = events.map(event => event.uid);
  const absent = keep.length === 0 ? sql`1 = 1` : sql`("icalUid" is null or "icalUid" not in (${sql.join(keep.map(uid => sql`${uid}`), sql`, `)}))`;
  const removed = await db.execute(sql`
    delete from "Booking"
    where "icalFeedId" = ${feed.id} and "propertyId" = ${feed.propertyId}
      and ${absent} and ${releasable}
      and exists (select 1 from ${properties} inner join ${icalFeeds} on ${eq(icalFeeds.propertyId, properties.id)} where ${guard})
    returning "id", "startDate", "endDate"
  `);
  // Sync Airbnb, fase B: rastro de cada fecha liberada (sin URL ni datos del huésped), para saber por qué se liberó.
  if (removed.rows.length) console.log('iCal retirado', JSON.stringify({ feedId: feed.id, propertyId: feed.propertyId,
    bookings: (removed.rows as { id: string; startDate: unknown; endDate: unknown }[]).map(row => ({ id: row.id, start: String(row.startDate).slice(0, 10), end: String(row.endDate).slice(0, 10) })) }));
  const [held] = (await db.execute(sql`
    select count(*) as "n" from "Booking" where "icalFeedId" = ${feed.id} and "propertyId" = ${feed.propertyId} and ${absent}
  `)).rows as { n: number | string }[];
  const kept = Number(held?.n ?? 0);
  console.log(`Feed ${feed.id}: ${events.length} vigentes, ${removed.rows.length} retirados, ${kept} conservados fuera del feed`);
  await markFeed(feed.id, true, null, now);
  return { feedId: feed.id, status: 'ok', events: events.length, removed: removed.rows.length, kept };
}

const feedColumns = { id: icalFeeds.id, propertyId: icalFeeds.propertyId, url: icalFeeds.url, source: icalFeeds.source };

/**
 * T-6127: un feed que se leyó bien pero no se pudo GUARDAR (p. ej. un CHECK de la base que rechaza un tipo nuevo,
 * como pasó del 3 al 13-dic con 'cleaning') queda como fallido con SAVE_FAILED y la corrida sigue con los demás.
 * Antes ese error cortaba el sync de TODAS las casas. No se retira nada de ese feed: el retiro va después de guardar.
 * AccessError sí se propaga (el gestor perdió el permiso: comportamiento de T-4680).
 */
async function syncOne(feed: Feed, scope: SQL, timeoutMs: number): Promise<FeedResult> {
  try { return await syncFeed(feed, scope, timeoutMs); }
  catch (error) {
    if (error instanceof AccessError) throw error;
    // Solo la causa de la base (código y restricción); nunca la consulta con sus parámetros ni la URL del feed.
    const cause = (error as { cause?: { code?: string; constraint?: string } } | null)?.cause;
    console.error(`iCal: feed ${feed.id} leído pero no guardado (SAVE_FAILED${cause?.code ? ` · ${cause.code}` : ''}${cause?.constraint ? ` · ${cause.constraint}` : ''}); se conservan sus fechas`);
    await markFeed(feed.id, false, 'SAVE_FAILED');
    return { feedId: feed.id, status: 'failed', events: 0, removed: 0, kept: 0, error: 'SAVE_FAILED' };
  }
}

/** Varias a la vez (máx. `concurrency`) para no agotar el tiempo de la función con muchos feeds. */
async function syncMany(feeds: Feed[], scope: SQL, concurrency = 4, timeoutMs = FEED_TIMEOUT_MS) {
  const results: FeedResult[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, feeds.length) }, async () => {
    while (next < feeds.length) { const feed = feeds[next++]; results.push(await syncOne(feed, scope, timeoutMs)); }
  }));
  return {
    feeds: feeds.length, results,
    synced: results.reduce((n, r) => n + r.events, 0), removed: results.reduce((n, r) => n + r.removed, 0),
    kept: results.reduce((n, r) => n + r.kept, 0),
    failedFeeds: results.filter(r => r.status === 'failed').length,
  };
}

/** Botón «Sincronizar ahora» / calendario del panel: los feeds que gestiona quien pulsa. */
export async function syncManagedFeeds(manager: PropertyManager) {
  const rows = await db.select({ ...feedColumns, rentalType: properties.rentalType }).from(icalFeeds)
    .innerJoin(properties, eq(icalFeeds.propertyId, properties.id)).where(managedProperties(manager));
  const skippedAnnual = rows.filter(row => row.rentalType === 'anual').length;
  if (skippedAnnual) console.info(`iCal: omitidos ${skippedAnnual} feeds de propiedades anuales`);
  const feeds = rows.filter(row => row.rentalType !== 'anual');
  // Un solo recorrido (concurrencia 1) para conservar el comportamiento de T-4680 ante pérdida de permiso.
  return { ...(await syncMany(feeds, managedProperties(manager), 1)), skippedAnnual };
}

/** Cron diario (sistema): todos los feeds de propiedades no anuales. */
export async function syncAllFeeds() {
  const feeds = await db.select(feedColumns).from(icalFeeds).innerJoin(properties, eq(icalFeeds.propertyId, properties.id))
    .where(ne(properties.rentalType, 'anual'));
  return syncMany(feeds, sql`true`);
}

/**
 * Antes de guardar una consulta pública: refresca los calendarios de ESA propiedad si su última sincronización
 * tiene más de INQUIRY_MAX_AGE_MS. Espera como mucho INQUIRY_BUDGET_MS en total; nunca lanza. Si Airbnb tarda o
 * falla, la consulta sigue con las fechas que ya había (y el gestor confirma la reserva después).
 */
export async function refreshPropertyCalendars(propertyId: string, now = new Date()) {
  try {
    const feeds = await db.select(feedColumns).from(icalFeeds).innerJoin(properties, eq(icalFeeds.propertyId, properties.id))
      .where(and(eq(icalFeeds.propertyId, propertyId), eq(properties.published, true), ne(properties.rentalType, 'anual'),
        or(isNull(icalFeeds.lastSyncedAt), lt(icalFeeds.lastSyncedAt, new Date(now.getTime() - INQUIRY_MAX_AGE_MS)))));
    if (!feeds.length) return { refreshed: 0, failedFeeds: 0 };
    const run = syncMany(feeds, sql`true`, feeds.length, INQUIRY_BUDGET_MS);
    const summary = await withTimeout(run, INQUIRY_BUDGET_MS + 500);
    return { refreshed: summary.feeds - summary.failedFeeds, failedFeeds: summary.failedFeeds };
  } catch (error) {
    console.warn(`iCal: refresco previo a la consulta de ${propertyId} no completado (se usan las fechas guardadas):`, error instanceof Error ? error.message : error);
    return { refreshed: 0, failedFeeds: -1 };
  }
}
