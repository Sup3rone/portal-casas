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
const button = 'min-h-11 rounded-lg px-4 text-sm font-medium disabled:opacity-50';

export default function SellerRequestList({ rows, mode, locale }: { rows: SellerRequestRow[]; mode: 'seller' | 'decider'; locale: string }) {
  const t = useTranslations('sellerRequests'), errors = useTranslations('panel'), router = useRouter();
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  // T-6168: tras aprobar, Airbnb tarda ~3 h en ver el apartado: se ofrece bloquearlo allá ya (y el WhatsApp, si aplica).
  const [airbnb, setAirbnb] = useState<{ calendar: string; ownerNotice: string | null } | null>(null);
  async function act(id: string, action: Action) {
    if ((action === 'sold' || action === 'release' || action === 'reject') && !window.confirm(t(`confirm.${action}`))) return;
    setBusy(id); setError(''); setAirbnb(null);
    try {
      const result = await panelRequest(`/api/seller-requests/${encodeURIComponent(id)}`, 'POST', { action });
      const notice = result?.airbnb;
      setAirbnb(notice && typeof notice.calendar === 'string' ? { calendar: notice.calendar, ownerNotice: typeof notice.ownerNotice === 'string' ? notice.ownerNotice : null } : null);
      router.refresh();
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'error'); }
    finally { setBusy(''); }
  }
  const airbnbBox = airbnb && <div role="status" className="space-y-1 rounded-lg bg-[#f6ecd9] p-3 text-sm text-[#3d2f12] dark:bg-[#3a2f17] dark:text-[#f3e6c8]">
    <p>{t('airbnbDelay')}</p>
    <div className="flex flex-wrap gap-x-4">
      {airbnb.ownerNotice && <a href={airbnb.ownerNotice} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold underline">{t('airbnbNotifyOwner')}</a>}
      <a href={airbnb.calendar} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold underline">{t('airbnbOpen')}</a>
    </div>
  </div>;
  if (!rows.length) return airbnbBox ? <div className="space-y-3">{airbnbBox}<p className="text-sm text-gray-600 dark:text-gray-300">{t('emptyDecider')}</p></div> : <p className="text-sm text-gray-600 dark:text-gray-300">{t(mode === 'seller' ? 'emptySeller' : 'emptyDecider')}</p>;
  return <div className="space-y-3">
    {airbnbBox}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error === 'conflict' ? t('conflict') : errors(error)}</p>}
    <ul className="space-y-3">
      {rows.map(row => <li key={row.id} className="rounded-lg border p-4 dark:border-gray-700">
        <p className="font-semibold">{row.title}</p>
        <p className="text-sm">{day(row.start, locale)} → {day(row.end, locale)} · {t('guestsCount', { count: row.guests })}</p>
        <p className="text-sm text-gray-600 dark:text-gray-300">{t('client', { name: row.clientName })}{mode === 'decider' ? ` · ${t('seller', { name: row.sellerName })}` : ''}</p>
        <p className="mt-1 text-sm font-semibold">{row.status === 'approved' && row.expiresAt ? t('heldUntil', { when: moment(row.expiresAt, locale) }) : t(`status.${row.status}`)}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {mode === 'decider' && row.status === 'pending' && <>
            <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'approve')} className={`${button} bg-green-700 text-white`}>{t('approve')}</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'reject')} className={`${button} border border-gray-300 dark:border-gray-600`}>{t('reject')}</button>
          </>}
          {mode === 'seller' && row.status === 'approved' && <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'sold')} className={`${button} bg-green-700 text-white`}>{t('sold')}</button>}
          {mode === 'seller' && (row.status === 'approved' || row.status === 'pending') && <button type="button" disabled={Boolean(busy)} onClick={() => act(row.id, 'release')} className={`${button} border border-gray-300 dark:border-gray-600`}>{t('release')}</button>}
        </div>
      </li>)}
    </ul>
  </div>;
}
