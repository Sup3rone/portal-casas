import type { properties } from '@portal/db';
import { isDestinationValue } from './destinations';
import { propertySectionLabels, type SectionTitles, type PropertySectionKey } from './property-presentation';
import { moduleNames, emptySectionModules, validSectionOrder, type SectionModules } from './section-modules';

export class PanelValidationError extends Error {}
export function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PanelValidationError('validation');
  return value as Record<string, unknown>;
}
export function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new PanelValidationError('validation');
  return value.trim();
}
export function number(value: unknown, minimum = 0, integer = false, nullable = false): number | null {
  if (nullable && value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum ||
      (integer && (!Number.isInteger(value) || value > 2147483647))) throw new PanelValidationError('validation');
  return value;
}
export function dateRange(body: Record<string, unknown>) {
  const startDate = text(body.startDate), endDate = text(body.endDate);
  for (const date of [startDate, endDate]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date) throw new PanelValidationError('validation');
  }
  if (endDate <= startDate) throw new PanelValidationError('validation');
  return { startDate, endDate };
}
const texts = ['titleEs', 'titleEn', 'titleFr', 'descEs', 'descEn', 'descFr', 'address', 'city'] as const;
const translatedTexts = new Set<string>(['titleEn', 'titleFr', 'descEn', 'descFr']);
function optionalText(value: unknown) {
  if (typeof value !== 'string') throw new PanelValidationError('validation');
  return value.trim();
}
const integers = ['maxGuests', 'bedrooms'] as const;
const prices = ['baseWeekdayPrice', 'baseWeekendPrice', 'cleaningPrice'] as const;
const backgroundFields = ['sectionBgInicio', 'sectionBgMapa', 'sectionBgReserva'] as const;
const allowed = new Set<string>([...texts, ...integers, ...prices, ...backgroundFields, 'bathrooms', 'lat', 'lng', 'published', 'rentalType', 'contactName', 'contactEmail', 'whatsapp', 'cleaningWhatsapp', 'state', 'destinationCity', 'sectionTitles', 'sectionsEnabled', 'sectionsOrder']);
export function propertyInput(value: unknown, creating = false) {
  const body = objectBody(value);
  if (!Object.keys(body).length || Object.keys(body).some(key => !allowed.has(key))) throw new PanelValidationError('validation');
  const changes: Partial<typeof properties.$inferInsert> = {};
  if ('sectionsOrder' in body) {
    if (!validSectionOrder(body.sectionsOrder)) throw new PanelValidationError('invalidSectionsOrder');
    changes.sectionsOrder = body.sectionsOrder;
  }
  if ('sectionsEnabled' in body || creating) {
    const value = 'sectionsEnabled' in body ? objectBody(body.sectionsEnabled) : emptySectionModules();
    if (Object.entries(value).some(([name, enabled]) => !moduleNames.includes(name as typeof moduleNames[number]) || typeof enabled !== 'boolean' || name === 'reserva' && !enabled)) throw new PanelValidationError('validation');
    changes.sectionsEnabled = { ...(creating ? emptySectionModules() : {}), ...value as SectionModules, reserva: true };
  }
  if ('sectionTitles' in body) {
    const config = body.sectionTitles === null ? {} : objectBody(body.sectionTitles);
    if (Object.keys(config).some(key => !['titles', 'heroVideoUrl'].includes(key))) throw new PanelValidationError('invalidSectionTitles');
    let heroVideoUrl: string | null = null;
    if (config.heroVideoUrl !== undefined && config.heroVideoUrl !== null && config.heroVideoUrl !== '') {
      heroVideoUrl = text(config.heroVideoUrl);
      try { const url = new URL(heroVideoUrl); if (heroVideoUrl.length > 2048 || url.protocol !== 'https:' || url.username || url.password) throw new Error(); }
      catch { throw new PanelValidationError('invalidHeroVideo'); }
    }
    const titles = config.titles === undefined ? {} : objectBody(config.titles);
    const valid: SectionTitles = {};
    for (const [key, raw] of Object.entries(titles)) {
      if (!Object.hasOwn(propertySectionLabels, key)) throw new PanelValidationError('invalidSectionTitles');
      const row = objectBody(raw);
      if (Object.keys(row).some(language => !['es', 'en', 'fr'].includes(language))) throw new PanelValidationError('invalidSectionTitles');
      const values = ['es', 'en', 'fr'].map(language => typeof row[language] === 'string' ? row[language].trim() : null);
      if (values.every(value => value === '')) continue;
      if (values.some(value => !value || value.length > 150)) throw new PanelValidationError('invalidSectionTitles');
      valid[key as PropertySectionKey] = { es: values[0]!, en: values[1]!, fr: values[2]! };
    }
    changes.sectionTitles = Object.keys(valid).length || heroVideoUrl ? { titles: valid, heroVideoUrl } : null;
  }
  if ('state' in body || 'destinationCity' in body || creating) {
    const state = body.state === '' || body.state === null ? null : body.state;
    const destinationCity = body.destinationCity === '' || body.destinationCity === null ? null : body.destinationCity;
    const omitted = creating && !('state' in body) && !('destinationCity' in body);
    if (!omitted && !(state === null && destinationCity === null) && !isDestinationValue({ state, destinationCity })) throw new PanelValidationError('invalidDestination');
    changes.state = omitted ? null : state as string | null;
    changes.destinationCity = omitted ? null : destinationCity as string | null;
  }
  for (const key of backgroundFields) {
    if (!(key in body)) continue;
    if (body[key] === null) { changes[key] = null; continue; }
    const url = text(body[key]);
    if (creating || url.length > 2048) throw new PanelValidationError('validation');
    const local = url.startsWith('/') && !url.startsWith('//') && !url.includes('\\');
    if (!local) {
      try { if (new URL(url).protocol !== 'https:') throw new Error(); }
      catch { throw new PanelValidationError('validation'); }
    }
    changes[key] = url;
  }
  if ('rentalType' in body || creating) {
    const rentalType = body.rentalType === undefined ? 'nocturna' : body.rentalType;
    if (rentalType !== 'nocturna' && rentalType !== 'anual' && rentalType !== 'ambas') throw new PanelValidationError('validation');
    changes.rentalType = rentalType;
  }
  if ('contactEmail' in body) {
    if (body.contactEmail !== null && typeof body.contactEmail !== 'string') throw new PanelValidationError('invalidContactEmail');
    const value = typeof body.contactEmail === 'string' ? body.contactEmail.trim() || null : null;
    if (value !== null && (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) throw new PanelValidationError('invalidContactEmail');
    changes.contactEmail = value;
  }
  for (const key of ['contactName', 'whatsapp', 'cleaningWhatsapp'] as const) {
    if (!(key in body)) continue;
    if (body[key] !== null && typeof body[key] !== 'string') throw new PanelValidationError('validation');
    const value = typeof body[key] === 'string' ? body[key].trim() || null : null;
    if (value !== null && (key === 'contactName' ? value.length > 100 : !/^[0-9]{8,15}$/.test(value))) throw new PanelValidationError('validation');
    changes[key] = value;
  }
  // T-5072: en/fr pueden llegar vacíos; al guardar se traducen solos desde el español (auto-translation.ts).
  for (const key of texts) if (key !== 'city' && (key in body || creating)) changes[key] = translatedTexts.has(key) ? optionalText(body[key] ?? '') : text(body[key]);
  if ('city' in body) {
    if (typeof body.city !== 'string') throw new PanelValidationError('validation');
    changes.city = body.city.trim();
  } else if (creating) changes.city = ''; // Compatibilidad con NOT NULL legacy; sin pedir texto libre.
  for (const key of integers) if (key in body || creating) changes[key] = number(body[key], key === 'maxGuests' ? 1 : 0, true)!;
  for (const key of prices) if (key in body) changes[key] = number(body[key], 0, true, true);
  for (const key of ['bathrooms', 'lat', 'lng'] as const) {
    if (key in body || (creating && key === 'bathrooms')) {
      const value = number(body[key], key === 'bathrooms' ? 0 : -180, false, key !== 'bathrooms');
      if (value !== null && (key === 'lat' && Math.abs(value) > 90 || key === 'lng' && Math.abs(value) > 180)) throw new PanelValidationError('validation');
      changes[key] = value!;
    }
  }
  if ('published' in body) {
    if (typeof body.published !== 'boolean' || creating && body.published) throw new PanelValidationError('validation');
    changes.published = body.published;
  }
  return changes;
}

export function resourceInput(resource: string, body: Record<string, unknown>) {
  const fields: Record<string, string[]> = {
    rates: ['name', 'startDate', 'endDate', 'weekdayPrice', 'weekendPrice', 'priority'],
    blocks: ['startDate', 'endDate'], media: ['url', 'category', 'order'],
  };
  if (!Object.hasOwn(fields, resource) || Object.keys(body).some(key => !fields[resource].includes(key))) throw new PanelValidationError('validation');
  if (resource === 'rates') {
    if (typeof body.priority === 'number' && body.priority > 1000) throw new PanelValidationError('validation');
    return {
      ...dateRange(body), name: text(body.name),
      // T-6269: mismas reglas que lib/season-rules.ts (precio > 0: un 0 regalaba noches; prioridad dentro de ±1000).
      weekdayPrice: number(body.weekdayPrice, 1, true)!, weekendPrice: number(body.weekendPrice, 1, true)!,
      priority: number(body.priority ?? 0, -1000, true)!,
    };
  }
  if (resource === 'blocks') return dateRange(body);
  if (resource === 'media') {
    const url = text(body.url);
    const local = url.startsWith('/') && !url.startsWith('//') && !url.includes('\\');
    if (!local) {
      try { if (new URL(url).protocol !== 'https:') throw new Error(); }
      catch { throw new PanelValidationError('validation'); }
    }
    if (!['principal', 'habitaciones', 'amenidades', 'lugar'].includes(String(body.category))) throw new PanelValidationError('validation');
    return { url, category: text(body.category), order: number(body.order ?? 0, 0, true)!, type: 'PHOTO' as const };
  }
  throw new PanelValidationError('validation');
}
