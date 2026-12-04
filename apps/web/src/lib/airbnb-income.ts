// T-5742: «Ingresos Airbnb» — lectura del CSV de «Cobros pendientes» y cálculos del panel del dueño. Sin BD ni red:
// lo prueba scripts/test-airbnb-income.cjs con un CSV anonimizado que conserva los importes del real.
// Importes en centavos enteros (Number): sin flotantes al sumar. El teléfono del huésped («Contacto») no sale de aquí.

export type AirbnbKind = 'reservation' | 'host_tax' | 'vat_withholding' | 'isr_withholding' | 'other';
export type AirbnbRow = {
  rowKey: string; payoutDate: string; kind: AirbnbKind; typeLabel: string; confirmationCode: string | null;
  reservationStatus: string | null; bookedDate: string | null; startDate: string | null; endDate: string | null; nights: number | null;
  guestName: string | null; listingName: string | null; currency: string;
  amount: number; serviceFee: number | null; cleaningFee: number | null; grossEarnings: number | null; airbnbTaxes: number | null;
};
export class AirbnbCsvError extends Error {}

export const MAX_AIRBNB_CSV_BYTES = 1024 * 1024; // un año de cobros cabe de sobra

// Encabezados del CSV de Airbnb (español, como lo exporta la cuenta del cliente; inglés por si cambia el idioma).
const columns = {
  payoutDate: ['Fecha', 'Date'],
  type: ['Tipo', 'Type'],
  confirmationCode: ['Código de confirmación', 'Confirmation code', 'Confirmation Code'],
  reservationStatus: ['Estado de la reservación', 'Reservation status'],
  bookedDate: ['Fecha de la reservación', 'Booking date'],
  startDate: ['Fecha de inicio', 'Start date'],
  endDate: ['Fecha de finalización', 'End date'],
  nights: ['Noches', 'Nights'],
  guestName: ['Huésped', 'Guest'],
  listingName: ['Espacio', 'Listing'],
  currency: ['Moneda', 'Currency'],
  amount: ['Monto', 'Amount'],
  serviceFee: ['Tarifa de servicio', 'Service fee'],
  cleaningFee: ['Tarifa de limpieza', 'Cleaning fee'],
  grossEarnings: ['Ingresos brutos', 'Gross earnings'],
  airbnbTaxes: ['Impuesto liquidado por Airbnb', 'Occupancy taxes'],
} as const;
const required = ['payoutDate', 'type', 'currency', 'amount'] as const;

const kinds: [RegExp, AirbnbKind][] = [
  [/^(reservación|reservacion|reservation)$/i, 'reservation'],
  [/^impuestos liquidados como anfitri[oó]n$|^pass through tot$/i, 'host_tax'],
  [/retenci[oó]n del iva/i, 'vat_withholding'],
  [/retenci[oó]n del impuesto sobre la renta/i, 'isr_withholding'],
];

/** CSV RFC 4180: comillas dobles, comas y saltos dentro de comillas, CRLF o LF, BOM. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new AirbnbCsvError('invalidAirbnbCsv');
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(cells => cells.some(cell => cell.trim()));
}

/** «5,530.88» / «-2384.00» → centavos. Vacío → null. Otro formato → error (no se adivina). */
export function parseCents(value: string): number | null {
  const raw = value.trim();
  if (!raw) return null;
  // La coma solo como separador de miles («5,530.88»); «5530,88» (coma decimal) se rechaza, no se multiplica por 100.
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(raw)) throw new AirbnbCsvError('invalidAirbnbCsv');
  const clean = raw.replace(/,/g, '');
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) throw new AirbnbCsvError('invalidAirbnbCsv');
  const cents = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw new AirbnbCsvError('invalidAirbnbCsv');
  return match[1] ? -cents : cents;
}

/** Fechas del CSV en mes/día/año («12/26/2026») → 'YYYY-MM-DD'. Vacío → null. */
export function parseUsDate(value: string): string | null {
  const clean = value.trim();
  if (!clean) return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
  if (!match) throw new AirbnbCsvError('invalidAirbnbCsv');
  const [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new AirbnbCsvError('invalidAirbnbCsv');
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export const centsToDecimal = (cents: number) => {
  const sign = cents < 0 ? '-' : '', abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};
export const decimalToCents = (value: string | null) => value == null ? null : parseCents(value);

/** Lee el CSV de «Cobros pendientes». Descarta «Contacto» (teléfono) y las columnas de huéspedes/referencias. */
export function parseAirbnbCsv(text: string): AirbnbRow[] {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new AirbnbCsvError('invalidAirbnbCsv');
  const names = header.map(name => name.trim());
  const at = Object.fromEntries(Object.entries(columns).map(([key, aliases]) =>
    [key, names.findIndex(name => (aliases as readonly string[]).includes(name))])) as Record<keyof typeof columns, number>;
  if (required.some(key => at[key] < 0)) throw new AirbnbCsvError('invalidAirbnbCsv');
  if (!body.length) throw new AirbnbCsvError('emptyAirbnbCsv');
  const seen = new Map<string, number>();
  return body.map(cells => {
    const get = (key: keyof typeof columns) => at[key] < 0 ? '' : (cells[at[key]] ?? '').trim();
    const text = (key: keyof typeof columns) => get(key) || null;
    const typeLabel = get('type'), payoutDate = parseUsDate(get('payoutDate')), amount = parseCents(get('amount'));
    if (!typeLabel || !payoutDate || amount == null || !get('currency')) throw new AirbnbCsvError('invalidAirbnbCsv');
    // Los importes se suman: una sola moneda. El panel trabaja en MXN.
    if (get('currency').toUpperCase() !== 'MXN') throw new AirbnbCsvError('airbnbCsvNotMxn');
    const kind = kinds.find(([pattern]) => pattern.test(typeLabel))?.[1] ?? 'other';
    const nights = get('nights') ? Number(get('nights')) : null;
    const row: Omit<AirbnbRow, 'rowKey'> = {
      payoutDate, kind, typeLabel, confirmationCode: text('confirmationCode'), reservationStatus: text('reservationStatus'),
      bookedDate: parseUsDate(get('bookedDate')), startDate: parseUsDate(get('startDate')), endDate: parseUsDate(get('endDate')),
      nights: nights != null && Number.isInteger(nights) && nights >= 0 ? nights : null,
      guestName: text('guestName'), listingName: text('listingName'), currency: get('currency').toUpperCase(),
      amount, serviceFee: parseCents(get('serviceFee')), cleaningFee: parseCents(get('cleaningFee')),
      grossEarnings: parseCents(get('grossEarnings')), airbnbTaxes: parseCents(get('airbnbTaxes')),
    };
    // Dos renglones idénticos en clave (p. ej. dos ajustes iguales el mismo día) no se pierden: el 2.º lleva «#2».
    const base = rowKey(row), repeat = (seen.get(base) ?? 0) + 1;
    seen.set(base, repeat);
    return { ...row, rowKey: repeat === 1 ? base : `${base}#${repeat}` };
  });
}

/** Clave estable: el mismo cobro en un CSV posterior actualiza su renglón en vez de duplicarlo. Lleva la fecha de pago
 *  porque una estancia larga se paga en mensualidades (varios «Reservación» del mismo código, uno por fecha). */
export function rowKey(row: Pick<AirbnbRow, 'confirmationCode' | 'kind' | 'typeLabel' | 'payoutDate' | 'amount' | 'listingName'>) {
  if (row.confirmationCode) return `${row.confirmationCode}|${row.kind === 'other' ? `other:${row.typeLabel}|${row.amount}` : row.kind}|${row.payoutDate}`;
  return `sin-codigo|${row.payoutDate}|${row.typeLabel}|${row.amount}|${row.listingName ?? ''}`;
}

export const sumCents = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);

// ——— Cálculos del panel ———

/** Porcentajes sobre los ingresos brutos (renta + limpieza), medidos en el CSV real del 03-12-2026. Editables en la página. */
export type AirbnbRates = { serviceFee: number; hostTax: number; vatWithholding: number; isrWithholding: number };
export const DEFAULT_RATES: AirbnbRates = { serviceFee: 18.56, hostTax: 16, vatWithholding: 8, isrWithholding: 2.5 };

export function parseRates(query: Record<string, string | undefined>): AirbnbRates {
  const rate = (key: keyof AirbnbRates) => {
    const value = Number(query[key]);
    return query[key] != null && query[key] !== '' && Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value * 100) / 100 : DEFAULT_RATES[key];
  };
  return { serviceFee: rate('serviceFee'), hostTax: rate('hostTax'), vatWithholding: rate('vatWithholding'), isrWithholding: rate('isrWithholding') };
}

/** Neto estimado que pagaría Airbnb por unos ingresos brutos: bruto − comisión + impuesto del anfitrión − retenciones. */
export function estimateNet(grossCents: number, rates: AirbnbRates) {
  return estimateBreakdown(grossCents, rates).net;
}
/** Desglose estimado con el signo del CSV: comisión positiva (se resta), impuesto del anfitrión +, retenciones −. */
export function estimateBreakdown(grossCents: number, rates: AirbnbRates) {
  const share = (percent: number) => Math.round(grossCents * percent / 100);
  const serviceFee = share(rates.serviceFee), hostTax = share(rates.hostTax);
  const vatWithholding = -share(rates.vatWithholding), isrWithholding = -share(rates.isrWithholding);
  return { serviceFee, hostTax, vatWithholding, isrWithholding, net: grossCents - serviceFee + hostTax + vatWithholding + isrWithholding };
}

export type IncomeStatus = 'estimated' | 'confirmed' | 'pending' | 'paid';
export type StoredTransaction = Omit<AirbnbRow, 'rowKey'>;
export type KnownBooking = {
  id: string; propertyId: string; startDate: string; endDate: string; confirmationCode: string | null; rentAmount: string | null; cleaningCost: string | null;
  /** Cotización con las tarifas de la página (centavos), para cuando la reserva no trae renta ni limpieza capturadas. */
  quotedRent?: number | null; quotedCleaning?: number | null;
};
/** De dónde sale un estimado: renta/limpieza capturadas en la reserva, o las tarifas de la página. */
export type EstimateSource = 'booking' | 'pageRates';
export type IncomeReservation = {
  key: string; status: IncomeStatus; confirmationCode: string | null; guestName: string | null; listingName: string | null;
  propertyId: string | null; bookingId: string | null; startDate: string | null; endDate: string | null; nights: number | null; payoutDate: string;
  gross: number | null; serviceFee: number | null; hostTax: number; vatWithholding: number; isrWithholding: number; other: number; net: number | null;
  estimateSource: EstimateSource | null;
};
export type IncomeMonth = { month: string; paid: number; pending: number; estimated: number };
export type AirbnbIncome = {
  reservations: IncomeReservation[]; months: IncomeMonth[];
  totals: { paid: number; pending: number; estimated: number; net: number; gross: number };
  unmatched: number;
};

/** Agrupa los renglones por reserva, liga cada una con su Booking y suma estimados de las reservas que aún no
 *  llegan en el CSV. listingProperty: anuncio → casa asignada por el dueño. */
export function buildIncome({ transactions, bookings, listingProperty, today, rates, estimateFrom = today }: {
  transactions: StoredTransaction[]; bookings: KnownBooking[]; listingProperty: Map<string, string | null>; today: string; rates: AirbnbRates;
  /** Desde qué fecha se estiman reservas sin CSV: hoy en la página; el inicio del mes en el reporte mensual. */
  estimateFrom?: string;
}): AirbnbIncome {
  const byCode = new Map(bookings.filter(booking => booking.confirmationCode).map(booking => [booking.confirmationCode!, booking]));
  const groups = new Map<string, StoredTransaction[]>();
  for (const row of transactions) {
    // Un grupo por código Y fecha de pago: una estancia larga se paga en mensualidades y cada pago cae en su mes.
    const key = row.confirmationCode ? `${row.confirmationCode}|${row.payoutDate}` : `sin-codigo|${row.payoutDate}|${row.typeLabel}|${row.amount}|${row.listingName ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const used = new Set<string>();
  const reservations: IncomeReservation[] = [];
  for (const [key, rows] of groups) {
    const main = rows.find(row => row.kind === 'reservation') ?? rows[0];
    const sum = (kind: AirbnbKind) => rows.filter(row => row.kind === kind).reduce((total, row) => total + row.amount, 0);
    const mapped = main.listingName ? listingProperty.get(main.listingName) ?? null : null;
    // 1) código de confirmación (lo guarda el sync iCal); 2) casa del anuncio + mismas fechas.
    const booking = (main.confirmationCode ? byCode.get(main.confirmationCode) : undefined)
      ?? (mapped ? bookings.find(candidate => candidate.propertyId === mapped && candidate.startDate === main.startDate && candidate.endDate === main.endDate) : undefined);
    if (booking) used.add(booking.id);
    const payoutDate = rows.map(row => row.payoutDate).sort().at(-1)!;
    const status: IncomeStatus = payoutDate <= today ? 'paid' : main.startDate && main.startDate > today ? 'confirmed' : 'pending';
    reservations.push({
      key, status, confirmationCode: main.confirmationCode, guestName: main.guestName, listingName: main.listingName,
      propertyId: booking?.propertyId ?? mapped, bookingId: booking?.id ?? null,
      startDate: main.startDate, endDate: main.endDate, nights: main.nights, payoutDate,
      gross: rows.find(row => row.kind === 'reservation')?.grossEarnings ?? null,
      serviceFee: rows.find(row => row.kind === 'reservation')?.serviceFee ?? null,
      hostTax: sum('host_tax'), vatWithholding: sum('vat_withholding'), isrWithholding: sum('isr_withholding'), other: sum('other'),
      net: rows.reduce((total, row) => total + row.amount, 0), estimateSource: null,
    });
  }
  // Estimados: reservas de Airbnb (iCal) que siguen por venir o en curso y todavía no están en ningún CSV. Una reserva
  // del CSV sin ligar (anuncio sin casa, iCal sin código) con las mismas fechas cuenta como la misma: no se estima dos veces.
  // Una estancia del CSV SIN casa cubre como mucho una reserva (de cualquier casa); con casa, solo las de esa casa.
  const csvStays = reservations.filter(item => item.startDate && item.endDate);
  const absorbed = new Set<IncomeReservation>();
  for (const booking of bookings) {
    if (used.has(booking.id) || booking.endDate < estimateFrom) continue;
    const sameStay = (item: IncomeReservation) => item.startDate === booking.startDate && item.endDate === booking.endDate;
    if (csvStays.some(item => sameStay(item) && item.propertyId === booking.propertyId)) continue;
    const unassigned = csvStays.find(item => sameStay(item) && !item.propertyId && !absorbed.has(item));
    if (unassigned) { absorbed.add(unassigned); continue; }
    // La página es la referencia: lo capturado en la reserva y, lo que falte, de sus tarifas (base + temporadas + limpieza).
    const capturedRent = decimalToCents(booking.rentAmount), capturedCleaning = decimalToCents(booking.cleaningCost);
    const rent = capturedRent ?? booking.quotedRent ?? null, cleaning = capturedCleaning ?? booking.quotedCleaning ?? null;
    const source: EstimateSource | null = capturedRent != null || capturedCleaning != null ? 'booking'
      : rent != null || cleaning != null ? 'pageRates' : null;
    const gross = source ? (rent ?? 0) + (cleaning ?? 0) : null;
    const estimate = gross == null ? null : estimateBreakdown(gross, rates);
    reservations.push({
      key: `estimado|${booking.id}`, status: 'estimated', confirmationCode: booking.confirmationCode, guestName: null, listingName: null,
      propertyId: booking.propertyId, bookingId: booking.id, startDate: booking.startDate, endDate: booking.endDate,
      nights: Math.round((Date.parse(booking.endDate) - Date.parse(booking.startDate)) / 86_400_000), payoutDate: booking.endDate,
      gross, serviceFee: estimate?.serviceFee ?? null, hostTax: estimate?.hostTax ?? 0, vatWithholding: estimate?.vatWithholding ?? 0,
      isrWithholding: estimate?.isrWithholding ?? 0, other: 0, net: estimate?.net ?? null, estimateSource: source,
    });
  }
  reservations.sort((a, b) => a.payoutDate.localeCompare(b.payoutDate) || (a.startDate ?? '').localeCompare(b.startDate ?? ''));

  const months = new Map<string, IncomeMonth>();
  const totals = { paid: 0, pending: 0, estimated: 0, net: 0, gross: 0 };
  for (const reservation of reservations) {
    if (reservation.net == null) continue;
    const month = reservation.payoutDate.slice(0, 7);
    const entry = months.get(month) ?? { month, paid: 0, pending: 0, estimated: 0 };
    const bucket = reservation.status === 'paid' ? 'paid' : reservation.status === 'estimated' ? 'estimated' : 'pending';
    entry[bucket] += reservation.net; totals[bucket] += reservation.net; totals.net += reservation.net;
    totals.gross += reservation.gross ?? 0;
    months.set(month, entry);
  }
  return {
    reservations, months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)), totals,
    unmatched: reservations.filter(reservation => reservation.status !== 'estimated' && !reservation.propertyId).length,
  };
}

// ——— Sección «Airbnb» del reporte mensual (T-5742): aparte de las reservas de la página, por mes de pago ———
/** withholdings = retenciones de IVA e ISR + otros ajustes del CSV, para que bruto − comisión + impuestos + esto = neto. */
export type AirbnbMonthLine = IncomeReservation & { withholdings: number };
export type AirbnbMonth = {
  lines: AirbnbMonthLine[];
  totals: { count: number; gross: number; serviceFee: number; hostTax: number; withholdings: number; net: number; estimated: number; estimatedCount: number };
};
/** Reservas cuyo pago cae en el mes ('YYYY-MM'). El neto de los estimados va aparte (no es dinero confirmado). */
export function airbnbMonth(income: AirbnbIncome, month: string): AirbnbMonth {
  const lines = income.reservations.filter(item => item.payoutDate.slice(0, 7) === month)
    .map(item => ({ ...item, withholdings: item.vatWithholding + item.isrWithholding + item.other }));
  // count = reservas con CSV (las que suman al total); los estimados se cuentan y suman aparte.
  const totals = { count: 0, gross: 0, serviceFee: 0, hostTax: 0, withholdings: 0, net: 0, estimated: 0, estimatedCount: 0 };
  for (const line of lines) {
    if (line.status === 'estimated') { totals.estimated += line.net ?? 0; totals.estimatedCount += 1; continue; }
    totals.count += 1;
    totals.gross += line.gross ?? 0; totals.serviceFee += line.serviceFee ?? 0; totals.hostTax += line.hostTax;
    totals.withholdings += line.withholdings; totals.net += line.net ?? 0;
  }
  return { lines, totals };
}
