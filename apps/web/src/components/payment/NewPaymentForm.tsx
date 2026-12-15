'use client';
// T-6169: nuevo cobro de una casa propia: se paga a la CLABE vigente de esa casa. El enlace secreto se muestra UNA vez
// (en la base solo queda su huella).
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { inputClass, buttonClass } from '@/components/panel/request';
import CopyLink from './CopyLink';

type House = { id: string; label: string };
export default function NewPaymentForm({ houses, missing }: { houses: House[]; missing: House[] }) {
  const t = useTranslations('payments'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [link, setLink] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget, form = new FormData(target);
    setBusy(true); setError(''); setLink('');
    try {
      const response = await fetch('/api/panel/cobros', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: form.get('amount'), description: form.get('description'), propertyId: form.get('propertyId') }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(typeof data.code === 'string' && t.has(`errors.${data.code}`) ? data.code : 'error'); return; }
      setLink(new URL(`/${document.documentElement.lang || 'es'}${data.path}`, window.location.origin).toString());
      target.reset(); router.refresh();
    } catch { setError('error'); } finally { setBusy(false); }
  }
  return <section className="space-y-3 rounded-2xl border p-4 dark:border-gray-700">
    <h2 className="text-xl font-semibold">{t('new')}</h2>
    {!houses.length ? <p className="text-sm">{t('noAccounts')}</p> : <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-sm">{t('property')}<select name="propertyId" required className={inputClass}>
        {houses.map(house => <option key={house.id} value={house.id}>{house.label}</option>)}</select></label>
      <label className="flex flex-col gap-1 text-sm">{t('amount')}<input name="amount" required inputMode="decimal" placeholder="1500.00" className={inputClass} /></label>
      <label className="flex flex-col gap-1 text-sm">{t('description')}<input name="description" required maxLength={200} className={inputClass} /></label>
      <button type="submit" disabled={busy} className={buttonClass}>{t('create')}</button>
    </form>}
    {missing.length > 0 && <div className="space-y-1 text-sm">
      <p className="text-gray-600 dark:text-gray-300">{t('missingAccounts')}</p>
      <ul className="flex flex-wrap gap-x-4">{missing.map(house => <li key={house.id}>
        <Link href={`/panel/propiedades/${house.id}#cuenta-cobros`} className="inline-flex min-h-11 items-center font-semibold underline">{house.label}</Link></li>)}</ul>
    </div>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t(`errors.${error}`)}</p>}
    {link && <CopyLink url={link} />}
  </section>;
}
