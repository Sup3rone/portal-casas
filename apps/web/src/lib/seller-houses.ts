import 'server-only';
// T-6160 (roles, fase 2a; diseño: https://claude.ai/artifact/CR7vk5veGBQtmHyF2w1hkt):
// - El propietario (OWNER) marca a cada vendedor las casas de las que puede pedir fechas ("PartnerProperty").
// - El vendedor (CLIENT ligado a un Partner) ve, solo de esas casas, si están libres y el precio completo.
// Reglas, revalidadas EN SQL en cada lectura y escritura (no se confía en la UI ni en filas viejas):
// - Vendedor válido para una casa: Partner activo, con "canRequestDates", con cuenta ligada ("userId") y del
//   administrador de la casa ("Partner"."ownerId" = "Property"."ownerId"; los referidores del ADMIN, "ownerId" null,
//   valen para casas que administra un ADMIN).
// - Una asignación vale mientras quien la marcó siga siendo el propietario de la casa (o sea ADMIN).
// Así, quitar el permiso, desligar la cuenta, cambiar de administrador o de propietario apaga la asignación sin borrar.
import { db, partnerProperties, partners, properties, seasonRates } from '@portal/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { AccessError, landlordProperties, type PropertyLandlord } from './property-access';
import { PanelValidationError } from './panel-validation';
import { quoteStay, type StayPricing } from './stay-quote';
import { rentFromQuote, suggestedTaxes, breakdownTotal, toCents, centsToAmount } from './booking-breakdown';
import { stayTooLong } from './vendor-quote';

/** El vendedor ("Partner") puede trabajar la casa ("Property") de la consulta. */
export const sellerFitsProperty = sql`(${partners.active} = true and ${partners.canRequestDates} = true and ${partners.userId} is not null
  and (${partners.ownerId} = ${properties.ownerId} or (${partners.ownerId} is null and exists (
    select 1 from "User" as manager where manager."id" = ${properties.ownerId} and manager."role"::text = 'ADMIN'))))`;

/**
 * T-6168: el vendedor solo trabaja casas publicadas. El Dueño puede asignar una casa aún no publicada (la deja lista),
 * pero el vendedor no la ve, no la pide y no se le aprueba ni se le vende hasta que se publique.
 */
export const sellerSellable = sql`(${properties.published} = true and ${properties.rentalType}::text in ('nocturna', 'ambas'))`;

/** La asignación sigue en pie: quien la marcó sigue siendo el propietario de la casa, o es ADMIN. */
export const assignmentStands = sql`exists (
  select 1 from "User" as assigner where assigner."id" = ${partnerProperties.assignedById}
    and (assigner."role"::text = 'ADMIN' or (assigner."role"::text = 'OWNER' and assigner."id" = ${properties.landlordId})))`;

export type SellerOption = { partnerId: string; name: string; assigned: boolean };

/** Para «Mis casas»: por cada casa del propietario, los vendedores que puede asignarle y si ya están asignados. */
export async function landlordSellerOptions(landlord: PropertyLandlord): Promise<Map<string, SellerOption[]>> {
  const rows = await db.select({
    propertyId: properties.id, partnerId: partners.id, name: partners.name,
    assigned: sql<number | boolean>`exists (select 1 from "PartnerProperty" pp where pp."partnerId" = ${partners.id}
      and pp."propertyId" = ${properties.id} and exists (select 1 from "User" as assigner where assigner."id" = pp."assignedById"
        and (assigner."role"::text = 'ADMIN' or (assigner."role"::text = 'OWNER' and assigner."id" = ${properties.landlordId}))))`,
  }).from(properties).innerJoin(partners, sellerFitsProperty)
    .where(landlordProperties(landlord)).orderBy(asc(properties.slug), asc(partners.name), asc(partners.id));
  const options = new Map<string, SellerOption[]>();
  for (const row of rows) {
    options.set(row.propertyId, [...options.get(row.propertyId) ?? [], { partnerId: row.partnerId, name: row.name, assigned: Boolean(Number(row.assigned)) }]);
  }
  return options;
}

const ID = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 200;

/**
 * Da o quita una casa a un vendedor. Un solo statement que revalida dentro: que el actor siga siendo propietario de
 * esa casa (o ADMIN) y, al dar, que el vendedor encaje con la casa. Si no escribe nada al dar, 404 (no se dice por qué).
 * Quitar es idempotente: no exige que el vendedor siga encajando (para limpiar lo que ya no vale).
 */
export async function setSellerProperty(landlord: PropertyLandlord, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PanelValidationError('validation');
  const { partnerId, propertyId, assigned } = input as Record<string, unknown>;
  if (!ID(partnerId) || !ID(propertyId) || typeof assigned !== 'boolean') throw new PanelValidationError('validation');
  const partner = partnerId as string, property = propertyId as string;
  if (assigned) {
    const result = await db.execute(sql`
      insert into "PartnerProperty" ("partnerId", "propertyId", "assignedById", "createdAt")
      select ${partners.id}, ${properties.id}, ${landlord.id}, ${new Date().toISOString()}
      from "Partner", "Property"
      where ${partners.id} = ${partner} and ${properties.id} = ${property}
        and ${landlordProperties(landlord)} and ${sellerFitsProperty}
      on conflict ("partnerId", "propertyId") do update set "assignedById" = excluded."assignedById", "createdAt" = excluded."createdAt"
      returning "partnerId"`);
    if (!result.rows.length) throw new AccessError(404);
    return { success: true, assigned: true };
  }
  await db.execute(sql`
    delete from "PartnerProperty" where "partnerId" = ${partner} and "propertyId" = ${property}
      and exists (select 1 from "Property" where ${properties.id} = ${property} and ${landlordProperties(landlord)})`);
  return { success: true, assigned: false };
}

export type SellerHouse = {
  id: string; slug: string; title: string; maxGuests: number;
  /** null sin fechas elegidas. */
  free: boolean | null;
  /**
   * Decisión del 14-dic-2026: el vendedor ve SOLO el total completo (renta + limpieza + IVA sugerido, lo que paga el
   * huésped) y el precio por noche = total ÷ noches. Sin desglose ni IVA. Texto con 2 decimales; null = sin precio.
   */
  total: string | null; perNight: string | null; nights: number;
};

/** total ÷ noches en centavos, redondeado a la mitad hacia arriba (sin flotantes). null si no hay total o noches. */
export function perNightOf(total: string | null, nights: number): string | null {
  if (total == null || !Number.isSafeInteger(nights) || nights <= 0) return null;
  const cents = toCents(total), count = BigInt(nights);
  const two = BigInt(2);
  return centsToAmount((cents * two + count) / (count * two));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Ida y vuelta (como vendor-quote): Date.parse acepta '2026-02-30' y Postgres lo rechaza con un 500. Año ≥ 1000.
const realDate = (value: unknown): value is string => typeof value === 'string' && DATE.test(value) && value >= '1000'
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
export function validStay(start: unknown, end: unknown): { start: string; end: string } | null {
  if (!realDate(start) || !realDate(end) || end <= start || stayTooLong(start, end)) return null;
  return { start, end };
}

/**
 * Lo que ve el vendedor en «Mi cuenta»: sus casas asignadas y, con fechas, si están libres y el precio completo.
 * userId = la sesión; el rol no importa (es un CLIENT), manda que sea la cuenta ligada a un vendedor válido.
 */
export async function sellerHouses(userId: string, locale: string, stay: { start: string; end: string } | null = null): Promise<SellerHouse[]> {
  const title = locale === 'en' ? properties.titleEn : locale === 'fr' ? properties.titleFr : properties.titleEs;
  const rows = await db.selectDistinct({
    id: properties.id, slug: properties.slug, title, maxGuests: properties.maxGuests,
    weekday: properties.baseWeekdayPrice, weekend: properties.baseWeekendPrice, cleaning: properties.cleaningPrice,
    free: stay ? sql<number | boolean>`not exists (
        select 1 from "Booking" occupied where occupied."propertyId" = ${properties.id}
          and occupied."startDate" < ${stay.end}::date and occupied."endDate" > ${stay.start}::date
      ) and not exists (
        select 1 from "BlockDate" occupied where occupied."propertyId" = ${properties.id}
          and occupied."startDate" < ${stay.end}::date and occupied."endDate" > ${stay.start}::date)` : sql<null>`null`,
  }).from(partnerProperties)
    .innerJoin(partners, eq(partners.id, partnerProperties.partnerId))
    .innerJoin(properties, eq(properties.id, partnerProperties.propertyId))
    // Solo casas publicadas de renta por noche (como /panel/vender): una de renta anual no se cotiza por noches.
    .where(and(eq(partners.userId, userId), sellerSellable, sellerFitsProperty, assignmentStands))
    .orderBy(asc(properties.slug));
  if (!rows.length) return [];

  const seasons = stay ? await db.select({
    propertyId: seasonRates.propertyId, start: seasonRates.startDate, end: seasonRates.endDate,
    weekday: seasonRates.weekdayPrice, weekend: seasonRates.weekendPrice, priority: seasonRates.priority,
  }).from(seasonRates).where(inArray(seasonRates.propertyId, rows.map(row => row.id))) : [];
  const byProperty = new Map<string, StayPricing['seasons']>();
  for (const { propertyId, ...season } of seasons) byProperty.set(propertyId, [...byProperty.get(propertyId) ?? [], season]);

  return rows.map(row => {
    const base = { id: row.id, slug: row.slug, title: row.title, maxGuests: Number(row.maxGuests) };
    if (!stay) return { ...base, free: null, total: null, perNight: null, nights: 0 };
    const quote = quoteStay(stay.start, stay.end, { base: { weekday: row.weekday, weekend: row.weekend }, seasons: byProperty.get(row.id) ?? [] });
    // Sin renta no hay IVA (como vendor-quote): no se muestra el 16 % de la limpieza sola.
    const rent = rentFromQuote(quote?.total), cleaning = rentFromQuote(row.cleaning), taxes = rent == null ? null : suggestedTaxes(rent, cleaning);
    // Sin renta no hay precio completo; la limpieza sin capturar cuenta como 0 (igual que el desglose de la reserva).
    const total = rent ? breakdownTotal([rent, cleaning, taxes]) : null, nights = quote?.nights ?? 0;
    return { ...base, free: Boolean(Number(row.free)), total, perNight: perNightOf(total, nights), nights };
  });
}
