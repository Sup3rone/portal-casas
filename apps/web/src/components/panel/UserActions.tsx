'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { panelRequest, buttonClass } from './request';

export default function UserActions({ id, role, self, canPublishProperties, canCreateReferralLinks = false }: { id: string; role: string; self: boolean; canPublishProperties: boolean; canCreateReferralLinks?: boolean }) {
  const t = useTranslations('adminUsers'), errors = useTranslations('panel'), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  // T-5322: colaborador o diseñador → «Revertir a cliente»; cliente/lector → «Promover a colaborador» o «Hacer diseñador».
  // T-6128: el propietario (OWNER) se asigna y se retira igual que el diseñador.
  const demotable = role === 'COLLABORATOR' || role === 'DESIGNER' || role === 'OWNER';
  async function change(action: 'role' | 'password' | 'publication' | 'referrals', allowed?: boolean, nextRole: string = demotable ? 'CLIENT' : 'COLLABORATOR') {
    const confirmation = action === 'role' ? nextRole === 'DESIGNER' ? 'confirmDesigner' : nextRole === 'OWNER' ? 'confirmOwner' : role === 'OWNER' ? 'confirmOwnerDemote' : 'confirmRole' : action === 'publication' ? allowed ? 'confirmPublicationGrant' : 'confirmPublicationRevoke'
      : action === 'referrals' ? allowed ? 'confirmReferralsGrant' : 'confirmReferralsRevoke' : 'confirmReset';
    if (!window.confirm(t(confirmation))) return;
    setBusy(true); setError(''); setSaved(false); setPassword(null);
    try {
      const result = await panelRequest(`/api/panel/users/${encodeURIComponent(id)}`, 'PATCH', { action, role: nextRole, allowed, confirmed: true });
      if (action === 'password') setPassword(result.temporaryPassword);
      else setSaved(true);
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : 'error'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4">
    <h2 className="text-xl font-semibold">{t('actions')}</h2>
    {(self || role === 'ADMIN') && <p>{t('roleProtected')}</p>}
    {!self && ['CLIENT', 'COLLABORATOR', 'DESIGNER', 'OWNER', 'VIEWER'].includes(role) && <button type="button" disabled={busy} className={buttonClass} onClick={() => change('role')}>
      {t(demotable ? 'demote' : 'promote')}</button>}
    {!self && ['CLIENT', 'VIEWER'].includes(role) && <button type="button" disabled={busy} className={buttonClass} onClick={() => change('role', undefined, 'DESIGNER')}>
      {t('makeDesigner')}</button>}
    {!self && ['CLIENT', 'VIEWER'].includes(role) && <button type="button" disabled={busy} className={buttonClass} onClick={() => change('role', undefined, 'OWNER')}>
      {t('makeOwner')}</button>}
    {role === 'COLLABORATOR' && <button type="button" disabled={busy} className={buttonClass} onClick={() => change('publication', !canPublishProperties)}>
      {t(canPublishProperties ? 'revokePublication' : 'grantPublication')}</button>}
    {/* T-4767: «Mis referidos» descontinuado; el dueño administra sus referidores. Solo se ofrece retirar un permiso ya dado. */}
    {role === 'COLLABORATOR' && canCreateReferralLinks && <button type="button" disabled={busy} className={buttonClass} onClick={() => change('referrals', false)}>
      {t('revokeReferrals')}</button>}
    <p className="text-sm text-gray-600 dark:text-gray-300">{t('sessionWarning')}</p>
    <button type="button" disabled={busy || password !== null} className={buttonClass} onClick={() => change('password')}>{t('reset')}</button>
    {password !== null && <div role="status" className="space-y-2 rounded-lg border border-green-700 p-4">
      <p>{t('oneTime')}</p><code className="select-all break-all">{password}</code>
      <div><button type="button" className={buttonClass} onClick={() => setPassword(null)}>{t('dismiss')}</button></div>
    </div>}
    {saved && <p role="status">{t('saved')}</p>}
    {error && <p role="alert">{errors(error)}</p>}
  </section>;
}
