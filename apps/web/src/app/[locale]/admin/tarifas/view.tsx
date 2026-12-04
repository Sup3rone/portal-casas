import { db, properties, seasonRates } from '@portal/db';
import { asc } from 'drizzle-orm';
import { managedProperties, managedResource, requirePropertyManager } from '@/lib/property-access';
import { AddTarifaForm, DeleteTarifaButton } from './components';
import { getTranslations } from 'next-intl/server';

// T-5704: contenido compartido de tarifas (lista de nodos). basePath = desde dónde se abre (/admin/tarifas o
// /panel/tarifas) para volver ahí. Se llama como función para que los permisos se revisen antes de pintar.
export async function tarifasContent(searchParams: Promise<{ error?: string }> | undefined, basePath: '/admin/tarifas' | '/panel/tarifas') {
  const manager = await requirePropertyManager();
  const errors = await getTranslations('panel');
  const error = (await searchParams)?.error;
  const errorKey = error && ['tariffProperty', 'tariffName', 'tariffStart', 'tariffEnd', 'tariffRange', 'tariffWeekday', 'tariffWeekend'].includes(error) ? error : error ? 'validation' : null;
  const propiedades = await db.select().from(properties).where(managedProperties(manager)).orderBy(asc(properties.slug));
  const tarifas = await db.select().from(seasonRates).where(managedResource(seasonRates.propertyId, manager)).orderBy(asc(seasonRates.propertyId), asc(seasonRates.startDate));

  return [
      <h1 key="title" className="mb-8 text-3xl font-bold">Tarifas por temporada</h1>,
      errorKey && <p key="error" role="alert">{errors(errorKey)}</p>,
      <AddTarifaForm key="form" propiedades={propiedades.map(p => ({ id: p.id, slug: p.slug }))} basePath={basePath} />,
      <div key="list" className="mt-8 space-y-4">
        {tarifas.length === 0 && <p className="text-gray-500 dark:text-gray-400">Todavía no hay tarifas de temporada.</p>}
        {tarifas.map((t) => (
          <article key={t.id} className="flex items-center justify-between rounded-2xl bg-white dark:bg-gray-900 p-6 shadow-sm border dark:border-gray-700">
            <div>
              <h2 className="font-semibold text-lg">
                {t.name} <span className="text-sm text-gray-400 dark:text-gray-300">· {propiedades.find(p => p.id === t.propertyId)?.slug ?? '?'}</span>
              </h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                📅 {t.startDate} → {t.endDate} · Prioridad {t.priority}
              </p>
              <p className="text-sm font-medium text-[var(--brand-brown)] dark:text-[var(--brand-brown-light)]">
                ${t.weekdayPrice.toLocaleString('es-MX')} entre semana · ${t.weekendPrice.toLocaleString('es-MX')} fin de semana
              </p>
            </div>
            <DeleteTarifaButton id={t.id} basePath={basePath} />
          </article>
        ))}
      </div>,
  ];
}
