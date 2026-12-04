import 'server-only';
import { db, properties, bookings, users, blockDates, icalFeeds } from '@portal/db';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { AccessError, managedProperties, managedResource, type PropertyManager } from './property-access';
import { dateRange, objectBody, PanelValidationError } from './panel-validation';

export async function occupationCalendar(manager: PropertyManager, locale: string) {
  const title = locale === 'en' ? properties.titleEn : locale === 'fr' ? properties.titleFr : properties.titleEs;
  const [propiedades, reservations, blocks, failedFeeds] = await Promise.all([
    db.select({ id: properties.id, slug: properties.slug, title, cleaningWhatsapp: properties.cleaningWhatsapp, state: properties.state, destinationCity: properties.destinationCity, city: properties.city }).from(properties).where(managedProperties(manager)).orderBy(asc(properties.slug)),
    db.select({ id: bookings.id, propertyId: bookings.propertyId, start: bookings.startDate, end: bookings.endDate, source: bookings.source, icalKind: bookings.icalKind, guestName: users.name })
      .from(bookings).leftJoin(users, eq(bookings.guestUserId, users.id)).where(managedResource(bookings.propertyId, manager)),
    db.select().from(blockDates).where(managedResource(blockDates.propertyId, manager)),
    // T-5704 (Airbnb F3): calendarios externos cuya última sincronización falló. Nunca la URL (lleva el token del feed).
    db.select({ propertyId: icalFeeds.propertyId, source: icalFeeds.source, error: icalFeeds.lastError, lastSyncedAt: icalFeeds.lastSyncedAt })
      .from(icalFeeds).where(and(isNotNull(icalFeeds.lastError), managedResource(icalFeeds.propertyId, manager))).orderBy(asc(icalFeeds.propertyId)),
  ]);
  const feedAlerts = failedFeeds.map(row => ({ propertyId: row.propertyId, source: row.source, error: row.error as string,
    lastSyncedAt: row.lastSyncedAt ? new Date(row.lastSyncedAt).toISOString() : null }));
  return { propiedades, feedAlerts, bookings: [...reservations.map(row => ({ ...row, manualBlock: row.source === 'host-block', ownBlock: false })),
    ...blocks.map(row => ({ propertyId: row.propertyId, start: row.startDate, end: row.endDate, source: 'manual', icalKind: null, guestName: null, manualBlock: true, ownBlock: row.createdBy === manager.id }))] };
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
}

export async function propertyBlocks(propertyId: string, manager?: PropertyManager) {
  return db.select({ startDate: blockDates.startDate, endDate: blockDates.endDate }).from(blockDates)
    .where(and(eq(blockDates.propertyId, propertyId), manager ? managedResource(blockDates.propertyId, manager) : undefined));
}
