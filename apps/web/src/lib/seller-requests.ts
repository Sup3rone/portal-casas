import 'server-only';
// T-6164 (roles, fase 2b; flujo: https://claude.ai/artifact/DW4Gqb1XMjLYq53nPTtHsX):
// 1. El vendedor pide fechas de una casa que tiene asignada (reglas de la 2a: lib/seller-houses.ts) y que está libre.
// 2. Decide el propietario de la casa (OWNER, "landlordId"), quien la administra (COLLABORATOR, "ownerId") o un ADMIN.
// 3. Aprobada = un BlockDate que aparta las fechas HOLD_HOURS en el portal y en Airbnb (el .ics exporta todo BlockDate).
//    Solo uno gana: el insert exige que nadie ocupe [start, end) y la exclusión «BlockDate_no_overlap» frena la carrera.
// 4. El vendedor la marca vendida (se crea la reserva con su comisión y se borra el apartado) o la libera.
// 5. Vencida: el plan de Vercel solo da un cron al día, así que el vencimiento se aplica «al leer»: releaseExpiredHolds
//    corre antes de cada lectura que importa (el .ics que lee Airbnb cada ~3 h, Mi cuenta, Mis casas, la bandeja,
//    pedir y aprobar) y en el cron diario. Un apartado vencido nunca se vende: «vendida» exige expiresAt > ahora.
// Cada paso avisa por correo a quien le toca actuar; un fallo de correo nunca deshace el paso.
import { randomUUID } from 'node:crypto';
import { db, blockDates, bookings, partnerProperties, partners, properties, sellerRequests, users } from '@portal/db';
import { and, asc, desc, eq, gt, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { AccessError } from './property-access';
import { PanelValidationError, number, objectBody, text } from './panel-validation';
import { inquiryToday } from './inquiry-validation';
import { assignmentStands, sellerFitsProperty, sellerSellable, validStay } from './seller-houses';
import { initialBreakdown } from './booking-quote';
import { sendEmail } from '@/lib/mailer';
import { civilDate, escapeHtml } from './booking-emails';
import { localizedUrl } from './seo';
import { emailButton } from './email-layout';

export const HOLD_HOURS = 48;
/** Topes por vendedor (evitan llenar de correos al propietario): pendientes a la vez y solicitudes en 24 h. */
export const MAX_PENDING = 10;
export const MAX_DAILY = 20;
const HOUR = 3_600_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RequestInput = { propertyId: string; start: string; end: string; guests: number; clientName: string };

/** Valida lo que manda el vendedor. Lanza PanelValidationError('validation'). */
export function requestInput(value: unknown, now = new Date()): RequestInput {
  const body = objectBody(value);
  if (Object.keys(body).some(key => !['propertyId', 'start', 'end', 'guests', 'clientName'].includes(key))) throw new PanelValidationError('validation');
  const propertyId = text(body.propertyId), clientName = text(body.clientName);
  const stay = validStay(body.start, body.end);
  if (!stay || stay.start < inquiryToday(now) || propertyId.length > 200 || clientName.length > 100) throw new PanelValidationError('validation');
  const guests = number(body.guests, 1, true)!;
  return { propertyId, ...stay, guests, clientName };
}

const overlapFree = (propertyId: unknown, start: string, end: string) => sql`not exists (
    select 1 from "Booking" occupied where occupied."propertyId" = ${propertyId}
      and occupied."startDate" < ${end}::date and occupied."endDate" > ${start}::date
  ) and not exists (
    select 1 from "BlockDate" occupied where occupied."propertyId" = ${propertyId}
      and occupied."startDate" < ${end}::date and occupied."endDate" > ${start}::date)`;

/** Borra los apartados vencidos y marca sus solicitudes como vencidas. Devuelve cuántas venció. */
export async function releaseExpiredHolds(now = new Date()) {
  const expired = await db.select({ id: sellerRequests.id, blockId: sellerRequests.blockId }).from(sellerRequests)
    .where(and(eq(sellerRequests.status, 'approved'), lte(sellerRequests.expiresAt, now)));
  await releaseOrphanHolds();
  if (!expired.length) return 0;
  const blocks = expired.map(row => row.blockId).filter((id): id is string => Boolean(id));
  if (blocks.length) await db.delete(blockDates).where(inArray(blockDates.id, blocks));
  await db.update(sellerRequests).set({ status: 'expired' })
    .where(and(inArray(sellerRequests.id, expired.map(row => row.id)), eq(sellerRequests.status, 'approved'), lte(sellerRequests.expiresAt, now)));
  return expired.length;
}

/** Red de seguridad: borra apartados de solicitudes que ya no están apartadas (un paso que se cortó a la mitad). */
async function releaseOrphanHolds() {
  const stale = db.select({ id: sellerRequests.blockId }).from(sellerRequests)
    .where(and(isNotNull(sellerRequests.blockId), ne(sellerRequests.status, 'approved')));
  await db.delete(blockDates).where(inArray(blockDates.id, stale));
}

/** El vendedor pide fechas. 404 si la casa no es suya; 409 si ya no está libre o llegó al tope de pendientes. */
export async function createSellerRequest(userId: string, input: RequestInput, now = new Date()) {
  await releaseExpiredHolds(now);
  const [house] = await db.select({ partnerId: partners.id, maxGuests: properties.maxGuests, free: sql<number | boolean>`${overlapFree(properties.id, input.start, input.end)}` })
    .from(partnerProperties)
    .innerJoin(partners, eq(partners.id, partnerProperties.partnerId))
    .innerJoin(properties, eq(properties.id, partnerProperties.propertyId))
    .where(and(eq(partners.userId, userId), eq(properties.id, input.propertyId), sellerSellable, sellerFitsProperty, assignmentStands))
    .limit(1);
  if (!house) throw new AccessError(404);
  if (input.guests > Number(house.maxGuests)) throw new PanelValidationError('validation');
  if (!Number(house.free)) throw new PanelValidationError('conflict');
  const [load] = await db.select({
    pending: sql<number>`count(*) filter (where ${sellerRequests.status} = 'pending')`,
    daily: sql<number>`count(*) filter (where ${sellerRequests.createdAt} > ${new Date(now.getTime() - 24 * HOUR).toISOString()})`,
  }).from(sellerRequests).where(eq(sellerRequests.requestedById, userId));
  if (Number(load?.pending ?? 0) >= MAX_PENDING || Number(load?.daily ?? 0) >= MAX_DAILY) throw new PanelValidationError('conflict');
  const id = randomUUID();
  await db.insert(sellerRequests).values({
    id, partnerId: house.partnerId, propertyId: input.propertyId, requestedById: userId,
    startDate: input.start, endDate: input.end, guests: input.guests, clientName: input.clientName, status: 'pending', createdAt: now,
  });
  await notify(id, 'requested');
  return { id };
}

export type RequestDecider = { id: string; role: 'ADMIN' | 'OWNER' | 'COLLABORATOR' };

/** Quien puede decidir solicitudes: ADMIN, propietario (OWNER) o administrador (COLLABORATOR). Rol revalidado en BD. */
export async function requireRequestDecider(): Promise<RequestDecider> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) throw new AccessError(401);
  const [user] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, id)).limit(1);
  if (!user) throw new AccessError(403, 'SESSION_USER_NOT_FOUND');
  if (user.role !== 'ADMIN' && user.role !== 'OWNER' && user.role !== 'COLLABORATOR') throw new AccessError(403, 'ROLE_NOT_ALLOWED');
  return { id: user.id, role: user.role };
}

/** Casas sobre las que el actor decide, con el rol revalidado dentro de la consulta. */
function decidable(actor: RequestDecider) {
  return sql`exists (
    select 1 from "User" as actor where actor."id" = ${actor.id} and (actor."role"::text = 'ADMIN'
      or (actor."role"::text = 'OWNER' and ${properties.landlordId} = actor."id")
      or (actor."role"::text = 'COLLABORATOR' and ${properties.ownerId} = actor."id")))`;
}

/** Aprueba (aparta HOLD_HOURS) o rechaza. 404 si no le toca; 409 si ya se decidió, ya no está libre o el vendedor ya no vale. */
export async function decideSellerRequest(actor: RequestDecider, requestId: string, approve: boolean, now = new Date()) {
  await releaseExpiredHolds(now);
  const [row] = await db.select({ id: sellerRequests.id, status: sellerRequests.status, partnerId: sellerRequests.partnerId,
    propertyId: sellerRequests.propertyId, start: sellerRequests.startDate, end: sellerRequests.endDate, requestedById: sellerRequests.requestedById, guests: sellerRequests.guests })
    .from(sellerRequests).innerJoin(properties, eq(properties.id, sellerRequests.propertyId))
    // Nadie decide su propia solicitud (una cuenta ligada a un vendedor que después pasó a ser propietaria).
    .where(and(eq(sellerRequests.id, requestId), ne(sellerRequests.requestedById, actor.id), decidable(actor))).limit(1);
  if (!row) throw new AccessError(404);
  if (row.status !== 'pending') throw new PanelValidationError('conflict');
  const decided = { decidedById: actor.id, decidedAt: now };
  if (!approve) {
    const done = await db.update(sellerRequests).set({ status: 'rejected', ...decided })
      .where(and(eq(sellerRequests.id, row.id), eq(sellerRequests.status, 'pending'))).returning({ id: sellerRequests.id });
    if (!done.length) throw new PanelValidationError('conflict');
    await notify(row.id, 'rejected');
    return { status: 'rejected' as const };
  }
  const start = String(row.start), end = String(row.end);
  if (start < inquiryToday(now)) throw new PanelValidationError('conflict');
  // El vendedor tiene que seguir valiendo para esa casa en el momento de aprobar (permiso, cuenta, administrador, asignación).
  const [stands] = await db.select({ percent: partners.commissionPercent }).from(partnerProperties)
    .innerJoin(partners, eq(partners.id, partnerProperties.partnerId))
    .innerJoin(properties, eq(properties.id, partnerProperties.propertyId))
    .where(and(eq(partners.id, row.partnerId), eq(partners.userId, row.requestedById), eq(properties.id, row.propertyId),
      sellerSellable, sql`${properties.maxGuests} >= ${Number(row.guests)}`, sellerFitsProperty, assignmentStands)).limit(1);
  if (!stands) throw new PanelValidationError('conflict');
  // Primero se reclama la solicitud (con el % de comisión congelado) y después se aparta: si el apartado falla, se
  // devuelve a pendiente; nunca queda un BlockDate sin una solicitud que lo nombre (releaseOrphanHolds los limpia).
  const blockId = randomUUID();
  const done = await db.update(sellerRequests).set({ status: 'approved', blockId, commissionPercent: stands.percent,
    expiresAt: new Date(now.getTime() + HOLD_HOURS * HOUR), ...decided })
    .where(and(eq(sellerRequests.id, row.id), eq(sellerRequests.status, 'pending'))).returning({ id: sellerRequests.id });
  if (!done.length) throw new PanelValidationError('conflict');
  let claimed: { rows: unknown[] } = { rows: [] }, failure: unknown = null;
  try {
    claimed = await db.execute(sql`
      insert into "BlockDate" ("id", "propertyId", "startDate", "endDate", "createdBy")
      select ${blockId}, ${properties.id}, ${start}::date, ${end}::date, ${actor.id}
      from ${properties} where ${and(eq(properties.id, row.propertyId), decidable(actor))} and ${overlapFree(properties.id, start, end)}
      returning "id"`);
  } catch (error) { failure = error; }
  if (!claimed.rows.length) {
    await db.update(sellerRequests).set({ status: 'pending', blockId: null, commissionPercent: null, expiresAt: null, decidedById: null, decidedAt: null })
      .where(and(eq(sellerRequests.id, row.id), eq(sellerRequests.status, 'approved'), eq(sellerRequests.blockId, blockId)));
    await db.delete(blockDates).where(eq(blockDates.id, blockId)); // por si el insert sí se guardó y se perdió la respuesta
    if (failure && errorCode(failure) !== '23P01') throw failure;
    throw new PanelValidationError('conflict');
  }
  await notify(row.id, 'approved');
  // T-6168: la ruta arma con esto el aviso de «bloquéalo también en Airbnb»; no viaja al navegador.
  return { status: 'approved' as const, propertyId: row.propertyId, start, end };
}

/** El vendedor libera su solicitud (pendiente o apartada): se borra el apartado. 404 si no es suya o ya terminó. */
export async function releaseSellerRequest(userId: string, requestId: string) {
  const [row] = await db.update(sellerRequests).set({ status: 'released' })
    .where(and(eq(sellerRequests.id, requestId), eq(sellerRequests.requestedById, userId), inArray(sellerRequests.status, ['pending', 'approved'])))
    .returning({ blockId: sellerRequests.blockId });
  if (!row) throw new AccessError(404);
  if (row.blockId) await db.delete(blockDates).where(eq(blockDates.id, row.blockId));
  // Solo avisa si había fechas apartadas (liberar una pendiente no le quita nada a nadie y no debe generar correo).
  if (row.blockId) await notify(requestId, 'released');
  return { status: 'released' as const };
}

/**
 * Vendida: la solicitud apartada y vigente se vuelve reserva ("Booking" manual, atribuida al vendedor con el % congelado
 * al aprobar y el desglose inicial de siempre: renta cotizada + limpieza + IVA sugerido) y se borra el apartado.
 * 409 si no está apartada, ya venció, el apartado ya no existe, el vendedor ya no vale o entró otra reserva encima
 * (Airbnb lee el .ics cada ~3 h: pudo vender esas noches antes de enterarse del apartado).
 */
export async function sellSellerRequest(userId: string, requestId: string, now = new Date()) {
  const bookingId = randomUUID();
  const sellerStillFits = db.select({ one: sql`1` }).from(partnerProperties)
    .innerJoin(partners, eq(partners.id, partnerProperties.partnerId))
    .innerJoin(properties, eq(properties.id, partnerProperties.propertyId))
    .where(and(eq(partners.id, sellerRequests.partnerId), eq(partners.userId, sellerRequests.requestedById), eq(properties.id, sellerRequests.propertyId),
      sellerSellable, sellerFitsProperty, assignmentStands));
  // Primero se reclama (approved → sold) con el id de la reserva: ni el vencimiento ni un segundo «vendida» la tocan, y si
  // la respuesta del insert se pierde, el id guardado dice si la reserva quedó.
  const [row] = await db.update(sellerRequests).set({ status: 'sold', bookingId })
    .where(and(eq(sellerRequests.id, requestId), eq(sellerRequests.requestedById, userId), eq(sellerRequests.status, 'approved'),
      gt(sellerRequests.expiresAt, now), sql`exists (select 1 from "BlockDate" hold where hold."id" = ${sellerRequests.blockId})`,
      sql`not exists (select 1 from "Booking" taken where taken."propertyId" = ${sellerRequests.propertyId}
        and taken."startDate" < ${sellerRequests.endDate} and taken."endDate" > ${sellerRequests.startDate})`,
      sql`exists ${sellerStillFits}`))
    .returning({ partnerId: sellerRequests.partnerId, propertyId: sellerRequests.propertyId, start: sellerRequests.startDate,
      end: sellerRequests.endDate, clientName: sellerRequests.clientName, blockId: sellerRequests.blockId, percent: sellerRequests.commissionPercent });
  if (!row) throw new PanelValidationError('conflict');
  const start = String(row.start), end = String(row.end);
  try {
    let breakdown: Awaited<ReturnType<typeof initialBreakdown>> | null = null;
    try { breakdown = await initialBreakdown(row.propertyId, start, end); }
    catch (error) { console.error('No se pudo precargar el desglose (la venta sigue):', error); }
    await db.insert(bookings).values({
      id: bookingId, propertyId: row.propertyId, startDate: start, endDate: end, source: 'manual',
      guestName: row.clientName, guestNameSource: 'manual', referredByPartnerId: row.partnerId, commissionPercent: row.percent ?? null,
      ...(breakdown?.rentAmount ? breakdown : {}),
    });
  } catch (error) {
    // Solo se devuelve a «apartada» si la reserva de verdad no quedó (una respuesta perdida no debe permitir vender dos veces).
    const [saved] = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.id, bookingId)).limit(1).catch(() => [{ id: bookingId }]);
    if (!saved) await db.update(sellerRequests).set({ status: 'approved', bookingId: null }).where(and(eq(sellerRequests.id, requestId), eq(sellerRequests.status, 'sold')));
    throw error;
  }
  // Si este delete falla, releaseOrphanHolds lo borra después (la solicitud ya no está «apartada»).
  if (row.blockId) await db.delete(blockDates).where(eq(blockDates.id, row.blockId)).catch(error => console.error('Apartado sin borrar (se limpia solo):', error));
  await notify(requestId, 'sold');
  return { status: 'sold' as const };
}

export type SellerRequestRow = {
  id: string; propertyId: string; title: string; start: string; end: string; guests: number; clientName: string;
  status: typeof sellerRequests.$inferSelect.status; expiresAt: string | null; sellerName: string;
};
const titleFor = (locale: string) => locale === 'en' ? properties.titleEn : locale === 'fr' ? properties.titleFr : properties.titleEs;
const shape = (row: { start: unknown; end: unknown; expiresAt: unknown; guests: unknown } & Omit<SellerRequestRow, 'start' | 'end' | 'expiresAt' | 'guests'>): SellerRequestRow =>
  ({ ...row, start: String(row.start), end: String(row.end), guests: Number(row.guests), expiresAt: row.expiresAt ? new Date(row.expiresAt as string).toISOString() : null });
const columns = (locale: string) => ({
  id: sellerRequests.id, propertyId: sellerRequests.propertyId, title: titleFor(locale), start: sellerRequests.startDate, end: sellerRequests.endDate,
  guests: sellerRequests.guests, clientName: sellerRequests.clientName, status: sellerRequests.status, expiresAt: sellerRequests.expiresAt, sellerName: partners.name,
});

/** Mi cuenta: las últimas solicitudes del vendedor. */
/** Para las páginas: si la tabla de solicitudes falla, la página se muestra igual sin ellas (y queda en el log). */
export function orEmpty(list: Promise<SellerRequestRow[]>) {
  return list.catch(error => { console.error('No se pudieron leer las solicitudes de fechas:', error); return [] as SellerRequestRow[]; });
}

export async function sellerRequestList(userId: string, locale: string, now = new Date()) {
  await releaseExpiredHolds(now);
  const rows = await db.select(columns(locale)).from(sellerRequests)
    .innerJoin(properties, eq(properties.id, sellerRequests.propertyId)).innerJoin(partners, eq(partners.id, sellerRequests.partnerId))
    .where(eq(sellerRequests.requestedById, userId)).orderBy(desc(sellerRequests.createdAt), desc(sellerRequests.id)).limit(20);
  return rows.map(shape);
}

/** Mis casas / bandeja: solicitudes pendientes y apartadas de las casas sobre las que decide. */
export async function deciderRequestList(actor: RequestDecider, locale: string, now = new Date()) {
  await releaseExpiredHolds(now);
  const rows = await db.select(columns(locale)).from(sellerRequests)
    .innerJoin(properties, eq(properties.id, sellerRequests.propertyId)).innerJoin(partners, eq(partners.id, sellerRequests.partnerId))
    .where(and(inArray(sellerRequests.status, ['pending', 'approved']), decidable(actor)))
    .orderBy(asc(sellerRequests.startDate), asc(sellerRequests.id)).limit(100);
  return rows.map(shape);
}

function errorCode(error: unknown) {
  const value = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return String(value?.code ?? value?.cause?.code ?? '');
}

type Step = 'requested' | 'approved' | 'rejected' | 'released' | 'sold';
const subjects: Record<Step, string> = {
  requested: 'Un vendedor pide fechas', approved: 'Fechas aprobadas: apartadas 48 h', rejected: 'Fechas rechazadas',
  released: 'El vendedor liberó las fechas', sold: 'Vendida: revisa los importes y registra el pago de la reserva',
};

/** Aviso por correo, uno por persona: al vendedor lo que deciden; al propietario y al administrador lo que hace el vendedor. */
async function notify(requestId: string, step: Step) {
  try {
    const [row] = await db.select({ title: properties.titleEs, start: sellerRequests.startDate, end: sellerRequests.endDate, guests: sellerRequests.guests,
      clientName: sellerRequests.clientName, seller: partners.name, sellerUser: sellerRequests.requestedById, landlordId: properties.landlordId, managerId: properties.ownerId })
      .from(sellerRequests).innerJoin(properties, eq(properties.id, sellerRequests.propertyId)).innerJoin(partners, eq(partners.id, sellerRequests.partnerId))
      .where(eq(sellerRequests.id, requestId)).limit(1);
    if (!row) return;
    const toSeller = step === 'approved' || step === 'rejected';
    const ids = (toSeller ? [row.sellerUser] : [row.landlordId, row.managerId]).filter((id): id is string => Boolean(id));
    if (!ids.length) return;
    const people = await db.select({ email: users.email }).from(users).where(inArray(users.id, ids));
    const recipients = [...new Set(people.map(person => person.email?.trim().toLowerCase()).filter((email): email is string => Boolean(email) && EMAIL.test(email!)))];
    const subject = `${subjects[step]} — ${row.title}`;
    const line = (label: string, value: string) => `<p style="margin: 4px 0;"><strong>${label}:</strong> ${escapeHtml(value)}</p>`;
    const html = `<div>
      <h2 style="margin: 0 0 12px; color: #654838;">${escapeHtml(subject)}</h2>
      <div style="background: #f5f1ea; border-radius: 8px; padding: 16px; margin: 16px 0;">
        ${line('Casa', row.title)}${line('Llegada', civilDate(String(row.start)))}${line('Salida', civilDate(String(row.end)))}
        ${line('Huéspedes', String(row.guests))}${line('Cliente', row.clientName)}${line('Vendedor', row.seller)}
      </div>
      ${emailButton(localizedUrl('es', toSeller ? '/mi-cuenta' : '/panel/mis-casas'), toSeller ? 'Ver en Mi cuenta' : 'Ver solicitudes')}
    </div>`;
    for (const to of recipients) {
      try { await sendEmail({ kind: 'other', to, subject, html }); }
      catch (error) { console.error('Falló el aviso de solicitud de fechas (el paso quedó guardado):', to, error); }
    }
  } catch (error) { console.error('Falló el aviso de solicitud de fechas (el paso quedó guardado):', error); }
}
