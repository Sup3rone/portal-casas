'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { addTarifa, deleteTarifa, saveBasePrices } from './actions';

// T-5704: basePath dice a la acción a qué página volver (panel o admin).
// T-6269 (V11): los textos llegan ya traducidos desde el servidor (labels) para no depender del proveedor de next-intl.
type BasePath = '/admin/tarifas' | '/panel/tarifas';
export type TariffLabels = Record<'property' | 'choose' | 'weekday' | 'weekend' | 'weekendHint' | 'saveFixed' | 'newSeason' | 'editSeason'
  | 'name' | 'namePlaceholder' | 'priority' | 'ranges' | 'rangesHint' | 'addRange' | 'removeRange' | 'from' | 'to' | 'rulesNote'
  | 'add' | 'save' | 'cancel' | 'delete' | 'confirmDelete' | 'rangeLabel', string>;
type Range = { key: number; start: string; end: string };
export type EditableRule = { groupId: string; name: string; priority: number; weekdayPrice: number; weekendPrice: number; ranges: { start: string; end: string }[] };

const field = 'min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
const label = 'block space-y-1 text-sm font-semibold';
const primary = 'min-h-11 rounded-full bg-[var(--brand-brown)] px-5 py-2 font-bold text-white hover:bg-[var(--brand-brown-strong)] disabled:opacity-50 dark:text-gray-100';
const secondary = 'min-h-11 rounded-full border px-4 py-2 text-sm font-semibold dark:border-gray-600';

export function PropertyPicker({ action, selected, propiedades, labels }: { action: string; selected: string; propiedades: { id: string; label: string }[]; labels: Pick<TariffLabels, 'property' | 'choose'> }) {
  return <form method="get" action={action} className="flex flex-wrap items-end gap-3">
    <label className={`${label} min-w-0 flex-1 md:max-w-md`}>
      <span>{labels.property}</span>
      <select name="propiedad" defaultValue={selected} className={field} onChange={event => event.currentTarget.form?.requestSubmit()}>
        {propiedades.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
    <button className={secondary}>{labels.choose}</button>
  </form>;
}

export function FixedRateForm({ basePath, propertyId, weekday, weekend, labels }: { basePath: BasePath; propertyId: string; weekday: number | null; weekend: number | null; labels: TariffLabels }) {
  const [busy, setBusy] = useState(false);
  return <form action={async data => { setBusy(true); try { await saveBasePrices(data); } finally { setBusy(false); } }} className="mt-4 space-y-3">
    <input type="hidden" name="returnTo" value={basePath} />
    <input type="hidden" name="propertyId" value={propertyId} />
    <div className="grid gap-3 md:grid-cols-2">
      <label className={label}><span>{labels.weekday}</span>
        <input name="baseWeekdayPrice" type="number" inputMode="numeric" min={0} step={1} defaultValue={weekday ?? ''} className={field} /></label>
      <label className={label}><span>{labels.weekend}</span>
        <input name="baseWeekendPrice" type="number" inputMode="numeric" min={0} step={1} defaultValue={weekend ?? ''} className={field} /></label>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-gray-600 dark:text-gray-300">{labels.weekendHint}</p>
      <button disabled={busy} className={primary}>{labels.saveFixed}</button>
    </div>
  </form>;
}

let nextKey = 1;
const blank = (): Range => ({ key: nextKey++, start: '', end: '' });

export function SeasonRuleForm({ basePath, locale, propertyId, rule, labels }: { basePath: BasePath; locale: string; propertyId: string; rule: EditableRule | null; labels: TariffLabels }) {
  const router = useRouter();
  const [ranges, setRanges] = useState<Range[]>(() => rule?.ranges.length ? rule.ranges.map(range => ({ key: nextKey++, ...range })) : [blank()]);
  const [busy, setBusy] = useState(false);
  const home = `/${locale}${basePath}?propiedad=${encodeURIComponent(propertyId)}`;
  const set = (key: number, change: Partial<Range>) => setRanges(list => list.map(range => range.key === key ? { ...range, ...change } : range));
  async function save(data: FormData) {
    setBusy(true);
    try { await addTarifa(data); router.replace(home); } finally { setBusy(false); }
  }
  return <form id="season-form" action={save} className="space-y-4 rounded-2xl border bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900 md:p-6">
    <h3 className="text-xl font-semibold">{rule ? labels.editSeason : labels.newSeason}</h3>
    <input type="hidden" name="returnTo" value={basePath} />
    <input type="hidden" name="propertyId" value={propertyId} />
    {rule && <input type="hidden" name="groupId" value={rule.groupId} />}
    <div className="grid gap-3 md:grid-cols-2">
      <label className={label}><span>{labels.name}</span>
        <input name="name" required maxLength={120} defaultValue={rule?.name} placeholder={labels.namePlaceholder} className={field} /></label>
      <label className={label}><span>{labels.priority}</span>
        <input name="priority" type="number" step={1} defaultValue={rule?.priority ?? 0} className={field} /></label>
      <label className={label}><span>{labels.weekday}</span>
        <input name="weekdayPrice" type="number" inputMode="numeric" min={1} step={1} required defaultValue={rule?.weekdayPrice} className={field} /></label>
      <label className={label}><span>{labels.weekend}</span>
        <input name="weekendPrice" type="number" inputMode="numeric" min={1} step={1} required defaultValue={rule?.weekendPrice} className={field} /></label>
    </div>
    <fieldset className="space-y-3 border-t pt-4 dark:border-gray-700">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><legend className="text-lg font-semibold">{labels.ranges}</legend>
          <p className="text-sm text-gray-600 dark:text-gray-300">{labels.rangesHint}</p></div>
        <button type="button" className={secondary} disabled={ranges.length >= 24} onClick={() => setRanges(list => [...list, blank()])}>+ {labels.addRange}</button>
      </div>
      <ol className="space-y-3">
        {ranges.map((range, index) => <li key={range.key} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" aria-label={labels.rangeLabel.replace('{number}', String(index + 1))}>
          <label className={label}><span>{labels.from}</span>
            <input name="startDate" type="date" required value={range.start} onChange={event => set(range.key, { start: event.target.value })} className={field} /></label>
          <label className={label}><span>{labels.to}</span>
            <input name="endDate" type="date" required min={range.start || undefined} value={range.end} onChange={event => set(range.key, { end: event.target.value })} className={field} /></label>
          <button type="button" className={secondary} disabled={ranges.length === 1}
            aria-label={`${labels.removeRange} · ${labels.rangeLabel.replace('{number}', String(index + 1))}`}
            onClick={() => setRanges(list => list.filter(item => item.key !== range.key))}>{labels.removeRange}</button>
        </li>)}
      </ol>
      <p className="text-sm text-gray-600 dark:text-gray-300">{labels.rulesNote}</p>
    </fieldset>
    <div className="flex flex-wrap justify-end gap-3">
      {rule && <a href={home} className={`${secondary} inline-flex items-center`}>{labels.cancel}</a>}
      <button disabled={busy} className={primary}>{rule ? labels.save : labels.add}</button>
    </div>
  </form>;
}

export function DeleteTarifaButton({ id, name, basePath, labels }: { id: string; name: string; basePath: BasePath; labels: Pick<TariffLabels, 'delete' | 'confirmDelete'> }) {
  return (
    <form action={deleteTarifa} onSubmit={event => { if (!window.confirm(labels.confirmDelete.replace('{name}', name))) event.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="returnTo" value={basePath} />
      <button className="min-h-11 rounded-full bg-red-50 px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-100 dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-900/50">{labels.delete}</button>
    </form>
  );
}
