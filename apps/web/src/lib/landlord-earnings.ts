// T-6169 (fase 4 del diseño T-6128): ganancia del propietario (Dueño) por casa y por mes. Lógica pura (sin BD):
// la usan la página «Mis casas», el Excel y el PDF, para que los tres den las mismas cifras.
//
// Ganancia = reservas del portal + Airbnb neto − gastos pagados − mantenimientos − comisiones.
// Decisiones (Emmanuel, 15-dic-2026): no se resta cuota del administrador; el Dueño ve solo totales por casa y mes.
//
// En qué mes cuenta cada cosa (las mismas reglas que los reportes que ya existen):
// - Reserva del portal: en su MES DE ENTRADA, con renta + limpieza (los impuestos no son ingreso del dueño).
//   La comisión es renta × % congelado (lib/booking-breakdown), en el mismo mes. Incluye las ventas de los vendedores.
// - Airbnb: por MES DE PAGO y solo lo que ya trae el CSV (neto). Los estimados sin CSV no suman: se cuentan aparte.
// - Gasto: solo los marcados como pagados, en el mes de su fecha (como el reporte de gastos).
// - Mantenimiento: solo los terminados con costo real, en el mes en que terminaron (si no hay fecha de fin, la de
//   inicio; si tampoco, la de alta).
// Dinero en centavos con BigInt; nunca con flotantes.
import { centsToAmount, commissionAmount, toCents } from './booking-breakdown';
import { monthRange } from './monthly-report';

export type EarningsHouse = { id: string; title: string };
export type EarningsBooking = { propertyId: string; startDate: string; rentAmount: string | null; cleaningCost: string | null; commissionPercent: string | null };
export type EarningsExpense = { propertyId: string; date: string; amount: string; paid: boolean };
export type EarningsMaintenance = { propertyId: string; status: string; actualCost: string | null; startDate: string | null; endDate: string | null; createdOn: string };
/** Una línea de Airbnb ya armada por lib/airbnb-income (net en centavos; status 'estimated' = sin CSV). */
export type EarningsAirbnb = { propertyId: string | null; payoutDate: string; net: number | null; status: string };
export type EarningsInput = { bookings: EarningsBooking[]; expenses: EarningsExpense[]; maintenances: EarningsMaintenance[]; airbnb: EarningsAirbnb[] };

export type EarningsAmounts = { portal: string; airbnb: string; income: string; expenses: string; maintenance: string; commissions: string; costs: string; profit: string };
export type EarningsRow = EarningsAmounts & { propertyId: string; title: string };
export type LandlordEarnings = { month: string; rows: EarningsRow[]; totals: EarningsAmounts; estimated: { count: number; amount: string } };

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const ZERO = BigInt(0);
const cents = (value: string | null | undefined) => value == null ? ZERO : toCents(value);
const monthOf = (date: string) => date.slice(0, 7);

/** El mes en que cuenta un mantenimiento terminado (null si no es terminado o no tiene costo real). */
export function maintenanceMonth(item: Pick<EarningsMaintenance, 'status' | 'actualCost' | 'startDate' | 'endDate' | 'createdOn'>) {
  if (item.status !== 'terminado' || item.actualCost == null) return null;
  return monthOf(item.endDate ?? item.startDate ?? item.createdOn);
}

/** Los `count` meses que terminan en `month`, del más viejo al más nuevo. */
export function monthsEnding(month: string, count: number) {
  const [, y, m] = MONTH.exec(month)!;
  let year = Number(y), index = Number(m);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.unshift(`${String(year).padStart(4, '0')}-${String(index).padStart(2, '0')}`);
    index -= 1; if (index === 0) { index = 12; year -= 1; }
  }
  return out;
}

type Sums = { portal: bigint; airbnb: bigint; expenses: bigint; maintenance: bigint; commissions: bigint };
const empty = (): Sums => ({ portal: ZERO, airbnb: ZERO, expenses: ZERO, maintenance: ZERO, commissions: ZERO });
function amounts(sums: Sums): EarningsAmounts {
  const income = sums.portal + sums.airbnb, costs = sums.expenses + sums.maintenance + sums.commissions;
  return {
    portal: centsToAmount(sums.portal), airbnb: centsToAmount(sums.airbnb), income: centsToAmount(income),
    expenses: centsToAmount(sums.expenses), maintenance: centsToAmount(sums.maintenance), commissions: centsToAmount(sums.commissions),
    costs: centsToAmount(costs), profit: centsToAmount(income - costs),
  };
}

/**
 * Ganancia del mes por casa. Solo cuentan las casas de `houses` (las del propietario): cualquier fila de otra casa se ignora,
 * aunque la consulta la hubiera traído. Las casas sin movimientos salen en cero, para que el Dueño vea todas las suyas.
 */
export function buildLandlordEarnings(month: string, houses: EarningsHouse[], input: EarningsInput): LandlordEarnings {
  const { start, end } = monthRange(month);
  const byHouse = new Map(houses.map(house => [house.id, empty()]));
  const slot = (propertyId: string | null) => propertyId == null ? undefined : byHouse.get(propertyId);
  for (const booking of input.bookings) {
    const sums = slot(booking.propertyId);
    if (!sums || booking.startDate < start || booking.startDate >= end) continue; // mes de entrada
    sums.portal += cents(booking.rentAmount) + cents(booking.cleaningCost);
    sums.commissions += cents(commissionAmount(booking.rentAmount, booking.commissionPercent));
  }
  for (const expense of input.expenses) {
    const sums = slot(expense.propertyId);
    if (sums && expense.paid && expense.date >= start && expense.date < end) sums.expenses += cents(expense.amount);
  }
  for (const work of input.maintenances) {
    const sums = slot(work.propertyId);
    if (sums && maintenanceMonth(work) === month) sums.maintenance += cents(work.actualCost);
  }
  let estimatedCount = 0, estimated = ZERO;
  for (const line of input.airbnb) {
    const sums = slot(line.propertyId);
    if (!sums || monthOf(line.payoutDate) !== month) continue;
    if (line.status === 'estimated') { estimatedCount += 1; estimated += BigInt(line.net ?? 0); continue; }
    sums.airbnb += BigInt(line.net ?? 0);
  }
  const total = empty();
  const rows = houses.map(house => {
    const sums = byHouse.get(house.id)!;
    for (const key of Object.keys(total) as (keyof Sums)[]) total[key] += sums[key];
    return { propertyId: house.id, title: house.title, ...amounts(sums) };
  }).sort((a, b) => a.title.localeCompare(b.title, 'es') || a.propertyId.localeCompare(b.propertyId));
  return { month, rows, totals: amounts(total), estimated: { count: estimatedCount, amount: centsToAmount(estimated) } };
}
