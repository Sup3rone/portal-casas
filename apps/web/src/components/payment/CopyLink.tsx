'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';

export default function CopyLink({ url }: { url: string }) {
  const t = useTranslations('payments');
  const [copied, setCopied] = useState(false);
  return <div className="space-y-2 rounded-xl bg-green-50 p-4 dark:bg-green-900/30">
    <p className="text-sm font-semibold">{t('link')}</p>
    <p className="break-all font-mono text-sm">{url}</p>
    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { /* el enlace queda a la vista */ } }}
      className="min-h-11 rounded-lg bg-green-700 px-4 text-sm font-medium text-white"><span aria-live="polite">{copied ? t('copied') : t('copy')}</span></button>
  </div>;
}
