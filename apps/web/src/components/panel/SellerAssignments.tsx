'use client';
// T-6160: en «Mis casas», el propietario marca qué vendedores pueden pedir fechas de esta casa. Cada casilla guarda sola.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest } from './request';

type Option = { partnerId: string; name: string; assigned: boolean };

export default function SellerAssignments({ propertyId, options }: { propertyId: string; options: Option[] }) {
  const t = useTranslations('landlord'), errors = useTranslations('panel'), router = useRouter();
  const [chosen, setChosen] = useState(() => new Set(options.filter(option => option.assigned).map(option => option.partnerId)));
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  async function toggle(partnerId: string) {
    const assigned = !chosen.has(partnerId);
    setBusy(partnerId); setError('');
    try {
      await panelRequest('/api/panel/landlord/sellers', 'PUT', { partnerId, propertyId, assigned });
      setChosen(current => { const next = new Set(current); if (assigned) next.add(partnerId); else next.delete(partnerId); return next; });
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'error'); }
    finally { setBusy(''); }
  }
  return <div className="mt-3 space-y-2">
    <p className="text-sm font-semibold">{t('sellersTitle')}</p>
    {!options.length && <p className="text-sm text-gray-600 dark:text-gray-300">{t('sellersEmpty')}</p>}
    <ul className="space-y-2">
      {options.map(option => <li key={option.partnerId}>
        <label className="flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 dark:border-gray-700">
          <input type="checkbox" className="h-5 w-5" checked={chosen.has(option.partnerId)} disabled={Boolean(busy)} onChange={() => toggle(option.partnerId)} />
          <span>{option.name}</span>
        </label>
      </li>)}
    </ul>
    {error && <p role="alert" className="text-sm">{errors(error)}</p>}
  </div>;
}
