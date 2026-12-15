'use client';
// T-6169: decisiones del ADMIN sobre un cobro: aprobar, rechazar (vuelve a esperar comprobante) o enlace nuevo.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { buttonClass, inputClass } from '@/components/panel/request';
import CopyLink from './CopyLink';

export default function PaymentOrderActions({ orderId, status }: { orderId: string; status: string }) {
  const t = useTranslations('payments'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [note, setNote] = useState(''), [link, setLink] = useState('');
  async function act(action: 'approve' | 'reject' | 'relink') {
    if (!window.confirm(t(action === 'approve' ? 'confirmApprove' : action === 'reject' ? 'confirmReject' : 'confirmRelink'))) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/panel/cobros/${encodeURIComponent(orderId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, note }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(typeof data.code === 'string' && t.has(`errors.${data.code}`) ? data.code : 'error'); return; }
      if (action === 'relink') setLink(new URL(`/${document.documentElement.lang || 'es'}${data.path}`, window.location.origin).toString());
      router.refresh();
    } catch { setError('error'); } finally { setBusy(false); }
  }
  const decidable = status === 'revision_manual' || status === 'verificando';
  return <div className="space-y-3">
    {decidable && <div className="flex flex-wrap items-end gap-3">
      <button type="button" disabled={busy} onClick={() => act('approve')} className={buttonClass}>{t('approve')}</button>
      <label className="flex flex-1 flex-col gap-1 text-sm">{t('rejectNote')}<input value={note} onChange={event => setNote(event.target.value)} maxLength={300} className={inputClass} /></label>
      <button type="button" disabled={busy} onClick={() => act('reject')} className="min-h-11 rounded-lg border border-gray-300 px-4 dark:border-gray-600">{t('reject')}</button>
    </div>}
    {status !== 'pagado' && <div className="space-y-1">
      <button type="button" disabled={busy} onClick={() => act('relink')} className="min-h-11 rounded-lg border border-gray-300 px-4 text-sm dark:border-gray-600">{t('relink')}</button>
      <p className="text-xs text-gray-600 dark:text-gray-300">{t('relinkHelp')}</p>
    </div>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t(`errors.${error}`)}</p>}
    {link && <CopyLink url={link} />}
  </div>;
}
