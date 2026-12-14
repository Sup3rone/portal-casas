import 'server-only';
import { db, properties, bookings, users, blockDates, icalFeeds, messages, partners, airbnbTransactions } from '@portal/db';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { AccessError, managedProperties, managedResource, type PropertyManager } from './property-access';
import { dateRange, objectBody, PanelValidationError } from './panel-validation';

/**
 * Una fila del calendario. Reservas (Booking) y bloqueos (BlockDate) viajan juntos.
 * guestName = quién rentó, y guestSource = de dónde salió ese nombre:
 *  - 'inquiry': de la consulta que se confirmó (la ligada por referido o, si no hay liga, la ÚNICA consulta de esa casa
 *    con esas mismas fechas; con dos candidatas distintas no se adivina);
 *  - 'account': de la cuenta del huésped;
 *  - 'airbnb': del CSV de cobros que subió el dueño (Airbnb no manda el nombre en el .ics).
 * Una reserva confirmada desde un «Apartar» lleva en guestUserId al vendedor, no al huésped: ese nombre sale en
 * registeredBy y nunca como huésped.
 */
export type CalendarEntry = {
  id?: string; propertyId: string; start: string; end: string; source: string; icalKind: string | null;
  guestName: string | null; guestSource: 'manual' | 'inquiry' | 'account' | 'airbnb' | null;
  confirmationCode: string | null; referredBy: string | null; registeredBy: string | null;
  manualBlock: boolean; ownBlock: boolean;
  /** Bloqueo de BlockDate: su id (para quitarlo), quién lo puso, y para quién se apartó si salió de «Apartar». */
  blockId?: string; blockedBy: string | null; hold: boolean; holdFor: string | null; createdAt: string | null;
};

const STAFF = new Set(['ADMIN', 'COLLABORATOR', 'DESIGNER', 'OWNER']); // T-6128: el propietario no es huésped
const clean = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
/**
 * El portal exporta sus bloqueos a Airbnb, pero Airbnb lee ese enlace cada ~3 h (lo decide Airbnb). Mientras tanto,
 * alguien puede reservar en Airbnb una fecha recién bloqueada aquí. Por eso, al bloquear se ofrece abrir el calendario
 * de esa casa en Airbnb para bloquearla también allá. El número del anuncio sale del iCal de Airbnb ya conectado
 * («…/calendar/ical/<número>.ics?s=<token>»); al navegador solo viaja el número, nunca la URL ni su token.
 */
export function airbnbCalendarHref(feedUrl: string) {
  const match = /^(?:https?|webcal):\/\/((?:www\.)?airbnb\.[a-z]{2,3}(?:\.[a-z]{2})?)\/calendar\/ical\/(\d+)\.ics(?:[?#]|$)/i.exec(feedUrl.trim());
  return match ? `https://${match[1].toLowerCase()}/multicalendar/${match[2]}` : null;
}
const stamp = (value: unknown) => { const date = value ? new Date(value as string | Date) : null; return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null; };

export async function occupationCalendar(manager: PropertyManager, locale: string) {
  const title = locale === 'en' ? properties.titleEn : locale === 'fr' ? properties.titleFr : properties.titleEs;
  const [rows, reservations, blocks, failedFeeds, airbnbGuests, feeds] = await Promise.all([
    db.select({ id: properties.id, slug: properties.slug, title, cleaningWhatsapp: properties.cleaningWhatsapp, state: properties.state, destinationCity: properties.destinationCity, city: properties.city }).from(properties).where(managedProperties(manager)).orderBy(asc(properties.slug)),
    db.select({ id: bookings.id, propertyId: bookings.propertyId, start: bookings.startDate, end: bookings.endDate, source: bookings.source, icalKind: bookings.icalKind,
      confirmationCode: bookings.confirmationCode, notedName: bookings.guestName, accountName: users.name, accountRole: users.role, inquiryName: messages.name, referredBy: partners.name })
      .from(bookings).leftJoin(users, eq(bookings.guestUserId, users.id)).leftJoin(messages, eq(bookings.referralMessageId, messages.id))
      .leftJoin(partners, eq(bookings.referredByPartnerId, partners.id)).where(managedResource(bookings.propertyId, manager)),
    db.select({ id: blockDates.id, propertyId: blockDates.propertyId, start: blockDates.startDate, end: blockDates.endDate, createdBy: blockDates.createdBy,
      createdAt: blockDates.createdAt, messageId: blockDates.messageId, creatorName: users.name, holdFor: messages.name, notedName: blockDates.guestName })
      .from(blockDates).leftJoin(users, eq(blockDates.createdBy, users.id)).leftJoin(messages, eq(blockDates.messageId, messages.id))
      .where(managedResource(blockDates.propertyId, manager)),
    // T-5704 (Airbnb F3): calendarios externos cuya última sincronización falló. Nunca la URL (lleva el token del feed).
    db.select({ propertyId: icalFeeds.propertyId, source: icalFeeds.source, error: icalFeeds.lastError, lastSyncedAt: icalFeeds.lastSyncedAt })
      .from(icalFeeds).where(and(isNotNull(icalFeeds.lastError), managedResource(icalFeeds.propertyId, manager))).orderBy(asc(icalFeeds.propertyId)),
    // Nombres de huéspedes de Airbnb: solo los del CSV del propio dueño (T-5742: ese CSV es privado suyo; el ADMIN no lo lee).
    manager.role === 'COLLABORATOR' ? db.select({ code: airbnbTransactions.confirmationCode, name: airbnbTransactions.guestName }).from(airbnbTransactions)
      .where(and(eq(airbnbTransactions.ownerId, manager.id), eq(airbnbTransactions.kind, 'reservation'),
        isNotNull(airbnbTransactions.confirmationCode), isNotNull(airbnbTransactions.guestName))) : [],
    db.select({ propertyId: icalFeeds.propertyId, url: icalFeeds.url }).from(icalFeeds).where(managedResource(icalFeeds.propertyId, manager)).orderBy(asc(icalFeeds.id)),
  ]);
  const airbnbHref = new Map<string, string>();
  for (const feed of feeds) { const href = airbnbCalendarHref(feed.url); if (href && !airbnbHref.has(feed.propertyId)) airbnbHref.set(feed.propertyId, href); }
  const propiedades = rows.map(row => ({ ...row, airbnbCalendarHref: airbnbHref.get(row.id) ?? null }));
  const feedAlerts = failedFeeds.map(row => ({ propertyId: row.propertyId, source: row.source, error: row.error as string,
    lastSyncedAt: row.lastSyncedAt ? new Date(row.lastSyncedAt).toISOString() : null }));
  const airbnbName = new Map(airbnbGuests.map(row => [row.code as string, clean(row.name)]));

  // Reservas directas sin consulta ligada ni cuenta de huésped: se busca la consulta de esa casa con esas mismas fechas.
  const direct = (row: typeof reservations[number]) => row.source === 'manual';
  const isGuestAccount = (row: typeof reservations[number]) => !!clean(row.accountName) && !STAFF.has(String(row.accountRole));
  const orphans = reservations.filter(row => direct(row) && !clean(row.inquiryName) && !isGuestAccount(row));
  // Por casa y fechas: nombres distintos (sin contar mayúsculas) → cómo lo escribió la persona.
  const byDates = new Map<string, Map<string, string>>();
  if (orphans.length) {
    const candidates = await db.select({ propertyId: messages.propertyId, start: messages.startDate, end: messages.endDate, name: messages.name }).from(messages)
      .where(and(inArray(messages.propertyId, [...new Set(orphans.map(row => row.propertyId))]), managedResource(messages.propertyId, manager),
        isNotNull(messages.startDate), isNotNull(messages.endDate)));
    for (const row of candidates) {
      const name = clean(row.name), key = `${row.propertyId}|${row.start}|${row.end}`;
      if (!name) continue;
      const names = byDates.get(key) ?? new Map<string, string>();
      if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
      byDates.set(key, names);
    }
  }
  /** Solo si UNA persona preguntó por esas fechas en esa casa; con dos distintas no se adivina. */
  const sameDates = (row: typeof reservations[number]) => {
    const names = byDates.get(`${row.propertyId}|${row.start}|${row.end}`);
    return names?.size === 1 ? [...names.values()][0] : null;
  };

  const stays: CalendarEntry[] = reservations.map(row => {
    const block = row.source === 'host-block';
    let guestName: string | null = null, guestSource: CalendarEntry['guestSource'] = null;
    // Sync Airbnb, fase C: lo que anotó a mano quien gestiona la casa gana sobre cualquier nombre deducido.
    if (clean(row.notedName)) { guestName = clean(row.notedName); guestSource = 'manual'; }
    else if (direct(row)) {
      const inquiry = clean(row.inquiryName) ?? (isGuestAccount(row) ? null : sameDates(row));
      if (inquiry) { guestName = inquiry; guestSource = 'inquiry'; }
      else if (isGuestAccount(row)) { guestName = clean(row.accountName); guestSource = 'account'; }
    } else if (!block && row.confirmationCode && airbnbName.get(row.confirmationCode)) {
      guestName = airbnbName.get(row.confirmationCode)!; guestSource = 'airbnb';
    }
    return { id: row.id, propertyId: row.propertyId, start: row.start, end: row.end, source: row.source, icalKind: row.icalKind ?? null,
      guestName, guestSource, confirmationCode: block ? null : row.confirmationCode ?? null, referredBy: clean(row.referredBy),
      registeredBy: direct(row) && !isGuestAccount(row) ? clean(row.accountName) : null,
      manualBlock: block, ownBlock: false, blockedBy: null, hold: false, holdFor: null, createdAt: null };
  });
  const blocked: CalendarEntry[] = blocks.map(row => ({ blockId: row.id, propertyId: row.propertyId, start: row.start, end: row.end, source: 'manual', icalKind: null,
    guestName: clean(row.notedName), guestSource: clean(row.notedName) ? 'manual' as const : null, confirmationCode: null, referredBy: null, registeredBy: null, manualBlock: true, ownBlock: row.createdBy === manager.id,
    blockedBy: clean(row.creatorName), hold: !!row.messageId, holdFor: row.messageId ? clean(row.holdFor) : null, createdAt: stamp(row.createdAt) }));
  return { propiedades, feedAlerts, bookings: [...stays, ...blocked] };
}

export const GUEST_NAME_MAX = 80;
/**
 * Sync Airbnb, fase C: «Anotar quién rentó» desde la tarjeta del calendario. `{ bookingId | blockId, name }`;
 * nombre vacío o null lo quita. Solo filas de una casa que gestiona quien lo pide (404 si no). El nombre es texto
 * libre de una línea (sin caracteres de control), hasta GUEST_NAME_MAX.
 */
export async function setCalendarGuestName(propertyId: string, input: unknown, manager: PropertyManager) {
  const body = objectBody(input);
  if (Object.keys(body).some(key => !['bookingId', 'blockId', 'name'].includes(key))) throw new PanelValidationError('validation');
  const bookingId = typeof body.bookingId === 'string' && body.bookingId ? body.bookingId : null;
  const blockId = typeof body.blockId === 'string' && body.blockId ? body.blockId : null;
  if (!bookingId === !blockId) throw new PanelValidationError('validation');
  if (body.name !== null && body.name !== undefined && typeof body.name !== 'string') throw new PanelValidationError('validation');
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length > GUEST_NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) throw new PanelValidationError('validation');
  const value = name ? { guestName: name, guestNameSource: 'manual' as const } : { guestName: null, guestNameSource: null };
  const updated = bookingId
    ? await db.update(bookings).set(value).where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId), managedResource(bookings.propertyId, manager))).returning({ id: bookings.id })
    : await db.update(blockDates).set(value).where(and(eq(blockDates.id, blockId!), eq(blockDates.propertyId, propertyId), managedResource(blockDates.propertyId, manager))).returning({ id: blockDates.id });
  if (!updated.length) throw new AccessError(404);
  return { guestName: value.guestName };
}

/** Quita un bloqueo de BlockDate (manual o apartado) de una casa que gestiona quien lo pide. La consulta del apartado queda. */
export async function deleteCalendarBlock(propertyId: string, blockId: string, manager: PropertyManager) {
  const removed = await db.delete(blockDates)
    .where(and(eq(blockDates.id, blockId), eq(blockDates.propertyId, propertyId), managedResource(blockDates.propertyId, manager)))
    .returning({ id: blockDates.id });
  if (!removed.length) throw new AccessError(404);
}

export async function createCalendarBlock(id: string, input: unknown, manager: PropertyManager) {
  const body = objectBody(input);
  if (Object.keys(body).some(key => !['startDate', 'endDate'].includes(key))) throw new PanelValidationError('validation');
  const range = dateRange(body);
  const result = await db.execute(sql`
    insert into "BlockDate" ("id", "propertyId", "startDate", "endDate", "createdBy")
    select ${crypto.randomUUID()}, ${properties.id}, ${range.startDate}::date, ${range.endDate}::date, ${manager.id}
    from ${properties} where ${and(eq(properties.id, id), managedProperties(manager))}
      and not exists (select 1 from "Booking" b where b."propertyId" = ${properties.id}
        and b."startDate" < ${range.endDate}::date and b."endDate" > ${range.startDate}::date)
      and not exists (select 1 from "BlockDate" b where b."propertyId" = ${properties.id}
        and b."startDate" < ${range.endDate}::date and b."endDate" > ${range.startDate}::date)
    returning "id"
  `);
  if (!result.rows.length) throw new AccessError(404);
  return range;
}

export async function propertyBlocks(propertyId: string, manager?: PropertyManager) {
  return db.select({ startDate: blockDates.startDate, endDate: blockDates.endDate }).from(blockDates)
    .where(and(eq(blockDates.propertyId, propertyId), manager ? managedResource(blockDates.propertyId, manager) : undefined));
}
