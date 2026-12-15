'use client';
// T-6169: el cliente ve los datos para transferir (con copiar), sube su comprobante y ve el estado, que se actualiza
// solo (consulta cada 20 s mientras se verifica; la consulta también dispara la verificación con Banxico si toca).
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { paymentFileAccept } from '@/lib/spei-rules';

type Status = 'pendiente_pago' | 'verificando' | 'pagado' | 'revision_manual';
type Order = { folio: string; amount: string; amountCents: number; description: string; status: Status; bank: string; holder: string; clabe: string; uploadsLeft: number; rejected: string | null };
const field = 'mt-1 block min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base dark:border-gray-600 dark:bg-gray-900';
const card = 'rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900';
const tone: Record<Status, string> = {
  pendiente_pago: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  verificando: 'bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100',
  pagado: 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100',
  revision_manual: 'bg-gray-200 text-gray-900 dark:bg-gray-700 dark:text-gray-100',
};

function CopyRow({ label, value, display }: { label: string; value: string; display?: string }) {
  const t = useTranslations('payment');
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sin permiso: el texto queda a la vista */ }
  }
  return <div className="flex items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0 dark:border-gray-800">
    <div className="min-w-0"><p className="text-sm text-gray-600 dark:text-gray-300">{label}</p><p className="break-all font-semibold">{display ?? value}</p></div>
    <button type="button" onClick={copy} aria-label={`${t('copy')} ${label}`} className="min-h-11 min-w-20 shrink-0 rounded-lg border border-gray-300 px-3 text-sm font-medium dark:border-gray-600">
      <span aria-live="polite">{copied ? t('copied') : t('copy')}</span></button>
  </div>;
}

export default function PaymentView({ token, order, banks, today }: { token: string; order: Order; banks: { code: string; name: string }[]; today: string }) {
  const t = useTranslations('payment'), router = useRouter();
  const [status, setStatus] = useState<Status>(order.status);
  const [uploading, setUploading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  // Si el servidor trae otro estado (router.refresh), manda el servidor.
  const [serverStatus, setServerStatus] = useState<Status>(order.status);
  if (serverStatus !== order.status) { setServerStatus(order.status); setStatus(order.status); }
  useEffect(() => {
    if (status !== 'verificando') return;
    let stop = false;
    const tick = async () => {
      try {
        const response = await fetch(`/api/pago/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (!stop && response.ok && data.status && data.status !== 'verificando') { setStatus(data.status); router.refresh(); }
      } catch { /* sin red: se reintenta en la siguiente vuelta */ }
    };
    const timer = setInterval(tick, 20_000);
    return () => { stop = true; clearInterval(timer); };
  }, [status, token, router]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/pago/${encodeURIComponent(token)}/comprobante`, { method: 'POST', body: new FormData(event.currentTarget) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(typeof data.code === 'string' && t.has(`errors.${data.code}`) ? data.code : 'error'); return; }
      setStatus('verificando'); setUploading(false); router.refresh();
    } catch { setError('error'); } finally { setBusy(false); }
  }

  return <div className="space-y-4">
    <header className="space-y-2">
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('folio', { folio: order.folio })}</p>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-sm">{order.description}</p>
      <p role="status" className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${tone[status]}`}>{t(`status.${status}`)}</p>
    </header>

    {status === 'verificando' && <p className={card}>{t('verifying')}</p>}
    {status === 'pagado' && <p className={`${card} font-semibold text-green-800 dark:text-green-300`}>{t('confirmed')}</p>}
    {status === 'revision_manual' && <p className={card}>{t('review')}</p>}

    {status === 'pendiente_pago' && !uploading && <>
      {order.rejected && <p role="alert" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">{t('rejected', { reason: order.rejected })}</p>}
      <section className={card}>
        <p className="mb-2 text-sm">{t('howTo')}</p>
        <CopyRow label={t('amount')} value={(order.amountCents / 100).toFixed(2)} display={order.amount} />
        <CopyRow label={t('clabe')} value={order.clabe} display={order.clabe.replace(/(\d{3})(\d{3})(\d{11})(\d)/, '$1 $2 $3 $4')} />
        <CopyRow label={t('concept')} value={order.folio} />
        <CopyRow label={t('holder')} value={order.holder} />
        <CopyRow label={t('bank')} value={order.bank} />
      </section>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('conceptHelp')}</p>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('sameBank')}</p>
      {order.uploadsLeft > 0 && <button type="button" onClick={() => setUploading(true)} className="min-h-12 w-full rounded-xl bg-green-700 px-4 font-semibold text-white">{t('paid')}</button>}
    </>}

    {status === 'pendiente_pago' && uploading && <form onSubmit={submit} className={`${card} space-y-4`} encType="multipart/form-data">
      <h2 className="text-lg font-semibold">{t('proofTitle')}</h2>
      <label className="block text-sm">{t('file')}<input name="file" type="file" required accept={paymentFileAccept} className={`${field} py-2`} /></label>
      <label className="block text-sm">{t('trackingKey')}<input name="trackingKey" required maxLength={30} autoComplete="off" autoCapitalize="characters" spellCheck={false} className={`${field} uppercase`} />
        <span className="mt-1 block text-xs text-gray-600 dark:text-gray-300">{t('trackingHelp')}</span></label>
      <label className="block text-sm">{t('senderBank')}<select name="senderBank" required defaultValue="" className={field}>
        <option value="" disabled>{t('pickBank')}</option>
        {banks.map(bank => <option key={bank.code} value={bank.code}>{bank.name}</option>)}</select></label>
      <label className="block text-sm">{t('transferDate')}<input name="transferDate" type="date" required max={today} defaultValue={today} className={field} /></label>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('uploadsLeft', { count: order.uploadsLeft })}</p>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t(`errors.${error}`)}</p>}
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <button type="submit" disabled={busy} className="min-h-12 flex-1 rounded-xl bg-green-700 px-4 font-semibold text-white disabled:opacity-50">{busy ? t('sending') : t('send')}</button>
        <button type="button" onClick={() => setUploading(false)} className="min-h-12 rounded-xl border border-gray-300 px-4 dark:border-gray-600">{t('back')}</button>
      </div>
    </form>}
  </div>;
}
