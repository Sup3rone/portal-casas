'use client';
// T-5742: piezas cliente de «Ingresos Airbnb» — subir el CSV de cobros pendientes y asignar cada anuncio a su casa.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest, panelResponseError, PanelRequestError, inputClass, buttonClass } from './request';

export function AirbnbCsvUpload() {
  const t = useTranslations('airbnbIncome'), errors = useTranslations('panel'), router = useRouter();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  return <form className="flex flex-wrap items-end gap-3" onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    setBusy(true); setMessage(''); setError('');
    try {
      let response: Response;
      try { response = await fetch('/api/panel/airbnb/import', { method: 'POST', body: data }); }
      catch { throw new PanelRequestError('networkError'); }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw panelResponseError(response.status, result);
      setMessage(t(result.status === 'duplicate' ? 'importDuplicate' : 'imported', { rows: result.rows, total: result.total }));
      form.reset(); router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'error'); }
    finally { setBusy(false); }
  }}>
    <label className="block min-w-0 flex-1 space-y-1"><span>{t('csvLabel')}</span>
      <input type="file" name="file" accept=".csv,text/csv" required className={inputClass} /></label>
    <button type="submit" disabled={busy} className={buttonClass}>{busy ? t('importing') : t('import')}</button>
    {message && <p role="status" className="w-full">{message}</p>}
    {error && <p role="alert" className="w-full text-red-800 dark:text-red-300">{errors(error)}</p>}
  </form>;
}

export function ListingPropertySelect({ id, listingName, propertyId, properties }: {
  id: string; listingName: string; propertyId: string | null; properties: { id: string; title: string }[];
}) {
  const t = useTranslations('airbnbIncome'), errors = useTranslations('panel'), router = useRouter();
  const [value, setValue] = useState(propertyId ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <label className="block space-y-1">
    <span className="break-words font-medium">{listingName}</span>
    <select value={value} disabled={busy} className={inputClass} aria-describedby={error ? `${id}-error` : undefined} onChange={async event => {
      const next = event.target.value, previous = value;
      setValue(next); setBusy(true); setError('');
      try { await panelRequest('/api/panel/airbnb/listings', 'PATCH', { id, propertyId: next || null }); router.refresh(); }
      catch (failure) { setValue(previous); setError(failure instanceof Error ? failure.message : 'error'); }
      finally { setBusy(false); }
    }}>
      <option value="">{t('noProperty')}</option>
      {properties.map(property => <option key={property.id} value={property.id}>{property.title}</option>)}
    </select>
    {error && <span id={`${id}-error`} role="alert" className="block text-sm text-red-800 dark:text-red-300">{errors(error)}</span>}
  </label>;
}
