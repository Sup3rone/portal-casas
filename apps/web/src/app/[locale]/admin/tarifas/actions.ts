'use server';

import { db, properties, seasonRates } from '@portal/db';
import { and, eq, or } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { randomUUID } from 'crypto';
import { getLocale } from 'next-intl/server';
import { AccessError, managedProperties, managedResource, requirePropertyManager } from '@/lib/property-access';
import { groupKey, groupSeasons, seasonConflicts, seasonFromForm, validateSeason } from '@/lib/season-rules';

// T-5704: la página de tarifas vive en /admin/tarifas y dentro del panel (/panel/tarifas); se vuelve a la de origen.
// Solo esas dos rutas (nunca una URL arbitraria del formulario).
function returnPath(formData: FormData) {
  return formData.get('returnTo') === '/panel/tarifas' ? '/panel/tarifas' : '/admin/tarifas';
}

const MAX_PRICE = 2_147_483_647; // integer de PostgreSQL

/**
 * T-6269 (V11): crea o edita UNA tarifa de temporada con uno o más rangos (pares startDate/endDate repetidos). Con
 * groupId edita esa tarifa: sus rangos se reemplazan en una sola transacción (db.batch). Misma prioridad que otra
 * tarifa de la casa con días en común: se rechaza. Prioridad distinta: se guarda y la página avisa del cruce.
 */
export async function addTarifa(formData: FormData) {
  const manager = await requirePropertyManager();
  const locale = await getLocale();
  const back = returnPath(formData);
  const propertyId = String(formData.get('propertyId') ?? '');
  const editing = String(formData.get('groupId') ?? '').trim();
  const input = seasonFromForm(formData);
  const fail = (error: string) => redirect(`/${locale}${back}?error=${error}${propertyId ? `&propiedad=${encodeURIComponent(propertyId)}` : ''}${editing ? `&editar=${encodeURIComponent(editing)}` : ''}`);

  if (!propertyId) fail('tariffProperty');
  const fieldError = validateSeason(input)
    ?? (input.weekdayPrice > MAX_PRICE ? 'tariffWeekday' : input.weekendPrice > MAX_PRICE ? 'tariffWeekend' : null);
  if (fieldError) fail(fieldError);

  const [property] = await db.select({ id: properties.id }).from(properties)
    .where(and(eq(properties.id, propertyId), managedProperties(manager))).limit(1);
  if (!property) throw new AccessError(404);

  const rows = await db.select().from(seasonRates).where(eq(seasonRates.propertyId, property.id));
  if (editing && !rows.some(row => groupKey(row) === editing)) throw new AccessError(404);
  const others = groupSeasons(rows).filter(rule => rule.groupId !== editing);
  if (seasonConflicts(input, others).error) fail('tariffSamePriority');

  const groupId = editing || randomUUID();
  const values = input.ranges.map(range => ({ id: randomUUID(), groupId, propertyId: property.id, name: input.name,
    startDate: range.start, endDate: range.end, weekdayPrice: input.weekdayPrice, weekendPrice: input.weekendPrice, priority: input.priority }));
  const insert = db.insert(seasonRates).values(values);
  if (editing) {
    await db.batch([
      db.delete(seasonRates).where(and(eq(seasonRates.propertyId, property.id), or(eq(seasonRates.id, editing), eq(seasonRates.groupId, editing)))),
      insert,
    ]);
  } else await insert;
  revalidatePath(`/${locale}${back}`);
}

/** Elimina la tarifa completa (todos sus rangos). id = id de cualquiera de sus filas o su groupId. */
export async function deleteTarifa(formData: FormData) {
  const manager = await requirePropertyManager();
  const id = String(formData.get('id') ?? '');
  if (!id) return;
  const [row] = await db.select({ id: seasonRates.id, groupId: seasonRates.groupId, propertyId: seasonRates.propertyId }).from(seasonRates)
    .where(and(or(eq(seasonRates.id, id), eq(seasonRates.groupId, id)), managedResource(seasonRates.propertyId, manager))).limit(1);
  if (!row) throw new AccessError(404);
  const key = groupKey(row);
  await db.delete(seasonRates).where(and(eq(seasonRates.propertyId, row.propertyId), or(eq(seasonRates.id, key), eq(seasonRates.groupId, key))));
  revalidatePath(`/${await getLocale()}${returnPath(formData)}`);
}

/**
 * T-6269 (V11): «Tarifa fija» = los precios base de la casa (Property.baseWeekdayPrice/baseWeekendPrice), los mismos
 * que edita la ficha de la propiedad: no es una temporada. Vacío = sin precio, como en la ficha.
 */
export async function saveBasePrices(formData: FormData) {
  const manager = await requirePropertyManager();
  const locale = await getLocale();
  const back = returnPath(formData);
  const propertyId = String(formData.get('propertyId') ?? '');
  const price = (key: string) => {
    const raw = String(formData.get(key) ?? '').trim();
    if (raw === '') return null;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0 && value <= MAX_PRICE ? value : undefined;
  };
  const weekday = price('baseWeekdayPrice'), weekend = price('baseWeekendPrice');
  const error = !propertyId ? 'tariffProperty' : weekday === undefined ? 'tariffWeekday' : weekend === undefined ? 'tariffWeekend' : null;
  if (error) redirect(`/${locale}${back}?error=${error}${propertyId ? `&propiedad=${encodeURIComponent(propertyId)}` : ''}`);
  const updated = await db.update(properties).set({ baseWeekdayPrice: weekday ?? null, baseWeekendPrice: weekend ?? null })
    .where(and(eq(properties.id, propertyId), managedProperties(manager))).returning({ id: properties.id });
  if (!updated.length) throw new AccessError(404);
  revalidatePath(`/${locale}${back}`);
}
