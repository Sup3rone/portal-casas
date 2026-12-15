import { getTranslations } from 'next-intl/server';
import { panelLandlord } from '@/lib/panel-server';
import { landlordHouses } from '@/lib/landlord';
import { landlordSellerOptions } from '@/lib/seller-houses';
import SellerAssignments from '@/components/panel/SellerAssignments';
import { deciderRequestList, orEmpty } from '@/lib/seller-requests';
import SellerRequestList from '@/components/seller/SellerRequestList';
import { loadLandlordEarnings, type LandlordEarningsView } from '@/lib/landlord-earnings-service';
import { monthsEnding } from '@/lib/landlord-earnings';
import { isMonth } from '@/lib/monthly-report';
import { inquiryToday } from '@/lib/inquiry-validation';
import { centsToAmount, formatMoney, toCents } from '@/lib/booking-breakdown';
import { buttonClass, inputClass } from '@/components/panel/request';

// T-6128 fase 1: página del propietario. Ve sus casas y quién las administra.
// T-6160 (fase 2a): lo único que edita es qué vendedores pueden pedir fechas de cada casa.
// T-6169 (fase 4, diseño https://claude.ai/artifact/9jP5oPhjG9kuR955Zvg51q): resumen del mes, rentas por aprobar,
// ganancia por mes (6 meses) y por casa, con Excel y PDF. Solo totales: sin huéspedes ni reservas una por una.
export const dynamic = 'force-dynamic';
const card = 'rounded-2xl border border-[#d9c5b6] bg-[#fffdfa] p-5 dark:border-gray-700 dark:bg-gray-900';
const muted = 'text-sm text-[#6d5545] dark:text-gray-300';
const heading = 'text-xl font-semibold text-[#3f2b20] dark:text-gray-100';
const num = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
const pill = 'inline-flex min-h-11 items-center rounded-full border border-[#d9c5b6] bg-[#eee2d8] px-4 text-sm font-semibold text-[#3f2b20] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
const ZERO = BigInt(0);
/** '-12.50' → -1250n (toCents solo acepta positivos). */
const signed = (value: string) => value.startsWith('-') ? -toCents(value.slice(1)) : toCents(value);

export default async function LandlordHousesPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams?: Promise<{ month?: string }> }) {
  const { locale } = await params, query = (await searchParams) ?? {};
  const landlord = await panelLandlord(locale);
  const t = await getTranslations({ locale, namespace: 'landlord' }), panel = await getTranslations({ locale, namespace: 'panel' });
  const thisMonth = inquiryToday().slice(0, 7);
  const month = isMonth(query.month) && query.month >= '2000-01' && query.month <= thisMonth ? query.month : thisMonth;
  const [houses, sellers, requests, earnings] = await Promise.all([landlordHouses(landlord), landlordSellerOptions(landlord),
    orEmpty(deciderRequestList(landlord, locale)), earningsOrNull(loadLandlordEarnings(landlord, month, locale))]);
  const r = await getTranslations({ locale, namespace: 'sellerRequests' });
  if (!earnings) return <section className="space-y-8 text-[#3f2b20] dark:text-gray-100">
    <h1 className="text-3xl font-semibold">{t('title')}</h1>
    <p role="alert" className="rounded-lg border border-red-700 p-3 text-sm text-red-800 dark:border-red-400 dark:text-red-300">{t('earningsFailed')}</p>
    <section id="solicitudes" className="space-y-3"><h2 className={heading}>{r('incoming')}</h2><SellerRequestList rows={requests} mode="decider" locale={locale} /></section>
    <section id="casas" className="space-y-3">
      <h2 className={heading}>{t('housesTitle')}</h2>
      <ul className="grid gap-3 md:grid-cols-2">{houses.map(house => <li key={house.id} className={card}>
        <p className="font-semibold">{locale === 'en' ? house.titleEn : locale === 'fr' ? house.titleFr : house.titleEs}</p>
        <SellerAssignments propertyId={house.id} options={sellers.get(house.id) ?? []} />
      </li>)}</ul>
    </section>
  </section>;
  const { current, history } = earnings, totals = current.totals;
  const money = (value: string) => formatMoney(value, locale);
  const cell = (value: string) => money(value).replace(/\s*MXN$/, ''); // la moneda va una vez, en la nota de la tabla
  const cost = (value: string) => signed(value) === ZERO ? cell(value) : `−${cell(value)}`; // los costos son ≥ 0; se muestran restando
  const monthName = (value: string, style: 'long' | 'short') => new Intl.DateTimeFormat(locale, { month: style, ...(style === 'long' ? { year: 'numeric' } : {}), timeZone: 'UTC' })
    .format(new Date(`${value}-01T00:00:00Z`));
  const pending = requests.filter(row => row.status === 'pending').length;
  // Cambio contra el mes anterior: solo si el anterior fue positivo (un % sobre cero o sobre pérdida no dice nada).
  const previous = history.at(-2);
  const change = previous && signed(previous.profit) > ZERO
    ? Number((signed(totals.profit) - signed(previous.profit)) * BigInt(1000) / signed(previous.profit)) / 10 : null;
  const peak = history.reduce((max, item) => signed(item.profit) > max ? signed(item.profit) : max, ZERO);
  const download = `/api/panel/landlord/earnings?${new URLSearchParams({ month, locale })}`;
  const periods = monthsEnding(thisMonth, 12).reverse();

  return <section className="space-y-8 text-[#3f2b20] dark:text-gray-100">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl font-semibold">{t('title')}</h1>
        <p className={`mt-1 ${muted}`}>{t('subtitle', { month: monthName(month, 'long'), count: houses.length })}</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="block space-y-1 text-sm"><span>{t('period')}</span>
          <select name="month" defaultValue={month} className={inputClass}>
            {periods.map(value => <option key={value} value={value}>{monthName(value, 'long')}</option>)}
          </select></label>
        <button type="submit" className={buttonClass}>{t('apply')}</button>
      </form>
    </header>

    <dl aria-label={t('summary')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-2xl bg-[#654838] p-5 text-white">
        <dt className="text-sm text-[#eee2d8]">{t('profitMonth')}</dt>
        <dd className="mt-2 text-3xl font-semibold tabular-nums" data-testid="earnings-profit">{money(totals.profit)}</dd>
        {change != null && previous && <dd className="mt-1 text-sm text-[#eee2d8]">{t(change >= 0 ? 'changeUp' : 'changeDown', { percent: Math.abs(change).toFixed(1), month: monthName(previous.month, 'long') })}</dd>}
      </div>
      <div className={card}>
        <dt className={muted}>{t('income')}</dt>
        <dd className="mt-2 text-2xl font-semibold tabular-nums" data-testid="earnings-income">{money(totals.income)}</dd>
        <dd className={`mt-1 ${muted}`}>{t('incomeSplit', { portal: money(totals.portal), airbnb: money(totals.airbnb) })}</dd>
      </div>
      <div className={card}>
        <dt className={muted}>{t('costs')}</dt>
        <dd className="mt-2 text-2xl font-semibold tabular-nums" data-testid="earnings-costs">{cost(totals.costs)}</dd>
        <dd className={`mt-1 ${muted}`}>{t('costsSplit')}</dd>
      </div>
      <div className="rounded-2xl border border-[#e3c99a] bg-[#f6ecd9] p-5 text-[#5c3a0c] dark:border-[#6b5428] dark:bg-[#3a2f17] dark:text-[#f3e6c8]">
        <dt className="text-sm">{t('toApprove')}</dt>
        <dd className="mt-2 text-2xl font-semibold"><a href="#solicitudes" className="inline-flex min-h-11 min-w-11 items-center underline-offset-4 hover:underline" data-testid="earnings-pending">{pending}</a></dd>
        <dd className="text-sm">{t('holdNote')}</dd>
      </div>
    </dl>
    {earnings.airbnbFailed && <p role="alert" className="rounded-lg border border-red-700 p-3 text-sm text-red-800 dark:border-red-400 dark:text-red-300">{t('airbnbFailed')}</p>}
    {current.estimated.count > 0 && <p className={muted}>{t('estimatedNote', { count: current.estimated.count })}</p>}

    <section id="solicitudes" className="scroll-mt-24 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={heading}>{r('incoming')}</h2>
        <p className={muted}>{t('holdNote')}</p>
      </div>
      <SellerRequestList rows={requests} mode="decider" locale={locale} />
    </section>

    <div className="grid gap-4 lg:grid-cols-2">
      <section className={`${card} space-y-4`} aria-labelledby="ganancia-mes">
        <div><h2 id="ganancia-mes" className={heading}>{t('chartTitle')}</h2><p className={muted}>{t('chartNote')}</p></div>
        <ol className="flex h-52 items-end gap-3 border-b border-[#d9c5b6] dark:border-gray-700">
          {history.map(item => {
            const value = signed(item.profit) > ZERO ? signed(item.profit) : ZERO; // una pérdida se dibuja en cero; la cifra sí sale
            const height = peak === ZERO ? 0 : Number(value * BigInt(150) / peak);
            return <li key={item.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[11px] tabular-nums text-[#6d5545] dark:text-gray-300" aria-hidden="true">{compact(item.profit, locale)}</span>
              <span aria-hidden="true" className={`w-full max-w-11 rounded-t-lg ${item.month === month ? 'bg-[#654838] dark:bg-[#c9a98f]' : 'bg-[#d9c5b6] dark:bg-gray-600'}`} style={{ height: `${Math.max(height, 2)}px` }} />
              <span className="sr-only">{monthName(item.month, 'long')}: {money(item.profit)}</span>
            </li>;
          })}
        </ol>
        <div aria-hidden="true" className="-mt-2 flex gap-3">
          {history.map(item => <span key={item.month} className="flex-1 text-center text-xs capitalize text-[#6d5545] dark:text-gray-300">{monthName(item.month, 'short').replace('.', '')}</span>)}
        </div>
      </section>

      <section className={`${card} space-y-4`} aria-labelledby="por-casa">
        <div><h2 id="por-casa" className={heading}>{t('byHouseTitle', { month: monthName(month, 'long') })}</h2><p className={muted}>{t('byHouseNote')}</p></div>
        {!current.rows.length ? <p className={muted}>{t('empty')}</p> :
          <div className="overflow-x-auto rounded-xl border border-[#eadccf] dark:border-gray-700">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-[#f6eee6] text-xs text-[#6d5545] dark:bg-gray-800 dark:text-gray-300"><tr>
                <th scope="col" className="px-3 py-2 text-left">{t('house')}</th>
                <th scope="col" className="px-3 py-2 text-right">{t('incomeShort')}</th>
                <th scope="col" className="px-3 py-2 text-right">{t('expensesShort')}</th>
                <th scope="col" className="px-3 py-2 text-right">{t('commissions')}</th>
                <th scope="col" className="px-3 py-2 text-right">{t('profit')}</th>
              </tr></thead>
              <tbody>{current.rows.map(row => <tr key={row.propertyId} className="border-t border-[#eadccf] dark:border-gray-700">
                <th scope="row" className="px-3 py-2 text-left font-medium">{row.title}</th>
                <td className={num}>{cell(row.income)}</td>
                <td className={num}>{cost(plus(row.expenses, row.maintenance))}</td>
                <td className={num}>{cost(row.commissions)}</td>
                <td className={`${num} font-semibold`}>{cell(row.profit)}</td>
              </tr>)}</tbody>
              <tfoot className="bg-[#f6eee6] font-semibold dark:bg-gray-800"><tr className="border-t border-[#eadccf] dark:border-gray-700">
                <th scope="row" className="px-3 py-2 text-left">{t('total')}</th>
                <td className={num}>{cell(totals.income)}</td>
                <td className={num}>{cost(plus(totals.expenses, totals.maintenance))}</td>
                <td className={num}>{cost(totals.commissions)}</td>
                <td className={num} data-testid="earnings-total-profit">{cell(totals.profit)}</td>
              </tr></tfoot>
            </table>
          </div>}
        <p className="text-xs text-[#6d5545] dark:text-gray-300">{t('currencyNote')}</p>
        <div className="flex flex-wrap gap-2">
          <a href={download} download className={pill}>{t('downloadExcel')}</a>
          <a href={`${download}&format=pdf`} download className={pill}>{t('downloadPdf')}</a>
        </div>
      </section>
    </div>

    <section id="casas" className="scroll-mt-24 space-y-3">
      <h2 className={heading}>{t('housesTitle')}</h2>
      <p className={muted}>{t('intro')}</p>
      {!houses.length && <p>{t('empty')}</p>}
      <ul className="grid gap-3 md:grid-cols-2">
        {houses.map(house => <li key={house.id} className={card}>
          <p className="font-semibold">{locale === 'en' ? house.titleEn : locale === 'fr' ? house.titleFr : house.titleEs}</p>
          <p className={muted}>{panel(house.published ? 'published' : 'draft')}{house.managerName ? ` · ${t('managedBy', { name: house.managerName })}` : ''}</p>
          <SellerAssignments propertyId={house.id} options={sellers.get(house.id) ?? []} />
        </li>)}
      </ul>
    </section>
  </section>;
}

/** Si las ganancias fallan, «Mis casas» se muestra igual (solicitudes y casas), con aviso; el error queda en el log. */
function earningsOrNull(load: Promise<LandlordEarningsView>) {
  return load.catch(error => { console.error('No se pudieron calcular las ganancias del propietario:', error); return null; });
}
const plus = (a: string, b: string) => centsToAmount(toCents(a) + toCents(b));
/** Etiqueta corta de la gráfica: $48.3 k. */
function compact(value: string, locale: string) {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'MXN', currencyDisplay: 'narrowSymbol', notation: 'compact', maximumFractionDigits: 1 }).format(Number(value));
}
