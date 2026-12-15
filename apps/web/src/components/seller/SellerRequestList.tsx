'use client';
// T-6164: solicitudes de fechas. mode 'seller' (Mi cuenta): Vendida / Liberar. mode 'decider' (Mis casas, bandeja):
// Aprobar / Rechazar las pendientes; las apartadas muestran hasta cuándo.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest } from '@/components/panel/request';
import type { SellerRequestRow } from '@/lib/seller-requests';

type Action = 'approve' | 'reject' | 'sold' | 'release';
const day = (value: string, locale: string) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value + 'T00:00:00Z'));
const moment = (value: string, locale: string) => new Intl.DateTimeFormat(locale, { timeZone: 'America/Mexico_City', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
const nights = (start: string, end: string) => Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86_400_000);
const button = 'min-h-11 rounded-lg px-4 text-sm font-medium disabled:opacity-50';

export default function SellerRequestList({ rows, mode, locale }: { rows: SellerRequestRow[]; mode: 'seller' | 'decider'; locale: string }) {
  const t = useTranslations('sellerRequests'), errors = useTranslations('panel'), router = useRouter();
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  // Al aprobar: Airbnb tarda ~3 h en ver el apartado; enlaces para bloquearlo allá ya (ver lib/airbnb-owner-notice.ts).
  const [airbnb, setAirbnb] = useState<{ airbnbCalendar: string | null; ownerNotice: string | null } | null>(null);
  async function act(id: string, action: Action) {
    if ((action === 'sold' || action === 'release' || action === 'reject') && !window.confirm(t(`confirm.${action}`))) return;
    setBusy(id); setError(''); setAirbnb(null);
    try {
      const result = await panelRequest(`/api/seller-requests/${encodeURIComponent(id)}`, 'POST', { action });
      const link = (value: unknown) => typeof value === 'string' ? value : null;
      if (action === 'approve' && (link(result?.airbnbCalendar) || link(result?.ownerNotice))) setAirbnb({ airbnbCalendar: link(result.airbnbCalendar), ownerNotice: link(result.ownerNotice) });
      router.refresh();
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'error'); }
    finally { setBusy(''); }
  }
  if (!rows.length) return <p className="text-sm text-gray-600 dark:text-gray-300">{t(mode === 'seller' ? 'emptySeller' : 'emptyDecider')}</p>;
  return <div className="space-y-3">
    {airbnb && <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-[#f6ecd9] p-3 text-sm text-[#3d2f12] dark:bg-[#3a2f17] dark:text-[#f3e6c8]">
      <p className="min-w-0 flex-1">{t('airbnbDelay')}</p>
      {airbnb.ownerNotice && <a href={airbnb.ownerNotice} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold underline">{t('airbnbNotifyOwner')}</a>}
      {airbnb.airbnbCalendar && <a href={airbnb.airbnbCalendar} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold underline">{t('airbnbOpen')}</a>}
    </div>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error === 'conflict' ? t('conflict') : errors(error)}</p>}
    {/* T-6169: en «Mis casas» (decider) van como tarjetas en rejilla, según el diseño del panel del Dueño. */}
    <ul className={mode === 'decider' ? 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3' : 'space-y-3'}>
      {rows.map(row => <li key={row.id} className={mode === 'decider'
        ? 'flex flex-col gap-2 rounded-2xl border border-[#d9c5b6] bg-[#fffdfa] p-5 dark:border-gray-700 dark:bg-gray-900'
        : 'rounded-lg border p-4 dark:border-gray-700'}>
        <p className="font-semibold">{row.title}</p>
        <p className={mode === 'decider' ? 'rounded-xl bg-[#f6eee6] px-3 py-2 text-sm font-medium dark:bg-gray-800' : 'text-sm'}>
          {day(row.start, locale)} → {day(row.end, locale)} · {t('nights', { count: nights(row.start, row.end) })} · {t('guestsCount', { count: row.guests })}</p>
        <p className="text-sm text-gray-600 dark:text-gray-300">{t('client', { name: row.clientName })}{mode === 'decider' ? ` · ${t('seller', { name: row.sellerName })}` : ''}</p>
        <p className="mt-1 text-sm font-semibold">{row.status === 'approved' && row.expiresAt ? t('heldUntil', { when: moment(row.expiresAt, locale) }) : t(`status.${row.status}`)}</p>
        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          {mode === 'decider' && row.status === 'pending' && <>
            <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'approve')} className={`${button} bg-[#654838] text-white`}>{t('approve')}</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'reject')} className={`${button} border border-gray-300 dark:border-gray-600`}>{t('reject')}</button>
          </>}
          {mode === 'seller' && row.status === 'approved' && <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'sold')} className={`${button} bg-green-700 text-white`}>{t('sold')}</button>}
          {mode === 'seller' && (row.status === 'approved' || row.status === 'pending') && <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'release')} className={`${button} border border-gray-300 dark:border-gray-600`}>{t('release')}</button>}
        </div>
      </li>)}
    </ul>
  </div>;
}
