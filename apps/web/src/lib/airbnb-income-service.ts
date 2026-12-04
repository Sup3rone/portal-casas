import 'server-only';
// T-5742: «Ingresos Airbnb» — solo el dueño (COLLABORATOR), como el reporte mensual: el ADMIN recibe 403/404.
// Todo se acota por ownerId = el dueño en sesión; la casa de un anuncio solo puede ser una casa suya.
import { createHash, randomUUID } from 'node:crypto';
import { db, airbnbImports, airbnbListingMaps, airbnbTransactions, bookings, icalFeeds, properties, seasonRates } from '@portal/db';
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { AccessError, managedProperties, requirePropertyManager, type PropertyManager } from './property-access';
import { stayOnly } from './booking-details';
import { quoteStay } from './stay-quote';
import { objectBody, PanelValidationError } from './panel-validation';
import {
  airbnbMonth, AirbnbCsvError, buildIncome, DEFAULT_RATES, centsToDecimal, decimalToCents, MAX_AIRBNB_CSV_BYTES, parseAirbnbCsv, sumCents,
  type AirbnbRates, type KnownBooking, type StoredTransaction,
} from './airbnb-income';

// Igual que requireReportOwner del reporte mensual (sin importarlo: ese servicio importa este y se haría un ciclo).
export async function requireIncomeOwner() {
  const manager = await requirePropertyManager();
  if (manager.role !== 'COLLABORATOR') throw new AccessError(403);
  return manager;
}

export type ImportResult = { status: 'imported' | 'duplicate'; rows: number; total: string; listings: number };

/** Importa el CSV de «Cobros pendientes». El mismo archivo dos veces no hace nada; un CSV posterior actualiza los
 *  renglones que ya existían (misma reserva y tipo) y agrega los nuevos. */
export async function importAirbnbCsv(file: unknown, owner?: PropertyManager): Promise<ImportResult> {
  owner ??= await requireIncomeOwner();
  if (!(file instanceof File) || file.size === 0) throw new PanelValidationError('emptyAirbnbCsv');
  if (file.size > MAX_AIRBNB_CSV_BYTES) throw new PanelValidationError('airbnbCsvTooLarge');
  const text = await file.text();
  let rows;
  try { rows = parseAirbnbCsv(text); }
  catch (error) { if (error instanceof AirbnbCsvError) throw new PanelValidationError(error.message); throw error; }
  const total = centsToDecimal(sumCents(rows));
  const contentHash = createHash('sha256').update(text.replace(/^﻿/, '')).digest('hex');
  const listings = [...new Set(rows.map(row => row.listingName).filter((name): name is string => !!name))];

  const importId = randomUUID();
  const [created] = await db.insert(airbnbImports).values({
    id: importId, ownerId: owner.id, filename: (file.name || 'airbnb.csv').slice(0, 200), contentHash, rowCount: rows.length, total, createdAt: new Date(),
  }).onConflictDoNothing().returning({ id: airbnbImports.id });
  if (!created) return { status: 'duplicate', rows: rows.length, total, listings: listings.length };

  try {
    const money = (cents: number | null) => cents == null ? null : centsToDecimal(cents);
    // Las claves ya son únicas dentro del archivo (parseAirbnbCsv numera las repetidas). Altas por lotes: un año son cientos.
    // importId no se reescribe al actualizar: si este import falla y se borra, la cascada no se lleva renglones de otros.
    const unique = rows;
    const updatable = ['payoutDate', 'kind', 'typeLabel', 'confirmationCode', 'reservationStatus', 'bookedDate', 'startDate', 'endDate',
      'nights', 'guestName', 'listingName', 'currency', 'amount', 'serviceFee', 'cleaningFee', 'grossEarnings', 'airbnbTaxes', 'updatedAt'] as const;
    const now = new Date();
    const set = Object.fromEntries(updatable.map(column => [column, sql.raw(`excluded."${column}"`)]));
    for (let start = 0; start < unique.length; start += 200) {
      await db.insert(airbnbTransactions).values(unique.slice(start, start + 200).map(row => ({
        id: randomUUID(), ownerId: owner.id, rowKey: row.rowKey, importId, payoutDate: row.payoutDate, kind: row.kind, typeLabel: row.typeLabel,
        confirmationCode: row.confirmationCode, reservationStatus: row.reservationStatus, bookedDate: row.bookedDate, startDate: row.startDate,
        endDate: row.endDate, nights: row.nights, guestName: row.guestName, listingName: row.listingName, currency: row.currency,
        amount: centsToDecimal(row.amount), serviceFee: money(row.serviceFee), cleaningFee: money(row.cleaningFee),
        grossEarnings: money(row.grossEarnings), airbnbTaxes: money(row.airbnbTaxes), updatedAt: now,
      }))).onConflictDoUpdate({ target: [airbnbTransactions.ownerId, airbnbTransactions.rowKey], set });
    }
    for (const listingName of listings) {
      await db.insert(airbnbListingMaps).values({ id: randomUUID(), ownerId: owner.id, listingName, propertyId: null }).onConflictDoNothing();
    }
    await autoAssignListings(owner);
  } catch (error) {
    // Sin transacciones en neon-http: si algo falla se quita el registro del archivo para que se pueda volver a subir.
    await db.delete(airbnbImports).where(and(eq(airbnbImports.id, importId), eq(airbnbImports.ownerId, owner.id)));
    throw error;
  }
  return { status: 'imported', rows: rows.length, total, listings: listings.length };
}

/** Anuncios sin casa: si alguna de sus reservas ya está en el portal por código de confirmación (sync iCal), toma esa casa. */
async function autoAssignListings(owner: PropertyManager) {
  const pending = await db.select({ id: airbnbListingMaps.id, listingName: airbnbListingMaps.listingName }).from(airbnbListingMaps)
    .where(and(eq(airbnbListingMaps.ownerId, owner.id), sql`${airbnbListingMaps.propertyId} is null`));
  for (const listing of pending) {
    const [match] = await db.select({ propertyId: bookings.propertyId }).from(airbnbTransactions)
      .innerJoin(bookings, eq(bookings.confirmationCode, airbnbTransactions.confirmationCode))
      .innerJoin(properties, eq(properties.id, bookings.propertyId))
      .where(and(eq(airbnbTransactions.ownerId, owner.id), eq(airbnbTransactions.listingName, listing.listingName), managedProperties(owner)))
      .limit(1);
    if (match) await db.update(airbnbListingMaps).set({ propertyId: match.propertyId })
      .where(and(eq(airbnbListingMaps.id, listing.id), eq(airbnbListingMaps.ownerId, owner.id)));
  }
}

/** El dueño asigna (o quita) la casa de un anuncio. Solo una casa suya. */
export async function setListingProperty(body: unknown) {
  const owner = await requireIncomeOwner();
  const input = objectBody(body);
  const id = typeof input.id === 'string' ? input.id : '';
  const propertyId = input.propertyId === null || input.propertyId === '' ? null : typeof input.propertyId === 'string' ? input.propertyId : undefined;
  if (!id || propertyId === undefined) throw new PanelValidationError('validation');
  if (propertyId) {
    const [own] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, propertyId), managedProperties(owner))).limit(1);
    if (!own) throw new PanelValidationError('validation');
  }
  const [updated] = await db.update(airbnbListingMaps).set({ propertyId })
    .where(and(eq(airbnbListingMaps.id, id), eq(airbnbListingMaps.ownerId, owner.id))).returning({ id: airbnbListingMaps.id });
  if (!updated) throw new PanelValidationError('validation');
  return { ok: true };
}

const title = (row: { titleEs: string | null; titleEn: string | null; titleFr: string | null; slug: string }, locale: string) =>
  (locale === 'en' ? row.titleEn : locale === 'fr' ? row.titleFr : row.titleEs) || row.slug;

/** Datos de la página: ingresos por reserva y mes, anuncios con su casa, casas del dueño e importaciones. */
export async function loadAirbnbIncome(owner: PropertyManager, today: string, rates: AirbnbRates, locale: string, estimateFrom = today) {
  const [transactions, listings, ownProperties, imports, known, seasons] = await Promise.all([
    db.select({
      payoutDate: airbnbTransactions.payoutDate, kind: airbnbTransactions.kind, typeLabel: airbnbTransactions.typeLabel,
      confirmationCode: airbnbTransactions.confirmationCode, reservationStatus: airbnbTransactions.reservationStatus,
      bookedDate: airbnbTransactions.bookedDate, startDate: airbnbTransactions.startDate, endDate: airbnbTransactions.endDate,
      nights: airbnbTransactions.nights, guestName: airbnbTransactions.guestName, listingName: airbnbTransactions.listingName,
      currency: airbnbTransactions.currency, amount: airbnbTransactions.amount, serviceFee: airbnbTransactions.serviceFee,
      cleaningFee: airbnbTransactions.cleaningFee, grossEarnings: airbnbTransactions.grossEarnings, airbnbTaxes: airbnbTransactions.airbnbTaxes,
    }).from(airbnbTransactions).where(eq(airbnbTransactions.ownerId, owner.id)),
    db.select({ id: airbnbListingMaps.id, listingName: airbnbListingMaps.listingName, propertyId: airbnbListingMaps.propertyId })
      .from(airbnbListingMaps).where(eq(airbnbListingMaps.ownerId, owner.id)).orderBy(airbnbListingMaps.listingName),
    db.select({ id: properties.id, slug: properties.slug, titleEs: properties.titleEs, titleEn: properties.titleEn, titleFr: properties.titleFr,
      weekday: properties.baseWeekdayPrice, weekend: properties.baseWeekendPrice, cleaning: properties.cleaningPrice })
      .from(properties).where(managedProperties(owner)).orderBy(properties.slug),
    db.select({ id: airbnbImports.id, filename: airbnbImports.filename, rowCount: airbnbImports.rowCount, total: airbnbImports.total, createdAt: airbnbImports.createdAt })
      .from(airbnbImports).where(eq(airbnbImports.ownerId, owner.id)).orderBy(desc(airbnbImports.createdAt)).limit(5),
    // Reservas de Airbnb del portal (sync iCal): con código de confirmación o de un calendario de Airbnb.
    db.select({ id: bookings.id, propertyId: bookings.propertyId, startDate: bookings.startDate, endDate: bookings.endDate,
      confirmationCode: bookings.confirmationCode, rentAmount: bookings.rentAmount, cleaningCost: bookings.cleaningCost })
      .from(bookings).leftJoin(icalFeeds, eq(icalFeeds.id, bookings.icalFeedId))
      .where(and(stayOnly(), inArray(bookings.propertyId, db.select({ id: properties.id }).from(properties).where(managedProperties(owner))),
        or(isNotNull(bookings.confirmationCode), eq(icalFeeds.source, 'airbnb')))),
    // Temporadas de sus casas: los estimados sin renta capturada se cotizan como en la página (lib/stay-quote).
    db.select({ propertyId: seasonRates.propertyId, start: seasonRates.startDate, end: seasonRates.endDate, weekday: seasonRates.weekdayPrice,
      weekend: seasonRates.weekendPrice, priority: seasonRates.priority })
      .from(seasonRates).where(inArray(seasonRates.propertyId, db.select({ id: properties.id }).from(properties).where(managedProperties(owner)))),
  ]);
  const pricing = new Map(ownProperties.map(property => [property.id, property]));
  const quoted = (booking: (typeof known)[number]): KnownBooking => {
    const property = pricing.get(booking.propertyId);
    if (!property || (booking.rentAmount != null && booking.cleaningCost != null)) return booking as KnownBooking;
    const rent = quoteStay(booking.startDate, booking.endDate, {
      base: { weekday: property.weekday, weekend: property.weekend }, seasons: seasons.filter(season => season.propertyId === booking.propertyId),
    })?.total ?? null;
    // Tarifas en pesos enteros → centavos. Sin tarifa base no se inventa renta (queda sin importe).
    return { ...booking, quotedRent: rent == null ? null : rent * 100, quotedCleaning: rent == null || property.cleaning == null ? null : property.cleaning * 100 } as KnownBooking;
  };
  const stored: StoredTransaction[] = transactions.map(row => ({
    ...row, amount: decimalToCents(String(row.amount))!, serviceFee: decimalToCents(row.serviceFee), cleaningFee: decimalToCents(row.cleaningFee),
    grossEarnings: decimalToCents(row.grossEarnings), airbnbTaxes: decimalToCents(row.airbnbTaxes),
  }));
  const income = buildIncome({
    transactions: stored, bookings: known.map(quoted), today, rates, estimateFrom,
    listingProperty: new Map(listings.map(listing => [listing.listingName, listing.propertyId])),
  });
  const propertyTitles = new Map(ownProperties.map(property => [property.id, title(property, locale)]));
  return {
    income, imports, listings,
    properties: ownProperties.map(property => ({ id: property.id, title: propertyTitles.get(property.id)! })),
    propertyTitles,
  };
}

/** T-5742: sección «Airbnb» del reporte mensual del dueño — por mes de pago, con las tasas por omisión para estimados. */
export async function loadAirbnbMonth(owner: PropertyManager, month: string, today: string, locale: string) {
  const { income, propertyTitles } = await loadAirbnbIncome(owner, today, DEFAULT_RATES, locale, `${month}-01`);
  const section = airbnbMonth(income, month);
  return { ...section, lines: section.lines.map(line => ({ ...line, propertyTitle: (line.propertyId && propertyTitles.get(line.propertyId)) || line.listingName || null })) };
}
export type AirbnbMonthReport = Awaited<ReturnType<typeof loadAirbnbMonth>>;
