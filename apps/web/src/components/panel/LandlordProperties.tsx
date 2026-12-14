'use client';
// T-6128: el ADMIN marca de qué casas es propietario un usuario con rol OWNER. El administrador de cada casa no cambia.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest, buttonClass } from './request';

type Option = { id: string; title: string; slug: string; assigned: boolean; otherLandlord: string | null };

export default function LandlordProperties({ id, options }: { id: string; options: Option[] }) {
  const t = useTranslations('adminUsers'), errors = useTranslations('panel'), router = useRouter();
  const [chosen, setChosen] = useState(() => new Set(options.filter(option => option.assigned).map(option => option.id)));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  function toggle(propertyId: string) {
    setSaved(false);
    setChosen(current => { const next = new Set(current); if (next.has(propertyId)) next.delete(propertyId); else next.add(propertyId); return next; });
  }
  async function save() {
    // Quitarle una casa a otro propietario se confirma aparte.
    const taken = options.filter(option => chosen.has(option.id) && !option.assigned && option.otherLandlord);
    if (taken.length && !window.confirm(t('confirmLandlordTakeover', { count: taken.length }))) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      await panelRequest(`/api/panel/users/${encodeURIComponent(id)}`, 'PATCH', { action: 'landlord', propertyIds: [...chosen], confirmed: true });
      setSaved(true);
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'error'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4">
    <h2 className="text-xl font-semibold">{t('landlordTitle')}</h2>
    <p className="text-sm text-gray-600 dark:text-gray-300">{t('landlordHelp')}</p>
    {!options.length && <p>{t('noProperties')}</p>}
    <ul className="space-y-2">
      {options.map(option => <li key={option.id}>
        <label className="flex min-h-11 items-start gap-3 rounded-lg border p-3 dark:border-gray-700">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={chosen.has(option.id)} onChange={() => toggle(option.id)} disabled={busy} />
          <span><span className="font-semibold">{option.title}</span> <span className="break-all text-sm">({option.slug})</span>
            {option.otherLandlord && <span className="block text-sm text-gray-600 dark:text-gray-300">{t('landlordCurrent', { email: option.otherLandlord })}</span>}</span>
        </label>
      </li>)}
    </ul>
    <button type="button" disabled={busy} className={buttonClass} onClick={save}>{t('landlordSave')}</button>
    {saved && <p role="status">{t('saved')}</p>}
    {error && <p role="alert">{errors(error)}</p>}
  </section>;
}
