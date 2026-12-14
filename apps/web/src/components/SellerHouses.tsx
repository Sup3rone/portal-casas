// T-6160 (roles, fase 2a): en «Mi cuenta», el vendedor ve las casas que su propietario le asignó y, con fechas,
// si están libres, el total completo y cuánto sale por noche (sin desglose ni IVA). T-6164 (fase 2b): pide esas fechas
// para su cliente y ve sus solicitudes (pendiente, apartada 48 h, vendida…).
// Formulario GET sin JavaScript: las fechas viajan en la URL (?start=&end=) y el servidor vuelve a validar todo.
import { getTranslations } from 'next-intl/server';
import type { SellerHouse } from '@/lib/seller-houses';
import { formatMoney } from '@/lib/booking-breakdown';
import type { SellerRequestRow } from '@/lib/seller-requests';
import SellerRequestForm from '@/components/seller/SellerRequestForm';
import SellerRequestList from '@/components/seller/SellerRequestList';

export default async function SellerHouses({ houses, locale, stay, requests = [] }: { houses: SellerHouse[]; locale: string; stay: { start: string; end: string } | null; requests?: SellerRequestRow[] }) {
  const r = await getTranslations({ locale, namespace: 'sellerRequests' });
  const t = await getTranslations({ locale, namespace: 'seller' });
  const money = (value: string | null) => value == null ? t('noPrice') : formatMoney(value, locale);
  const field = 'mt-1 block min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base dark:border-gray-600 dark:bg-gray-800';
  return <section id="casas-para-vender" className="mt-6 scroll-mt-20 rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
    <h2 className="mb-2 text-xl font-semibold text-gray-900 dark:text-gray-100">{t('title')}</h2>
    <p className="mb-4 text-sm text-gray-600 dark:text-gray-300">{t('intro')}</p>
    <form method="get" className="mb-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <label className="text-sm">{t('start')}<input type="date" name="start" defaultValue={stay?.start} required className={field} /></label>
      <label className="text-sm">{t('end')}<input type="date" name="end" defaultValue={stay?.end} required className={field} /></label>
      <button type="submit" className="min-h-11 rounded-lg bg-gray-900 px-4 text-sm font-medium text-white dark:bg-gray-100 dark:text-gray-900">{t('check')}</button>
    </form>
    {!stay && <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">{t('pickDates')}</p>}
    <ul className="space-y-3">
      {houses.map(house => <li key={house.id} className="rounded-lg border p-4 dark:border-gray-700">
        <p className="font-semibold">{house.title}</p>
        <p className="text-sm text-gray-600 dark:text-gray-300">{t('guests', { count: house.maxGuests })}</p>
        {house.free !== null && <>
          <p className={`mt-2 text-sm font-semibold ${house.free ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>{t(house.free ? 'free' : 'busy')}</p>
          {house.free && <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <dt>{t('perNight')}</dt><dd className="text-right">{money(house.perNight)}</dd>
            <dt className="font-semibold">{t('total', { nights: house.nights })}</dt><dd className="text-right font-semibold">{money(house.total)}</dd>
          </dl>}
          {house.free && stay && house.total != null && <SellerRequestForm propertyId={house.id} start={stay.start} end={stay.end} maxGuests={house.maxGuests} />}
        </>}
      </li>)}
    </ul>
    <h3 className="mb-2 mt-6 text-lg font-semibold text-gray-900 dark:text-gray-100">{r('mine')}</h3>
    <SellerRequestList rows={requests} mode="seller" locale={locale} />
  </section>;
}
