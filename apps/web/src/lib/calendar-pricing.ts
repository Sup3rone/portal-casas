import 'server-only';
// T-6269 (V10 de la diseñadora): precio por noche en el calendario mensual del panel. Mismas tarifas y la MISMA regla
// que la cotización (lib/stay-quote.ts: base entre semana/fin de semana + temporadas por prioridad): aquí solo se leen
// las de las casas que gestiona quien mira. Renta anual: sin precio por noche (null). Sin descuentos: el portal no tiene
// promociones; si llegan, se aplican en stay-quote y el calendario las hereda.
import { db, properties, seasonRates } from '@portal/db';
import { inArray } from 'drizzle-orm';
import { managedProperties, type PropertyManager } from './property-access';
import type { StayPricing } from './stay-quote';

export type CalendarPricing = Record<string, Pick<StayPricing, 'base' | 'seasons'> | null>;

export async function calendarPricing(manager: PropertyManager): Promise<CalendarPricing> {
  const rows = await db.select({ id: properties.id, rentalType: properties.rentalType, weekday: properties.baseWeekdayPrice, weekend: properties.baseWeekendPrice })
    .from(properties).where(managedProperties(manager));
  const nightly = rows.filter(row => row.rentalType !== 'anual');
  const seasons = nightly.length ? await db.select({ propertyId: seasonRates.propertyId, name: seasonRates.name, start: seasonRates.startDate, end: seasonRates.endDate,
    weekday: seasonRates.weekdayPrice, weekend: seasonRates.weekendPrice, priority: seasonRates.priority })
    .from(seasonRates).where(inArray(seasonRates.propertyId, nightly.map(row => row.id))) : [];
  return Object.fromEntries(rows.map(row => [row.id, row.rentalType === 'anual' ? null : {
    base: { weekday: row.weekday, weekend: row.weekend },
    seasons: seasons.filter(season => season.propertyId === row.id).map(season => ({ name: season.name, start: season.start, end: season.end, weekday: season.weekday, weekend: season.weekend, priority: season.priority })),
  }]));
}
