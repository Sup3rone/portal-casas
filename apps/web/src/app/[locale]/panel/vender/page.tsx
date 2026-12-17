// T-5201 (app del vendedor, pantalla 1): delante del cliente, ¿qué casa está libre en estas fechas y cuánto cuesta?
// Solo casas que gestiona quien consulta (ADMIN todas, COLLABORATOR las suyas); permisos en availableForVendor.
import { getTranslations } from 'next-intl/server';
import { panelManager } from '@/lib/panel-server';
import { propertySearch, type PropertySearchParams } from '@/lib/property-search';
import { inquiryToday } from '@/lib/inquiry-validation';
import { formatMoney } from '@/lib/booking-breakdown';
import { availableForVendor, managedDestinations, vendorProperties } from '@/lib/vendor-availability';
import SearchForm from '@/components/panel/vendor/SearchForm';
import VendorCard from '@/components/panel/vendor/VendorCard';
import { Link } from '@/i18n/navigation';

export default async function VendorPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams?: Promise<PropertySearchParams & { q?: string | string[] }> }) {
  const { locale } = await params;
  const manager = await panelManager(locale);
  const t = await getTranslations({ locale, namespace: 'vendor' });
  const raw = await searchParams ?? {};
  const filters = propertySearch(raw);
  const q = typeof raw.q === 'string' ? raw.q.slice(0, 80) : '';
  const lang = locale === 'en' || locale === 'fr' ? locale : 'es';
  const ready = !filters.invalid && Boolean(filters.start && filters.end);
  // T-6269 (V1 de la diseñadora): sin fechas, «Nueva reserva» empieza por la casa (lista con búsqueda); con fechas,
  // como antes: solo las libres y su total.
  const listing = !ready && !filters.invalid;
  const [destinations, cards, houses] = await Promise.all([
    managedDestinations(manager),
    ready ? availableForVendor({ start: filters.start, end: filters.end, guests: filters.guests, state: filters.state, destinationCity: filters.destinationCity }, manager, lang) : [],
    listing ? vendorProperties(manager, lang, q) : [],
  ]);
  const query = new URLSearchParams({ start: filters.start, end: filters.end, ...(filters.guests ? { guests: String(filters.guests) } : {}) }).toString();
  const notice = filters.invalid ? t('invalid') : listing ? null : !cards.length ? t('empty') : null;
  return <section className="space-y-5">
    <div className="space-y-1">
      <h1 className="text-2xl font-semibold md:text-3xl">{t('title')}</h1>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('intro')}</p>
    </div>
    <SearchForm key={query + filters.state + filters.destinationCity} today={inquiryToday()} destinations={destinations}
      initial={{ start: filters.start, end: filters.end, guests: filters.guests, state: filters.state, destinationCity: filters.destinationCity }} />
    {listing && <section aria-labelledby="vendor-houses" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="vendor-houses" className="text-xl font-semibold">{t('housesTitle')}</h2>
        <form method="get" action={`/${locale}/panel/vender`} role="search" className="flex w-full gap-2 sm:w-auto">
          <label className="sr-only" htmlFor="vendor-q">{t('searchHouses')}</label>
          <input id="vendor-q" name="q" type="search" defaultValue={q} placeholder={t('searchHouses')} className="min-h-11 w-full min-w-0 rounded-full border border-gray-300 bg-white px-4 dark:border-gray-600 dark:bg-gray-900 sm:w-72" />
          <button className="min-h-11 shrink-0 rounded-full border border-[#8a7f70] px-4 font-bold dark:border-gray-500">{t('searchButton')}</button>
        </form>
      </div>
      {!houses.length ? <p role="status" className="rounded-2xl border bg-white p-5 text-center text-gray-600 shadow-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">{t(q ? 'noHousesMatch' : 'noHouses')}</p>
        : <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {houses.map(house => <li key={house.id}>
            <Link href={`/panel/vender/${house.id}`} className="flex min-h-20 items-center gap-3 rounded-2xl border bg-white p-3 shadow-sm hover:border-[#654838] dark:border-gray-700 dark:bg-gray-900">
              {house.cover ? <span aria-hidden="true" className="h-16 w-16 shrink-0 rounded-xl bg-cover bg-center" style={{ backgroundImage: `url(${JSON.stringify(house.cover)})` }} />
                : <span aria-hidden="true" className="h-16 w-16 shrink-0 rounded-xl bg-[#eee2d8] dark:bg-gray-800" />}
              <span className="min-w-0">
                <span className="block font-semibold leading-tight break-words">{house.title || house.slug}</span>
                {(house.destinationCity || house.state) && <span className="block text-sm text-gray-600 dark:text-gray-300">{[house.destinationCity, house.state].filter(Boolean).join(', ')}</span>}
                {!house.published && <span className="mt-1 inline-block rounded-full bg-gray-900 px-2 py-0.5 text-xs font-semibold text-white dark:bg-gray-100 dark:text-gray-900">{t('draft')}</span>}
              </span>
            </Link>
          </li>)}
        </ul>}
    </section>}
    {listing ? null : notice ? <p role="status" className="rounded-2xl border bg-white p-5 text-center text-gray-600 shadow-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">{notice}</p> : <>
      <p role="status" className="font-semibold">{t('count', { count: cards.length })}</p>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(card => <VendorCard key={card.id} card={card} href={`/panel/vender/${card.id}?${query}`} labels={{
          free: t('free'), draft: t('draft'),
          specs: t('specs', { bedrooms: card.bedrooms, bathrooms: card.bathrooms, maxGuests: card.maxGuests }),
          nights: t('nights', { count: card.nights }),
          total: card.total == null ? t('noPrice') : formatMoney(String(card.total), locale),
        }} />)}
      </ul>
    </>}
  </section>;
}
