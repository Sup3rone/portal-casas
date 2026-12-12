'use client';
// Sync Airbnb, fase A: «Calendario del portal para Airbnb» en la ficha de la casa. Crea, copia, cambia o desactiva el
// enlace .ics que se pega en Airbnb (Calendario → Disponibilidad → Conectar calendarios → Importar calendario).
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { panelErrorKey, panelRequest, inputClass, buttonClass } from './request';
import type { CalendarExportStatus } from '@/lib/calendar-export';

const secondary = 'min-h-11 rounded-lg border border-green-700 px-3 text-green-800 disabled:opacity-50 dark:border-green-400 dark:text-green-300';

export default function CalendarExportEditor({ propertyId, initial }: { propertyId: string; initial: CalendarExportStatus }) {
  const t = useTranslations('calendarExport'), errors = useTranslations('panel'), locale = useLocale();
  const [state, setState] = useState(initial), [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  const base = `/api/properties/${encodeURIComponent(propertyId)}/calendar-export`;
  const stamp = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' }).format(new Date(value));
  async function run(method: 'POST' | 'DELETE', done: string) {
    setBusy(true); setStatus(''); setError('');
    try { setState(await panelRequest(base, method)); setStatus(done); }
    catch (failure) { setError(errors(panelErrorKey(failure))); }
    finally { setBusy(false); }
  }
  async function copy() {
    if (!state.url) return;
    try { await navigator.clipboard.writeText(state.url); setStatus(t('copied')); }
    catch { setError(t('copyFailed')); }
  }

  return <section className="space-y-4 rounded-lg border p-4 dark:border-gray-700" aria-labelledby="calendar-export-title">
    <div className="space-y-1">
      <h2 id="calendar-export-title" className="text-xl font-semibold">{t('title')}</h2>
      <p className="text-sm">{t('intro')}</p>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('privacy')}</p>
    </div>
    {state.url ? <>
      <label className="block space-y-1"><span className="font-semibold">{t('link')}</span>
        <input readOnly value={state.url} className={inputClass + ' font-mono text-sm'} onFocus={event => event.currentTarget.select()} /></label>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>{t('step1')}</li><li>{t('step2')}</li><li>{t('step3')}</li>
      </ol>
      <p className="text-sm text-gray-600 dark:text-gray-300">{state.lastFetchedAt ? t('lastFetched', { when: stamp(state.lastFetchedAt) }) : t('neverFetched')} {t('delay')}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={busy} className={buttonClass} onClick={copy}>{t('copy')}</button>
        <button type="button" disabled={busy} className={secondary} onClick={() => { if (window.confirm(t('confirmRegenerate'))) void run('POST', t('regenerated')); }}>{t('regenerate')}</button>
        <button type="button" disabled={busy} className={secondary} onClick={() => { if (window.confirm(t('confirmDisable'))) void run('DELETE', t('disabled')); }}>{t('disable')}</button>
      </div>
    </> : <>
      <p className="text-sm">{t('empty')}</p>
      <button type="button" disabled={busy} className={buttonClass} onClick={() => void run('POST', t('created'))}>{t('create')}</button>
    </>}
    {status && <p role="status" className="text-sm">{status}</p>}
    {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
  </section>;
}
