// T-4738: lista privada de reservas con su desglose (renta, aseo, impuestos, comisión). ADMIN ve todas; el
// colaborador, las de sus propiedades. Cada fila abre /panel/reservas/[id] para capturar el desglose.
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { panelManager } from '@/lib/panel-server';
import { listManagedBookings } from '@/lib/booking-details';
import { commissionAmount, formatMoney } from '@/lib/booking-breakdown';

export default async function BookingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const manager = await panelManager(locale);
  const t = await getTranslations({ locale, namespace: 'bookingDetail' });
  const rows = await listManagedBookings(manager);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const day = (value: string) => date.format(new Date(`${value}T00:00:00Z`));
  // T-5712: totales arriba (tarjetas) y la moneda una vez por tabla, como Reporte y Referidores.
  const commissionOf = (row: typeof rows[number]) => row.commissionPercent == null ? null : commissionAmount(row.rentAmount, row.commissionPercent);
  const sum = (values: (string | null)[]) => (values.reduce((cents, value) => cents + (value == null ? 0 : Math.round(Number(value) * 100)), 0) / 100).toFixed(2);
  const cell = (value: string | null) => formatMoney(value, locale).replace(/\s*MXN$/, '');
  const num = 'p-3 text-right tabular-nums whitespace-nowrap';
  const totals = [['listCount', String(rows.length)], ['rentAmount', formatMoney(sum(rows.map(row => row.rentAmount)), locale)],
    ['commissionAmount', formatMoney(sum(rows.map(commissionOf)), locale)]] as const;
  return <section className="space-y-6">
    <div><h1 className="text-3xl font-semibold">{t('listTitle')}</h1><p className="mt-1 text-gray-600 dark:text-gray-300">{t('listIntro')}</p></div>
    {rows.length > 0 && <dl className="grid gap-4 sm:grid-cols-3">{totals.map(([key, value]) => <div key={key} className="rounded-2xl border bg-white px-5 py-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <dt className="text-sm text-gray-600 dark:text-gray-300">{t(key)}</dt><dd className="mt-1 text-2xl font-bold tabular-nums">{value}</dd></div>)}</dl>}
    {!rows.length ? <p className="rounded-2xl border bg-white p-5 text-center text-gray-600 shadow-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">{t('listEmpty')}</p> : <><div className="relative overflow-x-auto rounded-2xl border bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900"><table className="w-full min-w-[56rem] text-left text-sm">
      <thead><tr className="text-gray-600 dark:text-gray-300">{(['property', 'dates', 'confirmationCode', 'referral', 'rentAmount', 'cleaningCost', 'taxes', 'commissionAmount'] as const)
        .map(key => <th key={key} scope="col" className={`p-3 align-bottom font-semibold ${['rentAmount', 'cleaningCost', 'taxes', 'commissionAmount'].includes(key) ? 'text-right' : ''}`}>{t(key)}</th>)}<th scope="col" className="p-3"><span className="sr-only">{t('open')}</span></th></tr></thead>
      <tbody>{rows.map(row => {
        const title = (locale === 'en' ? row.titleEn : locale === 'fr' ? row.titleFr : row.titleEs) || row.slug;
        const commission = commissionOf(row);
        return <tr key={row.id} className="border-t dark:border-gray-700">
          <td className="p-3 break-words font-semibold">{title}</td>
          <td className="p-3 whitespace-nowrap">{day(row.startDate)} – {day(row.endDate)}</td>
          <td className="p-3 whitespace-nowrap font-mono">{row.confirmationCode ?? '—'}</td>
          <td className="p-3">{row.referredBy ? `${row.referredBy} (${Number(row.commissionPercent)} %)` : '—'}</td>
          <td className={num}>{cell(row.rentAmount)}</td>
          <td className={num}>{cell(row.cleaningCost)}</td>
          <td className={num}>{cell(row.taxes)}</td>
          <td className={num}>{cell(commission)}</td>
          <td className="p-3 text-right"><Link href={`/panel/reservas/${row.id}`} className="inline-flex min-h-10 items-center rounded-full border border-[#8a7f70] bg-white px-4 font-semibold text-[#2b2722] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100">{t('edit')}</Link></td>
        </tr>;
      })}</tbody>
    </table></div><p className="text-sm text-gray-600 dark:text-gray-300">{t('amountsNote')}</p></>}
  </section>;
}
