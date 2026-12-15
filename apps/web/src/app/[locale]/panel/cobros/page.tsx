// T-6169: cobros por SPEI de las casas propias (su colaborador): lista con filtro y nuevo cobro con su enlace. La CLABE
// de cada casa se captura en la casa → «Tarifas y calendario».
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { paymentsPanelPage } from '@/lib/spei-panel-page';
import { chargeableProperties, listOrders } from '@/lib/spei-payments';
import { paymentStatuses } from '@portal/db';
import { formatCents } from '@/lib/spei-rules';
import { inputClass, buttonClass } from '@/components/panel/request';
import NewPaymentForm from '@/components/payment/NewPaymentForm';

export const dynamic = 'force-dynamic';

export default async function PaymentsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ estado?: string }> }) {
  const actor = await paymentsPanelPage();
  const { locale } = await params, query = await searchParams;
  const t = await getTranslations({ locale, namespace: 'payments' });
  const status = (paymentStatuses as readonly string[]).includes(query.estado ?? '') ? query.estado! : '';
  const [orders, houses] = await Promise.all([listOrders(actor, status), chargeableProperties(actor)]);
  const name = (house: { title: string | null; slug: string }) => house.title || house.slug;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
  return <section className="space-y-8">
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('intro')}</p>
    </header>
    <NewPaymentForm houses={houses.filter(house => house.clabe).map(house => ({ id: house.id, label: `${name(house)} · ${house.bankName} · ${house.clabe!.slice(-4)}` }))}
      missing={houses.filter(house => !house.clabe).map(house => ({ id: house.id, label: name(house) }))} />
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">{t('filter')}<select name="estado" defaultValue={status} className={inputClass}>
          <option value="">{t('all')}</option>
          {paymentStatuses.map(value => <option key={value} value={value}>{t(`statuses.${value}`)}</option>)}</select></label>
        <button type="submit" className={buttonClass}>{t('filter')}</button>
      </form>
      {!orders.length ? <p className="text-sm text-gray-600 dark:text-gray-300">{t('empty')}</p> : <ul className="divide-y rounded-2xl border dark:divide-gray-700 dark:border-gray-700">
        {orders.map(order => <li key={order.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{order.folio} · {formatCents(order.amountCents, locale)}</p>
            <p className="truncate text-sm text-gray-600 dark:text-gray-300">{order.property ? `${order.property} · ` : ''}{order.description}</p>
            <p className="text-xs text-gray-600 dark:text-gray-300">{t('created')}: {when.format(new Date(order.createdAt))}{order.paidAt ? ` · ${t('paidAt')}: ${when.format(new Date(order.paidAt))}` : ''}</p>
          </div>
          <span className="rounded-full bg-gray-100 px-3 py-1 text-sm dark:bg-gray-800">{t(`statuses.${order.status}`)}</span>
          <Link href={`/panel/cobros/${order.id}`} className="inline-flex min-h-11 items-center font-semibold underline">{t('view')}</Link>
        </li>)}
      </ul>}
    </div>
  </section>;
}
