// T-4680: normalización de eventos iCal para un sync idempotente por UID.
// Puro (sin BD) para poder probarlo; la escritura vive en api/ical/sync/route.ts.

type IcalDate = Date & { dateOnly?: boolean };
type IcalEntry = { type?: string; uid?: unknown; recurrenceid?: unknown; status?: unknown; start?: unknown; end?: unknown; summary?: unknown; description?: unknown };
export type IcalKind = 'reservation' | 'block' | 'cleaning';
export type FeedEvent = { uid: string; startDate: string; endDate: string; kind: IcalKind | null; confirmationCode: string | null };

/** node-ical da texto plano o { val, params } cuando la propiedad trae parámetros (LANGUAGE=…). */
const icalText = (value: unknown) => typeof value === 'string' ? value
  : value && typeof value === 'object' && typeof (value as { val?: unknown }).val === 'string' ? (value as { val: string }).val : undefined;

/**
 * T-5677: tipo del evento por su SUMMARY. Airbnb (feed real, 3-dic-2026): «Reserved» = reserva con huésped,
 * «Airbnb (Not available)» = bloqueo. Booking.com/VRBO usan «CLOSED - Not available» / «Blocked».
 * Cualquier otro texto queda sin clasificar (null) y se trata como hasta ahora.
 */
export function icalKind(summary: unknown): 'reservation' | 'block' | null {
  const text = icalText(summary)?.trim();
  if (!text) return null;
  if (/^reserved$/i.test(text)) return 'reservation';
  if (/not available|unavailable|^blocked$/i.test(text)) return 'block';
  return null;
}

/** T-5677: un bloqueo de hasta estas noches pegado a una reserva se lee como limpieza/preparación. */
export const CLEANING_MAX_NIGHTS = 2;
const nights = (startDate: string, endDate: string) => Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000);

/**
 * T-5677: Airbnb no dice «limpieza»: bloquea el «tiempo de preparación» como «Not available». En el feed real
 * (arian, 3-dic-2026) los bloqueos de 1 noche caían justo antes de una entrada o justo después de una salida.
 * Regla (deducida, no un dato de Airbnb): bloqueo de 1..CLEANING_MAX_NIGHTS noches cuyo fin = entrada de una
 * reserva del MISMO feed, o cuyo inicio = salida de una, pasa a 'cleaning'. Lo demás no cambia.
 */
export function markCleaning(events: FeedEvent[]): FeedEvent[] {
  const reservations = events.filter(event => event.kind === 'reservation');
  const starts = new Set(reservations.map(event => event.startDate)), ends = new Set(reservations.map(event => event.endDate));
  return events.map(event => {
    if (event.kind !== 'block') return event;
    const length = nights(event.startDate, event.endDate);
    const touches = starts.has(event.endDate) || ends.has(event.startDate);
    return length >= 1 && length <= CLEANING_MAX_NIGHTS && touches ? { ...event, kind: 'cleaning' as const } : event;
  });
}

/**
 * T-5677: código de confirmación del enlace «Reservation URL» de Airbnb (…/hosting/reservations/details/<CÓDIGO>).
 * Solo se extrae el código: el enlace y los «Last 4 Digits» del teléfono nunca se guardan.
 */
export function confirmationCode(description: unknown) {
  const text = icalText(description);
  if (!text) return null;
  return /https:\/\/(?:[a-z0-9-]+\.)*airbnb\.[a-z.]+\/hosting\/reservations\/details\/([A-Z0-9]{6,16})(?![A-Za-z0-9])/.exec(text)?.[1] ?? null;
}

/** Fecha YYYY-MM-DD. Los eventos de día completo (VALUE=DATE) se crean a medianoche local. */
export function icalDay(value: IcalDate) {
  if (value.dateOnly) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return value.toISOString().slice(0, 10);
}

/** T-5674: tope de descarga. Un .ics de Airbnb de un año pesa unos pocos KB; más de esto no es un calendario normal. */
export const MAX_FEED_BYTES = 2 * 1024 * 1024;

/**
 * T-5674: el texto descargado debe ser un calendario COMPLETO antes de parsearlo. Una respuesta cortada a la mitad
 * parsearía bien pero con menos eventos, y el sync liberaría fechas que siguen reservadas.
 */
export function calendarTextError(text: string): 'NOT_A_CALENDAR' | 'TRUNCATED' | null {
  if (!/^﻿?\s*BEGIN:VCALENDAR/i.test(text)) return 'NOT_A_CALENDAR';
  if (!/END:VCALENDAR\s*$/i.test(text)) return 'TRUNCATED';
  const begins = text.match(/^BEGIN:VEVENT\s*$/gim)?.length ?? 0, ends = text.match(/^END:VEVENT\s*$/gim)?.length ?? 0;
  return begins === ends ? null : 'TRUNCATED';
}

/** Un calendario válido (aunque vacío) trae VCALENDAR; HTML/errores parsean a {}. */
export function isCalendar(parsed: unknown): parsed is Record<string, IcalEntry> {
  return !!parsed && typeof parsed === 'object'
    && Object.values(parsed as Record<string, IcalEntry>).some(entry => entry?.type === 'VCALENDAR');
}

/**
 * Eventos vigentes del feed, uno por clave UID (+RECURRENCE-ID si existe).
 * Los STATUS:CANCELLED quedan fuera, así el sync los retira del calendario.
 */
export function feedEvents(parsed: Record<string, IcalEntry>): FeedEvent[] {
  const byUid = new Map<string, FeedEvent>();
  for (const entry of Object.values(parsed)) {
    if (!entry || entry.type !== 'VEVENT' || !(entry.start instanceof Date) || Number.isNaN(entry.start.getTime())) continue;
    if (String(entry.status ?? '').toUpperCase() === 'CANCELLED') continue;
    const start = entry.start as IcalDate;
    const end = entry.end instanceof Date && !Number.isNaN(entry.end.getTime()) ? entry.end as IcalDate : start;
    const startDate = icalDay(start), endDate = icalDay(end);
    const baseUid = typeof entry.uid === 'string' && entry.uid.trim() ? entry.uid.trim() : `nouid:${startDate}:${endDate}`;
    const recurrence = entry.recurrenceid instanceof Date ? `|${entry.recurrenceid.toISOString()}` : '';
    const kind = icalKind(entry.summary);
    byUid.set(baseUid + recurrence, { uid: baseUid + recurrence, startDate, endDate, kind,
      confirmationCode: kind === 'reservation' ? confirmationCode(entry.description) : null });
  }
  return markCleaning([...byUid.values()]);
}
