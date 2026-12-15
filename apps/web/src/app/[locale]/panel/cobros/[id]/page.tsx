// T-6169: detalle de un cobro (solo el colaborador de la casa): datos, comprobantes con su resultado de Banxico, bitácora y decisiones.
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { paymentsPanelPage } from '@/lib/spei-panel-page';
import { orderDetail } from '@/lib/spei-payments';
import { SPEI_BANKS } from '@/lib/spei-banks';
import { formatCents } from '@/lib/spei-rules';
import PaymentOrderActions from '@/components/payment/PaymentOrderActions';

export const dynamic = 'force-dynamic';
type CepRecord = { kind?: string; at?: string; reason?: string; message?: string; errors?: number };

export default async function PaymentDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const actor = await paymentsPanelPage();
  const { locale, id } = await params;
  const detail = await orderDetail(actor, id);
  if (!detail) notFound();
  const t = await getTranslations({ locale, namespace: 'payments' });
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
  const { order, account, property, proofs, events } = detail;
  const file = (proofId: string, f: string) => `/api/panel/cobros/${encodeURIComponent(order.id)}/archivo?proof=${encodeURIComponent(proofId)}&f=${f}`;
  const linkClass = 'inline-flex min-h-11 items-center font-semibold underline';
  return <section className="space-y-6">
    <Link href="/panel/cobros" className={linkClass}>‹ {t('back')}</Link>
    <header className="space-y-1">
      <h1 className="text-3xl font-semibold">{t('detail', { folio: order.folio })}</h1>
      <p className="text-xl">{formatCents(order.amountCents, locale)} · {t(`statuses.${order.status}`)}</p>
      <p className="text-sm text-gray-600 dark:text-gray-300">{property?.title ? `${property.title} · ` : ''}{order.description}</p>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('account')}: {account.bankName} · {account.clabe} · {account.holder}</p>
    </header>
    <PaymentOrderActions orderId={order.id} status={order.status} />
    <div className="space-y-3">
      <h2 className="text-xl font-semibold">{t('proofs')}</h2>
      {proofs.map(proof => { const cep = (proof.cepResult ?? {}) as CepRecord; return <article key={proof.id} className="space-y-1 rounded-2xl border p-4 text-sm dark:border-gray-700">
        <p><strong>{t('trackingKey')}:</strong> {proof.trackingKey}{proof.discardedAt ? ` · ${t('discarded')}` : ''}</p>
        <p><strong>{t('senderBank')}:</strong> {SPEI_BANKS[proof.senderBank] ?? proof.senderBank} · <strong>{t('transferDate')}:</strong> {proof.transferDate}</p>
        <p><strong>{t('attempts')}:</strong> {proof.attempts}{cep.kind ? ` · ${t('cep')}: ${t(`cepKinds.${cep.kind}` as 'cepKinds.found')}${cep.reason ? ` (${cep.reason})` : ''}${cep.message ? ` (${cep.message})` : ''}` : ''}</p>
        <div className="flex flex-wrap gap-x-4">
          <a href={file(proof.id, 'proof')} target="_blank" rel="noopener noreferrer" className={linkClass}>{t('viewProof')}</a>
          {proof.cepPdfPath && <a href={file(proof.id, 'cep-pdf')} target="_blank" rel="noopener noreferrer" className={linkClass}>{t('viewCepPdf')}</a>}
          {proof.cepXmlPath && <a href={file(proof.id, 'cep-xml')} target="_blank" rel="noopener noreferrer" className={linkClass}>{t('viewCepXml')}</a>}
        </div>
      </article>; })}
    </div>
    <div className="space-y-2">
      <h2 className="text-xl font-semibold">{t('events')}</h2>
      <ol className="space-y-1 text-sm">
        {events.map(({ event, actor }) => <li key={event.id}>{when.format(new Date(event.createdAt))} · {event.fromStatus ? `${t(`statuses.${event.fromStatus}` as 'statuses.pagado')} → ` : ''}{t(`statuses.${event.toStatus}` as 'statuses.pagado')} · {actor ?? t('system')}{event.note ? ` · ${event.note}` : ''}</li>)}
      </ol>
    </div>
  </section>;
}
