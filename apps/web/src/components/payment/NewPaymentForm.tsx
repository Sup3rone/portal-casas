'use client';
// T-6169: nuevo cobro. El enlace secreto se muestra UNA vez (en la base solo queda su huella).
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { inputClass, buttonClass } from '@/components/panel/request';
import CopyLink from './CopyLink';

export default function NewPaymentForm({ accounts }: { accounts: { id: string; label: string }[] }) {
  const t = useTranslations('payments'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [link, setLink] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setLink('');
    try {
      const response = await fetch('/api/panel/cobros', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: form.get('amount'), description: form.get('description'), bankAccountId: form.get('bankAccountId') }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(typeof data.code === 'string' && t.has(`errors.${data.code}`) ? data.code : 'error'); return; }
      setLink(new URL(`/${document.documentElement.lang || 'es'}${data.path}`, window.location.origin).toString());
      (event.target as HTMLFormElement).reset(); router.refresh();
    } catch { setError('error'); } finally { setBusy(false); }
  }
  return <section className="space-y-3 rounded-2xl border p-4 dark:border-gray-700">
    <h2 className="text-xl font-semibold">{t('new')}</h2>
    {!accounts.length ? <p className="text-sm">{t('noAccounts')}</p> : <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-sm">{t('amount')}<input name="amount" required inputMode="decimal" placeholder="1500.00" className={inputClass} /></label>
      <label className="flex flex-col gap-1 text-sm">{t('description')}<input name="description" required maxLength={200} className={inputClass} /></label>
      <label className="flex flex-col gap-1 text-sm">{t('account')}<select name="bankAccountId" required className={inputClass}>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>
      <button type="submit" disabled={busy} className={buttonClass}>{t('create')}</button>
    </form>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t(`errors.${error}`)}</p>}
    {link && <CopyLink url={link} />}
  </section>;
}
