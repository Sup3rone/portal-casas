import { addTarifa, deleteTarifa } from './actions';

type BasePath = '/admin/tarifas' | '/panel/tarifas';
// T-5704: basePath dice a la acción a qué página volver (panel o admin).
export function AddTarifaForm({ propiedades, basePath }: { propiedades: { id: string; slug: string }[]; basePath: BasePath }) {
  return (
    <form action={addTarifa} className="grid grid-cols-2 gap-3 rounded-2xl bg-white dark:bg-gray-900 p-6 shadow-sm border md:grid-cols-3 dark:border-gray-700">
      <input type="hidden" name="returnTo" value={basePath} />
      <select name="propertyId" required className="col-span-2 rounded-lg border p-2 md:col-span-1 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
        {propiedades.map(p => <option key={p.id} value={p.id}>{p.slug}</option>)}
      </select>
      <input name="name" placeholder="Nombre (ej: Navidad)" required className="rounded-lg border p-2 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100" />
      <input name="priority" type="number" defaultValue={0} placeholder="Prioridad" className="rounded-lg border p-2 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100" />
      <input name="startDate" type="date" required className="rounded-lg border p-2 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100" />
      <input name="endDate" type="date" required className="rounded-lg border p-2 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100" />
      <input name="weekdayPrice" type="number" placeholder="$ entre semana" required className="rounded-lg border p-2 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100" />
      <input name="weekendPrice" type="number" placeholder="$ finde" required className="rounded-lg border p-2 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100" />
      <button className="col-span-2 rounded-lg bg-[var(--brand-brown)] py-2 font-bold text-white dark:text-gray-100 hover:bg-[var(--brand-brown-strong)] md:col-span-3">
        ➕ Agregar tarifa
      </button>
    </form>
  );
}

export function DeleteTarifaButton({ id, basePath }: { id: string; basePath: BasePath }) {
  return (
    <form action={deleteTarifa}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="returnTo" value={basePath} />
      <button className="rounded-lg bg-red-50 dark:bg-red-950 px-4 py-2 text-sm font-bold text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50">Eliminar</button>
    </form>
  );
}
