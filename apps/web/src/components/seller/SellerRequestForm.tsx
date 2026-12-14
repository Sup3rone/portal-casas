'use client';
// T-6164: en «Casas para vender», con la casa libre, el vendedor pide esas fechas para su cliente.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest } from '@/components/panel/request';

const field = 'mt-1 block min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base dark:border-gray-600 dark:bg-gray-800';

export default function SellerRequestForm({ propertyId, start, end, maxGuests }: { propertyId: string; start: string; end: string; maxGuests: number }) {
  const t = useTranslations('sellerRequests'), errors = useTranslations('panel'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await panelRequest('/api/seller-requests', 'POST', { propertyId, start, end, guests: Number(data.get('guests')), clientName: String(data.get('clientName') ?? '') });
      setSent(true); router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'error'); }
    finally { setBusy(false); }
  }
  if (sent) return <p role="status" className="mt-3 text-sm font-semibold text-green-700 dark:text-green-400">{t('sent')}</p>;
  return <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
    <label className="text-sm">{t('clientName')}<input name="clientName" required maxLength={100} autoComplete="off" className={field} /></label>
    <label className="text-sm">{t('guests')}<input name="guests" type="number" required min={1} max={maxGuests} defaultValue={1} inputMode="numeric" className={field} /></label>
    <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-green-700 px-4 text-sm font-medium text-white disabled:opacity-50">{t('ask')}</button>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400 sm:col-span-3">{error === 'conflict' ? t('conflict') : errors(error)}</p>}
  </form>;
}
