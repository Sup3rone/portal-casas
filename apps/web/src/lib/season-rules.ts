// T-6269 (V11 de la diseñadora): una tarifa de temporada = un nombre, una prioridad y dos precios aplicados a N rangos
// de fechas. En la base cada rango sigue siendo una fila de SeasonRate (así el motor de cotización, lib/stay-quote.ts,
// y todos sus consumidores no cambian); las filas de una misma tarifa comparten groupId. groupId null = fila suelta
// (temporadas anteriores a T-6269 o creadas desde la pestaña Tarifas de la propiedad): es su propia tarifa.
//
// Semántica de producción, la que manda (no la de la maqueta): el día final SÍ se cobra a precio de temporada
// (stay-quote compara today <= end) y el fin de semana es sábado y domingo.

export type SeasonRow = {
  id: string; groupId: string | null; propertyId: string; name: string;
  startDate: string; endDate: string; weekdayPrice: number; weekendPrice: number; priority: number;
};
export type SeasonRange = { start: string; end: string };
export type SeasonRule = {
  groupId: string; propertyId: string; name: string; priority: number;
  weekdayPrice: number; weekendPrice: number; ranges: (SeasonRange & { id: string })[];
};
export type SeasonInput = { name: string; priority: number; weekdayPrice: number; weekendPrice: number; ranges: SeasonRange[] };

export const MAX_RANGES = 24;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function validDate(value: string) {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Ambos extremos incluidos: [a.start, a.end] y [b.start, b.end] comparten al menos un día. */
export function rangesOverlap(a: SeasonRange, b: SeasonRange) {
  return a.start <= b.end && b.start <= a.end;
}

export const groupKey = (row: Pick<SeasonRow, 'id' | 'groupId'>) => row.groupId ?? row.id;

/** Filas → tarifas, cada una con sus rangos ordenados. Toma nombre/precios/prioridad de la primera fila del grupo. */
export function groupSeasons(rows: SeasonRow[]): SeasonRule[] {
  const rules = new Map<string, SeasonRule>();
  for (const row of [...rows].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const key = groupKey(row);
    const rule = rules.get(key) ?? { groupId: key, propertyId: row.propertyId, name: row.name, priority: row.priority,
      weekdayPrice: row.weekdayPrice, weekendPrice: row.weekendPrice, ranges: [] };
    rule.ranges.push({ id: row.id, start: row.startDate, end: row.endDate });
    rules.set(key, rule);
  }
  return [...rules.values()].sort((a, b) => a.ranges[0].start.localeCompare(b.ranges[0].start) || b.priority - a.priority);
}

export type SeasonError = 'tariffName' | 'tariffStart' | 'tariffEnd' | 'tariffRange' | 'tariffWeekday' | 'tariffWeekend'
  | 'tariffNoRanges' | 'tariffTooManyRanges' | 'tariffOverlapSelf' | 'tariffPriority' | 'tariffSamePriority';

/** Valida lo capturado, con las reglas de antes de T-6269: precios enteros MXN mayores que cero y fin posterior al inicio. */
export function validateSeason(input: SeasonInput): SeasonError | null {
  if (!input.name.trim()) return 'tariffName';
  if (!Number.isInteger(input.priority) || Math.abs(input.priority) > 1000) return 'tariffPriority';
  if (!input.ranges.length) return 'tariffNoRanges';
  if (input.ranges.length > MAX_RANGES) return 'tariffTooManyRanges';
  for (const range of input.ranges) {
    if (!validDate(range.start)) return 'tariffStart';
    if (!validDate(range.end)) return 'tariffEnd';
    if (range.end <= range.start) return 'tariffRange';
  }
  if (!Number.isInteger(input.weekdayPrice) || input.weekdayPrice <= 0) return 'tariffWeekday';
  if (!Number.isInteger(input.weekendPrice) || input.weekendPrice <= 0) return 'tariffWeekend';
  const sorted = [...input.ranges].sort((a, b) => a.start.localeCompare(b.start));
  for (let i = 1; i < sorted.length; i++) if (rangesOverlap(sorted[i - 1], sorted[i])) return 'tariffOverlapSelf';
  return null;
}

/**
 * Choques con las OTRAS tarifas de la misma casa. Misma prioridad y algún día en común: error (no se sabría cuál
 * gana). Prioridad distinta: se permite y se avisa con el nombre de la que pierde o gana.
 */
export function seasonConflicts(input: Pick<SeasonInput, 'priority' | 'ranges'>, others: SeasonRule[]) {
  const overlapping = others.filter(rule => rule.ranges.some(range => input.ranges.some(own => rangesOverlap(own, range))));
  const tie = overlapping.find(rule => rule.priority === input.priority);
  return { error: tie ? 'tariffSamePriority' as const : null, tie: tie?.name ?? null, overlaps: overlapping.map(rule => rule.name) };
}

/** Lee la forma: name, priority, weekdayPrice, weekendPrice y pares startDate/endDate repetidos (uno por rango). */
export function seasonFromForm(form: FormData): SeasonInput {
  const starts = form.getAll('startDate').map(String), ends = form.getAll('endDate').map(String);
  const ranges = starts.map((start, index) => ({ start: start.trim(), end: String(ends[index] ?? '').trim() }))
    .filter(range => range.start || range.end);
  const integer = (key: string) => {
    const raw = String(form.get(key) ?? '').trim();
    return raw === '' ? NaN : Number(raw);
  };
  const priority = String(form.get('priority') ?? '').trim();
  return { name: String(form.get('name') ?? '').trim().slice(0, 120), priority: priority === '' ? 0 : Number(priority),
    weekdayPrice: integer('weekdayPrice'), weekendPrice: integer('weekendPrice'), ranges };
}
