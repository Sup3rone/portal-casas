'use client';
// T-6169 (cobro por casa): la CLABE donde los clientes pagan esta casa. Solo la ve y la cambia su colaborador
// (la página no la muestra a nadie más y la API responde 404). El banco sale de la CLABE.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { inputClass, buttonClass } from '@/components/panel/request';

type Account = { bankName: string; holder: string; clabe: string };
export default function PropertyBankAccount({ propertyId, account }: { propertyId: string; account: Account | null }) {
  const t = useTranslations('payments'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const url = `/api/panel/cobros/casa/${encodeURIComponent(propertyId)}`;
  async function call(method: 'PUT' | 'DELETE', body?: unknown) {
    setBusy(true); setError(''); setSaved(false);
    try {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(typeof data.code === 'string' && t.has(`errors.${data.code}`) ? data.code : 'error'); return; }
      setSaved(method === 'PUT'); router.refresh();
    } catch { setError('error'); } finally { setBusy(false); }
  }
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void call('PUT', { clabe: form.get('clabe'), holder: form.get('holder') });
  }
  return <section id="cuenta-cobros" className="scroll-mt-20 space-y-3 rounded-2xl border bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
    <h2 className="text-xl font-semibold">{t('accountTitle')}</h2>
    <p className="text-sm text-gray-600 dark:text-gray-300">{t('accountHelp')}</p>
    <p className="text-sm">{account ? <><strong>{account.bankName}</strong> · {account.clabe} · {account.holder}</> : t('noAccount')}</p>
    <form key={account?.clabe ?? 'none'} onSubmit={save} className="grid gap-3 sm:grid-cols-[2fr_2fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-sm">{t('clabe')}<input name="clabe" required inputMode="numeric" autoComplete="off" pattern="[0-9 ]{18,24}" maxLength={24}
        defaultValue={account?.clabe ?? ''} className={inputClass} /></label>
      <label className="flex flex-col gap-1 text-sm">{t('holder')}<input name="holder" required maxLength={120} defaultValue={account?.holder ?? ''} className={inputClass} /></label>
      <button type="submit" disabled={busy} className={buttonClass}>{t('saveAccount')}</button>
    </form>
    {account && <button type="button" disabled={busy} onClick={() => { if (confirm(t('confirmRemoveAccount'))) void call('DELETE'); }}
      className="min-h-11 rounded-lg border border-gray-300 px-3 text-sm dark:border-gray-600">{t('removeAccount')}</button>}
    {saved && <p role="status" className="text-sm text-[#2f5d4a] dark:text-[#cfe6d8]">{t('accountSaved')}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t(`errors.${error}`)}</p>}
  </section>;
}
