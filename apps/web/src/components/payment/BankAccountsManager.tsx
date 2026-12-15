'use client';
// T-6169: las CLABEs donde se cobra. El banco sale de la CLABE; desactivar = no se ofrece en cobros nuevos.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { inputClass, buttonClass } from '@/components/panel/request';

type Account = { id: string; bankName: string; holder: string; clabe: string; active: boolean };
export default function BankAccountsManager({ accounts }: { accounts: Account[] }) {
  const t = useTranslations('payments'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function call(url: string, method: string, body: unknown) {
    setBusy(true); setError('');
    try {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(response.status === 409 ? 'conflict' : typeof data.code === 'string' && t.has(`errors.${data.code}`) ? data.code : 'error'); return false; }
      router.refresh(); return true;
    } catch { setError('error'); return false; } finally { setBusy(false); }
  }
  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget, form = new FormData(target);
    if (await call('/api/panel/cobros/cuentas', 'POST', { clabe: form.get('clabe'), holder: form.get('holder') })) target.reset();
  }
  return <section className="space-y-3 rounded-2xl border p-4 dark:border-gray-700">
    <h2 className="text-xl font-semibold">{t('accounts')}</h2>
    <ul className="space-y-2">
      {accounts.map(account => <li key={account.id} className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="min-w-0 flex-1 text-sm"><strong>{account.bankName}</strong> · {account.clabe} · {account.holder} · {t(account.active ? 'active' : 'inactive')}</span>
        <button type="button" disabled={busy} onClick={() => call(`/api/panel/cobros/cuentas/${encodeURIComponent(account.id)}`, 'PATCH', { active: !account.active })}
          className="min-h-11 rounded-lg border border-gray-300 px-3 text-sm dark:border-gray-600">{t(account.active ? 'deactivate' : 'activate')}</button>
      </li>)}
    </ul>
    <form onSubmit={add} className="grid gap-3 sm:grid-cols-[2fr_2fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-sm">{t('clabe')}<input name="clabe" required inputMode="numeric" pattern="[0-9 ]{18,24}" maxLength={24} className={inputClass} /></label>
      <label className="flex flex-col gap-1 text-sm">{t('holder')}<input name="holder" required maxLength={120} className={inputClass} /></label>
      <button type="submit" disabled={busy} className={buttonClass}>{t('addAccount')}</button>
    </form>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t(`errors.${error}`)}</p>}
  </section>;
}
