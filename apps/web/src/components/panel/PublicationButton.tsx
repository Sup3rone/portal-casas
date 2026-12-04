'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest, buttonClass } from './request';

// T-5704: despublicar pide confirmación (sale del sitio); publicar/aprobar no.
export default function PublicationButton({ id, published, canManagePublication, title, className }: { id: string; published: boolean; canManagePublication: boolean; title?: string; className?: string }) {
  const t = useTranslations('panel'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (!canManagePublication) return null;
  async function change() {
    if (published && title !== undefined && !window.confirm(t('unpublishConfirm', { title }))) return;
    setBusy(true); setError('');
    try { await panelRequest(`/api/properties/${id}`, 'PATCH', { published: !published }); router.refresh(); }
    catch (error) { setError(error instanceof Error ? error.message : 'error'); }
    finally { setBusy(false); }
  }
  return <div><button onClick={change} disabled={busy} className={className ?? buttonClass}>{t(busy ? 'saving' : published ? 'unpublish' : 'approve')}</button>
    {error && <p role="alert">{t(error)}</p>}</div>;
}
