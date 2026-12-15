import 'server-only';
// T-6169 (fase 4 del diseño T-6128): ganancias del propietario (Dueño). Solo lectura y solo de SUS casas
// (landlordProperties, con el rol revalidado en la consulta). Las cuentas están en lib/landlord-earnings.ts.
import { db, bookings, expenseEntries, icalFeeds, maintenances, properties, users } from '@portal/db';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { landlordProperties, type PropertyLandlord, type PropertyManager } from './property-access';
import { stayOnly } from './booking-details';
import { notAirbnb } from './monthly-report-service';
import { loadAirbnbIncome } from './airbnb-income-service';
import { DEFAULT_RATES } from './airbnb-income';
import { inquiryToday } from './inquiry-validation';
import { monthRange } from './monthly-report';
import { buildLandlordEarnings, monthsEnding, type EarningsAirbnb, type EarningsHouse, type LandlordEarnings } from './landlord-earnings';
import { buildXlsx, type Row } from './xlsx';
import { buildPdf } from './pdf';

/** Meses de la gráfica: el elegido y los 5 anteriores. */
export const CHART_MONTHS = 6;

const title = (row: { titleEs: string | null; titleEn: string | null; titleFr: string | null; slug: string }, locale: string) =>
  (locale === 'en' ? row.titleEn : locale === 'fr' ? row.titleFr : row.titleEs) || row.slug;

export type LandlordEarningsView = { current: LandlordEarnings; history: { month: string; profit: string }[]; airbnbFailed: boolean };

/**
 * Ganancia de `month` por casa y la de los 5 meses anteriores (solo el total, para la gráfica).
 * Airbnb se lee con el mismo cálculo que «Ingresos Airbnb» (lib/airbnb-income-service), una vez por cada administrador
 * de sus casas, y se queda solo con las líneas de casas del propietario. Si Airbnb falla, el resto sale igual, con aviso.
 */
export async function loadLandlordEarnings(landlord: PropertyLandlord, month: string, locale = 'es', today = inquiryToday()): Promise<LandlordEarningsView> {
  const months = monthsEnding(month, CHART_MONTHS);
  const from = monthRange(months[0]).start, to = monthRange(month).end;
  const owned = await db.select({ id: properties.id, managerId: properties.ownerId, slug: properties.slug,
    titleEs: properties.titleEs, titleEn: properties.titleEn, titleFr: properties.titleFr })
    .from(properties).where(landlordProperties(landlord)).orderBy(asc(properties.slug));
  const houses: EarningsHouse[] = owned.map(row => ({ id: row.id, title: title(row, locale) }));
  if (!houses.length) {
    const current = buildLandlordEarnings(month, [], { bookings: [], expenses: [], maintenances: [], airbnb: [] });
    return { current, history: months.map(m => ({ month: m, profit: '0.00' })), airbnbFailed: false };
  }
  const ids = houses.map(house => house.id);
  const [stays, expenses, works] = await Promise.all([
    db.select({ propertyId: bookings.propertyId, startDate: bookings.startDate, rentAmount: bookings.rentAmount,
      cleaningCost: bookings.cleaningCost, commissionPercent: bookings.commissionPercent })
      .from(bookings).leftJoin(icalFeeds, eq(icalFeeds.id, bookings.icalFeedId))
      .where(and(stayOnly(), notAirbnb(), inArray(bookings.propertyId, ids), gte(bookings.startDate, from), lt(bookings.startDate, to))),
    db.select({ propertyId: expenseEntries.propertyId, date: expenseEntries.date, amount: expenseEntries.amount, paid: expenseEntries.paid })
      .from(expenseEntries)
      .where(and(inArray(expenseEntries.propertyId, ids), eq(expenseEntries.paid, true), gte(expenseEntries.date, from), lt(expenseEntries.date, to))),
    db.select({ propertyId: maintenances.propertyId, status: maintenances.status, actualCost: maintenances.actualCost,
      startDate: maintenances.startDate, endDate: maintenances.endDate, createdAt: maintenances.createdAt })
      .from(maintenances).where(and(inArray(maintenances.propertyId, ids), eq(maintenances.status, 'terminado'))),
  ]);
  let airbnb: EarningsAirbnb[] = [], airbnbFailed = false;
  try { airbnb = await airbnbLines(new Map(owned.map(row => [row.id, row.managerId])), today, locale, from); }
  catch (error) { console.error(`Airbnb de las ganancias del propietario ${landlord.id} no se cargó:`, error); airbnbFailed = true; }
  const input = {
    bookings: stays.map(row => ({ ...row, startDate: String(row.startDate) })),
    expenses: expenses.map(row => ({ ...row, date: String(row.date), amount: String(row.amount), paid: Boolean(row.paid) })),
    maintenances: works.map(row => ({ propertyId: row.propertyId, status: row.status, actualCost: row.actualCost == null ? null : String(row.actualCost),
      startDate: row.startDate == null ? null : String(row.startDate), endDate: row.endDate == null ? null : String(row.endDate),
      createdOn: inquiryToday(row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt)) })),
    airbnb,
  };
  const history = months.map(m => ({ month: m, profit: buildLandlordEarnings(m, houses, input).totals.profit }));
  return { current: buildLandlordEarnings(month, houses, input), history, airbnbFailed };
}

/**
 * Los CSV de Airbnb cuelgan del administrador que los subió (AirbnbTransaction.ownerId), y dos administradores pueden tener
 * el mismo CSV. Para no contar dos veces, cada casa toma SOLO las líneas de su administrador actual ("Property"."ownerId"),
 * igual que la sección Airbnb de su reporte mensual. Límite conocido (también del reporte): si la casa cambió de
 * administrador, los CSV que subió el anterior ya no se ven aquí.
 */
async function airbnbLines(managerOf: Map<string, string | null>, today: string, locale: string, estimateFrom: string) {
  const unique = [...new Set([...managerOf.values()].filter((id): id is string => Boolean(id)))];
  if (!unique.length) return [];
  const managers = await db.select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, unique));
  const perManager = await Promise.all(managers.map(async manager => {
    // Un ADMIN ve todas las casas; cualquier otro rol se trata como colaborador: solo las que administra.
    const asManager: PropertyManager = { id: manager.id, role: manager.role === 'ADMIN' ? 'ADMIN' : 'COLLABORATOR', canPublishProperties: false };
    const { income } = await loadAirbnbIncome(asManager, today, DEFAULT_RATES, locale, estimateFrom);
    return income.reservations
      .filter(line => line.propertyId != null && managerOf.get(line.propertyId) === manager.id)
      .map((line): EarningsAirbnb => ({ propertyId: line.propertyId, payoutDate: line.payoutDate, net: line.net, status: line.status }));
  }));
  return perManager.flat();
}

/** Excel y PDF: una fila por casa y el total, con las mismas columnas que la tabla de la página. */
export async function landlordEarningsSheet(earnings: LandlordEarnings, locale: string, airbnbFailed = false) {
  const t = await getTranslations({ locale, namespace: 'landlord' });
  const money = (value: string) => ({ number: value });
  const rows: Row[] = [{ bold: true, cells: [t('sheetTitle', { month: earnings.month })] }, { cells: [] }];
  rows.push({ bold: true, header: true, cells: [t('house'), t('portal'), t('airbnb'), t('expenses'), t('maintenance'), t('commissions'), t('profit')] });
  for (const row of earnings.rows) {
    rows.push({ cells: [row.title, money(row.portal), money(row.airbnb), money(row.expenses), money(row.maintenance), money(row.commissions), money(row.profit)] });
  }
  const total = earnings.totals;
  rows.push({ bold: true, cells: [t('total'), money(total.portal), money(total.airbnb), money(total.expenses), money(total.maintenance), money(total.commissions), money(total.profit)] });
  rows.push({ cells: [] });
  rows.push({ cells: [t('sheetNote')] });
  if (airbnbFailed) rows.push({ bold: true, cells: [t('airbnbFailed')] }); // el archivo se guarda y se reenvía: que no parezca completo
  if (earnings.estimated.count) rows.push({ cells: [t('estimatedNote', { count: earnings.estimated.count })] });
  return rows;
}
const WIDTHS = [32, 16, 16, 16, 16, 16, 16];
export async function landlordEarningsXlsx(earnings: LandlordEarnings, locale: string, airbnbFailed = false) {
  return buildXlsx(earnings.month, await landlordEarningsSheet(earnings, locale, airbnbFailed), WIDTHS);
}
export async function landlordEarningsPdf(earnings: LandlordEarnings, locale: string, airbnbFailed = false) {
  const t = await getTranslations({ locale, namespace: 'landlord' });
  return buildPdf(t('sheetTitle', { month: earnings.month }), await landlordEarningsSheet(earnings, locale, airbnbFailed), WIDTHS, { locale });
}
export const landlordEarningsFilename = (month: string, format: 'xlsx' | 'pdf') => `ganancias-${month}.${format}`;
