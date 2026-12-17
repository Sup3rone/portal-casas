import { db, properties, seasonRates } from '@portal/db';
import { asc, eq } from 'drizzle-orm';
import { managedProperties, requirePropertyManager } from '@/lib/property-access';
import { groupSeasons, seasonConflicts } from '@/lib/season-rules';
import { DeleteTarifaButton, FixedRateForm, PropertyPicker, SeasonRuleForm, type TariffLabels } from './components';
import { getLocale, getTranslations } from 'next-intl/server';

export type TarifasSearch = { error?: string; propiedad?: string; editar?: string };
const ERRORS = ['tariffProperty', 'tariffName', 'tariffStart', 'tariffEnd', 'tariffRange', 'tariffWeekday', 'tariffWeekend',
  'tariffNoRanges', 'tariffTooManyRanges', 'tariffOverlapSelf', 'tariffPriority', 'tariffSamePriority'];

// T-5704: contenido compartido de tarifas (lista de nodos). basePath = desde dónde se abre (/admin/tarifas o
// /panel/tarifas) para volver ahí. Se llama como función para que los permisos se revisen antes de pintar.
// T-6269 (V11 de la diseñadora): una casa a la vez (selector arriba), primero la tarifa fija (precios base de la casa)
// y después las tarifas de temporada, cada una con todos sus rangos.
export async function tarifasContent(searchParams: Promise<TarifasSearch> | undefined, basePath: '/admin/tarifas' | '/panel/tarifas') {
  const manager = await requirePropertyManager();
  const errors = await getTranslations('panel');
  const t = await getTranslations('tariffs');
  const locale = await getLocale();
  const params = (await searchParams) ?? {};
  const errorKey = params.error && ERRORS.includes(params.error) ? params.error : params.error ? 'validation' : null;
  const propiedades = await db.select({ id: properties.id, slug: properties.slug, title: properties.titleEs,
    weekday: properties.baseWeekdayPrice, weekend: properties.baseWeekendPrice })
    .from(properties).where(managedProperties(manager)).orderBy(asc(properties.slug));
  // Una casa ajena o inexistente en la URL no se muestra: se cae a la primera propia.
  const selected = propiedades.find(p => p.id === params.propiedad) ?? propiedades[0];
  const rules = selected ? groupSeasons(await db.select().from(seasonRates)
    .where(eq(seasonRates.propertyId, selected.id)).orderBy(asc(seasonRates.startDate))) : [];
  const editing = rules.find(rule => rule.groupId === params.editar) ?? null;
  // Mismo mapeo de idioma que formatMoney (booking-breakdown): pesos con $ y coma de miles en español.
  const money = (value: number) => new Intl.NumberFormat(locale === 'en' ? 'en-GB' : locale === 'fr' ? 'fr-FR' : 'es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(value);
  const day = (value: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
  const labels = Object.fromEntries((['property', 'choose', 'weekday', 'weekend', 'weekendHint', 'saveFixed', 'newSeason', 'editSeason', 'name',
    'namePlaceholder', 'priority', 'ranges', 'rangesHint', 'addRange', 'removeRange', 'from', 'to', 'rulesNote', 'add', 'save', 'cancel', 'delete',
    'confirmDelete', 'rangeLabel'] as const).map(key => [key, String(t.raw(key))])) as TariffLabels;
  const card = 'rounded-2xl border bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900 md:p-6';

  return [
    <h1 key="title" className="mb-6 text-3xl font-bold">{t('title')}</h1>,
    errorKey && <p key="error" role="alert" className="mb-4 font-medium">{errors(errorKey)}</p>,
    !selected ? <p key="none">{t('noProperties')}</p> : <div key="content" className="space-y-8">
      <PropertyPicker action={`/${locale}${basePath}`} labels={labels} selected={selected.id} propiedades={propiedades.map(p => ({ id: p.id, label: p.title || p.slug }))} />
      <section aria-labelledby="fixed-rate" className={card}>
        <h2 id="fixed-rate" className="text-2xl font-semibold">{t('fixedTitle')}</h2>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{t('fixedIntro')}</p>
        <FixedRateForm key={selected.id} basePath={basePath} propertyId={selected.id} weekday={selected.weekday} weekend={selected.weekend} labels={labels} />
      </section>
      <section aria-labelledby="season-rates" className="space-y-4">
        <div>
          <h2 id="season-rates" className="text-2xl font-semibold">{t('seasonsTitle')}</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{t('seasonsIntro')}</p>
        </div>
        <SeasonRuleForm key={`${selected.id}:${editing?.groupId ?? 'new'}`} basePath={basePath} locale={locale} labels={labels} propertyId={selected.id}
          rule={editing && { groupId: editing.groupId, name: editing.name, priority: editing.priority, weekdayPrice: editing.weekdayPrice,
            weekendPrice: editing.weekendPrice, ranges: editing.ranges.map(({ start, end }) => ({ start, end })) }} />
        <div className="space-y-3">
          {!rules.length && <p className="text-gray-600 dark:text-gray-300">{t('empty')}</p>}
          {rules.map(rule => {
            const crosses = seasonConflicts(rule, rules.filter(other => other.groupId !== rule.groupId)).overlaps;
            return <article key={rule.groupId} data-season={rule.groupId} className={`${card} flex flex-col gap-4 md:flex-row md:items-start md:justify-between`}>
              <div className="min-w-0 space-y-1">
                <h3 className="text-lg font-semibold">{rule.name}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-300">{t('priorityLabel', { priority: rule.priority })} · {t('rangeCount', { count: rule.ranges.length })}</p>
                <p className="text-sm font-medium text-[var(--brand-brown)] dark:text-[var(--brand-brown-light)]">
                  {t('prices', { weekday: money(rule.weekdayPrice), weekend: money(rule.weekendPrice) })}
                </p>
                <ul className="flex flex-wrap gap-2 pt-1 text-sm">
                  {rule.ranges.map(range => <li key={range.id} className="rounded-full border px-3 py-1 dark:border-gray-600">{day(range.start)} – {day(range.end)}</li>)}
                </ul>
                {crosses.length > 0 && <p className="pt-1 text-sm">{t('overlap', { names: crosses.join(', ') })}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                <a href={`/${locale}${basePath}?propiedad=${encodeURIComponent(selected.id)}&editar=${encodeURIComponent(rule.groupId)}#season-form`}
                  className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-medium dark:border-gray-600">{t('edit')}</a>
                <DeleteTarifaButton id={rule.groupId} name={rule.name} basePath={basePath} labels={labels} />
              </div>
            </article>;
          })}
        </div>
      </section>
    </div>,
  ];
}
