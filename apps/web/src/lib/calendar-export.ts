import 'server-only';
// Sync Airbnb, fase A (docs/PROPUESTA-AIRBNB-SYNC.md): el calendario del portal en .ics para que Airbnb lo importe.
// Así lo que se aparta o bloquea en el portal también se bloquea en Airbnb y nadie tiene que bloquearlo a mano allá
// (un bloqueo hecho a mano en Airbnb vuelve por iCal sin decir quién: caso Del Canto, 11-dic).
// Qué se exporta: solo lo que nace en el portal — bloqueos y apartados (BlockDate) y Booking sin feed de origen
// «manual» (reserva directa) u «host-block» (bloqueo de la propietaria). Nunca lo que llegó por un iCal: Airbnb vería
// su propia reserva de vuelta (eco). Sin datos del huésped: cada evento es «Not available».
import { randomBytes } from 'node:crypto';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { db, blockDates, bookings, calendarExports, properties } from '@portal/db';
import { AccessError, managedProperties, type PropertyManager } from './property-access';
import { inquiryToday } from './inquiry-validation';
import { siteUrl } from './seo';
import { releaseExpiredHolds } from './seller-requests';

/** Booking.source que nacen en el portal. Lista blanca: un origen nuevo no se exporta hasta decidirlo. */
export const EXPORTED_BOOKING_SOURCES = ['manual', 'host-block'] as const;
/** Volver a marcar «Airbnb lo leyó» como mucho cada tanto (Airbnb lo lee cada ~3 h; cada lectura no escribe). */
export const FETCH_STAMP_MS = 10 * 60_000;

export type ExportEvent = { uid: string; start: string; end: string };

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** 24 bytes aleatorios = 32 caracteres base64url (192 bits): no se adivina ni se recorre. */
export function newExportToken() { return randomBytes(24).toString('base64url'); }
/** «<token>.ics» → token; cualquier otra forma → null (la ruta responde 404 sin tocar la base). */
export function exportTokenFromFile(file: string) { return /^([A-Za-z0-9_-]{32})\.ics$/.exec(file)?.[1] ?? null; }

const compact = (day: string) => day.replaceAll('-', '');
/** DTSTAMP en UTC: 20261211T180000Z. */
const stamp = (now: Date) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** RFC 5545 §3.1: líneas de 75 octetos como máximo; la continuación empieza con un espacio. Todo el texto es ASCII. */
function fold(line: string) {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(' ' + line.slice(i, i + 74));
  return parts.join('\r\n');
}
const uidPart = (value: string) => value.replace(/[^A-Za-z0-9-]/g, '');

/**
 * El .ics: un VEVENT de día completo por ocupación, DTEND exclusivo (la salida queda libre), UID estable por fila
 * (Airbnb actualiza en vez de duplicar si cambian las fechas). Sin nombres, teléfonos ni motivos.
 */
export function calendarIcs(events: ExportEvent[], now: Date, domain: string) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ALIA FOR RENT//Calendario del portal//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const event of events) {
    if (!DAY.test(event.start) || !DAY.test(event.end) || event.start >= event.end) continue;
    lines.push('BEGIN:VEVENT', `UID:${uidPart(event.uid)}@${domain}`, `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${compact(event.start)}`, `DTEND;VALUE=DATE:${compact(event.end)}`,
      'SUMMARY:Not available', 'TRANSP:OPAQUE', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

function domain() {
  try { return siteUrl().hostname; } catch { return 'aliaforrent'; }
}
/** Enlace absoluto que se pega en Airbnb (el dominio público, no el de una vista previa protegida). */
export function exportUrl(token: string) { return new URL(`/api/calendar/${token}.ics`, siteUrl()).toString(); }

/** Ocupaciones propias de la casa que aún no terminan (la salida de hoy ya no ocupa). */
export async function portalEvents(propertyId: string, today: string): Promise<ExportEvent[]> {
  const [blocks, own] = await Promise.all([
    db.select({ id: blockDates.id, start: blockDates.startDate, end: blockDates.endDate }).from(blockDates)
      .where(and(eq(blockDates.propertyId, propertyId), gt(blockDates.endDate, today))),
    db.select({ id: bookings.id, start: bookings.startDate, end: bookings.endDate }).from(bookings)
      .where(and(eq(bookings.propertyId, propertyId), isNull(bookings.icalFeedId), inArray(bookings.source, [...EXPORTED_BOOKING_SOURCES]), gt(bookings.endDate, today))),
  ]);
  return [...blocks.map(row => ({ uid: 'blockdate-' + row.id, start: String(row.start), end: String(row.end) })),
    ...own.map(row => ({ uid: 'booking-' + row.id, start: String(row.start), end: String(row.end) }))]
    .sort((a, b) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid));
}

/**
 * Lo que sirve GET /api/calendar/<token>.ics. null = token inexistente o revocado (404). Un error de base se lanza
 * (la ruta responde 503): nunca se sirve un calendario vacío por un fallo, porque Airbnb liberaría esas fechas.
 */
export async function exportedCalendar(token: string, now = new Date()) {
  if (!TOKEN.test(token)) return null;
  const [row] = await db.select({ propertyId: calendarExports.propertyId, lastFetchedAt: calendarExports.lastFetchedAt })
    .from(calendarExports).where(eq(calendarExports.token, token)).limit(1);
  if (!row) return null;
  // T-6164: Airbnb lee este .ics cada ~3 h: aquí se sueltan los apartados de vendedor vencidos (un fallo no tumba el .ics).
  await releaseExpiredHolds(now).catch(error => console.error('No se pudieron vencer los apartados:', error));
  const body = calendarIcs(await portalEvents(row.propertyId, inquiryToday(now)), now, domain());
  const last = row.lastFetchedAt ? new Date(row.lastFetchedAt).getTime() : 0;
  if (!last || now.getTime() - last > FETCH_STAMP_MS) {
    // Solo informativo: si falla, el calendario se sirve igual.
    await db.update(calendarExports).set({ lastFetchedAt: now }).where(eq(calendarExports.token, token)).catch(() => undefined);
  }
  return body;
}

async function assertManaged(propertyId: string, manager: PropertyManager) {
  const [row] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, propertyId), managedProperties(manager))).limit(1);
  if (!row) throw new AccessError(404);
}
const iso = (value: unknown) => value ? new Date(value as string).toISOString() : null;
export type CalendarExportStatus = { url: string | null; createdAt: string | null; lastFetchedAt: string | null };

/** Estado para la ficha de la casa: el enlace solo lo ve quien gestiona la casa. */
export async function calendarExportStatus(propertyId: string, manager: PropertyManager): Promise<CalendarExportStatus> {
  await assertManaged(propertyId, manager);
  const [row] = await db.select({ token: calendarExports.token, createdAt: calendarExports.createdAt, lastFetchedAt: calendarExports.lastFetchedAt })
    .from(calendarExports).where(eq(calendarExports.propertyId, propertyId)).limit(1);
  return row ? { url: exportUrl(row.token), createdAt: iso(row.createdAt), lastFetchedAt: iso(row.lastFetchedAt) } : { url: null, createdAt: null, lastFetchedAt: null };
}

/** Crea el enlace o lo cambia por uno nuevo (el anterior deja de responder en ese momento). */
export async function enableCalendarExport(propertyId: string, manager: PropertyManager, now = new Date()) {
  await assertManaged(propertyId, manager);
  const token = newExportToken();
  await db.insert(calendarExports).values({ propertyId, token, createdBy: manager.id, createdAt: now, lastFetchedAt: null })
    .onConflictDoUpdate({ target: calendarExports.propertyId, set: { token, createdBy: manager.id, createdAt: now, lastFetchedAt: null } });
  return calendarExportStatus(propertyId, manager);
}

/** Desactiva el enlace: Airbnb recibe 404 y deja de bloquear con él (hay que quitarlo también en Airbnb). */
export async function disableCalendarExport(propertyId: string, manager: PropertyManager) {
  await assertManaged(propertyId, manager);
  await db.delete(calendarExports).where(eq(calendarExports.propertyId, propertyId));
  return { url: null, createdAt: null, lastFetchedAt: null } satisfies CalendarExportStatus;
}
