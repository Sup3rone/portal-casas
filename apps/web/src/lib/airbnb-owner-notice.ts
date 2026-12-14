import 'server-only';
// Sync Airbnb: Airbnb lee el calendario del portal cada ~3 h. Cuando alguien que NO es la administradora de la casa
// (Property.ownerId) bloquea o aparta fechas, se le ofrece un botón wa.me con el aviso ya escrito para quien maneja
// Airbnb, con el enlace al calendario de esa casa en Airbnb. Mismo patrón que el aviso a limpieza
// (cleaning-notice.ts): sin API ni envío automático; quien bloqueó revisa el mensaje y pulsa enviar.
// Número: el WhatsApp de contacto de la casa (Property.whatsapp, validado con código de país): es el de la empresa para
// dudas y aclaraciones, que es quien bloquea en Airbnb (decisión del 14-dic-2026).
import { asc, eq } from 'drizzle-orm';
import { db, icalFeeds, properties } from '@portal/db';
import { airbnbCalendarHref } from './occupation-calendar';
import { cleaningNoticeHref, noticeDate } from './cleaning-notice';

const TEXT: Record<'es' | 'en' | 'fr', (property: string, start: string, end: string, href: string) => string> = {
  es: (property, start, end, href) => `Hola. Se bloquearon en el portal las fechas del ${start} al ${end} de ${property}. Airbnb tarda unas 3 horas en verlo; bloquéalas también en Airbnb: ${href}`,
  en: (property, start, end, href) => `Hi. Dates from ${start} to ${end} were blocked on the portal for ${property}. Airbnb takes about 3 hours to see it; please block them on Airbnb too: ${href}`,
  fr: (property, start, end, href) => `Bonjour. Les dates du ${start} au ${end} ont été bloquées sur le portail pour ${property}. Airbnb met environ 3 heures à le voir ; bloquez-les aussi sur Airbnb : ${href}`,
};

/**
 * Enlace wa.me para avisar a la administradora, o null si: bloqueó ella misma (ya ve el aviso en pantalla), la casa no
 * tiene iCal de Airbnb, o no tiene WhatsApp de contacto válido. Llamar DESPUÉS de guardar el bloqueo: nunca lo deshace.
 */
/** Calendario de la casa en Airbnb (del primer iCal de Airbnb conectado), o null. Nunca la URL del feed ni su token. */
async function propertyAirbnbCalendar(propertyId: string) {
  const feeds = await db.select({ url: icalFeeds.url }).from(icalFeeds).where(eq(icalFeeds.propertyId, propertyId)).orderBy(asc(icalFeeds.id));
  return feeds.map(feed => airbnbCalendarHref(feed.url)).find(Boolean) ?? null;
}

/**
 * T-6168: al aprobar el apartado de un vendedor. Como al bloquear en el calendario: el enlace al calendario de esa casa
 * en Airbnb y, si quien aprueba no es la administradora, el wa.me. Null si la casa no tiene Airbnb conectado.
 * Llamar DESPUÉS de aprobar: nunca deshace el apartado.
 */
export async function airbnbHoldNotice(propertyId: string, actorId: string, start: string, end: string, locale: string) {
  const calendar = await propertyAirbnbCalendar(propertyId);
  if (!calendar) return null;
  const ownerNotice = await airbnbOwnerNotice(propertyId, actorId, start, end, locale).catch(() => null);
  return { calendar, ownerNotice };
}

export async function airbnbOwnerNotice(propertyId: string, actorId: string, start: string, end: string, locale: string) {
  const lang = locale === 'en' || locale === 'fr' ? locale : 'es';
  const [property] = await db.select({ ownerId: properties.ownerId, whatsapp: properties.whatsapp, title: properties.titleEs, slug: properties.slug })
    .from(properties).where(eq(properties.id, propertyId)).limit(1);
  if (!property || property.ownerId === actorId || !property.whatsapp) return null;
  const href = await propertyAirbnbCalendar(propertyId);
  if (!href) return null;
  return cleaningNoticeHref(property.whatsapp, TEXT[lang](property.title || property.slug, noticeDate(start, lang), noticeDate(end, lang), href));
}
