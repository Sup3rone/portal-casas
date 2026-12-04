import 'server-only';
import { db, properties } from '@portal/db';
import { asc, sql } from 'drizzle-orm';
import { managedProperties, type PropertyManager } from './property-access';

/**
 * T-5704: datos de las tarjetas de «Mis propiedades» (rediseño del panel): foto de portada, consultas (y sin leer)
 * y próxima estancia real (sin bloqueos ni limpiezas iCal ni bloqueos del dueño). Solo casas que gestiona.
 */
export async function propertyCards(manager: PropertyManager) {
  const rows = await db.select({
    property: properties,
    cover: sql<string | null>`(select m."url" from "Media" m where m."propertyId" = "Property"."id" and m."type" = 'PHOTO'
      order by m."isCover" desc, case when m."isCover" then m."coverOrder" else m."order" end asc, m."id" limit 1)`,
    inquiries: sql<number>`(select count(*) from "Message" x where x."propertyId" = "Property"."id")`,
    unread: sql<number>`(select count(*) from "Message" x where x."propertyId" = "Property"."id" and x."read" = false)`,
    nextStay: sql<string | null>`(select min(b."startDate") from "Booking" b where b."propertyId" = "Property"."id"
      and b."startDate" >= current_date and b."source" <> 'host-block' and (b."icalKind" is null or b."icalKind" = 'reservation'))`,
  }).from(properties).where(managedProperties(manager)).orderBy(asc(properties.slug));
  return rows.map(row => ({ ...row.property, cover: row.cover, inquiries: Number(row.inquiries), unread: Number(row.unread),
    nextStay: row.nextStay ? String(row.nextStay).slice(0, 10) : null }));
}
