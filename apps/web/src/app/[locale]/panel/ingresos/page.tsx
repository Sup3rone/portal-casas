// T-5742: «Ingresos Airbnb» del dueño (COLLABORATOR). Sube el CSV de «Cobros pendientes», ve por mes lo pagado, lo
// que falta por cobrar y lo estimado (reservas del iCal que aún no llegan en un CSV). Otros roles (ADMIN incluido) → 404.
// «Pagado según fecha»: no existe CSV de pagos completados; se da por pagado cuando su fecha de pago ya pasó.
import { getTranslations } from 'next-intl/server';
import { inquiryToday } from '@/lib/inquiry-validation';
import { reportPage } from '@/lib/monthly-report-service';
import { loadAirbnbIncome } from '@/lib/airbnb-income-service';
import { centsToDecimal, parseRates, type AirbnbRates, type IncomeMonth, type IncomeStatus } from '@/lib/airbnb-income';
import { formatMoney } from '@/lib/booking-breakdown';
import { inputClass, buttonClass } from '@/components/panel/request';
import { AirbnbCsvUpload, ListingPropertySelect } from '@/components/panel/AirbnbIncomeControls';

const card = 'rounded-2xl border bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900';
const num = 'p-2 text-right tabular-nums whitespace-nowrap';
// Paleta categórica validada (skill dataviz, slots 1–3): pagado azul, por cobrar naranja, estimado aqua con rayado.
const series = [
  { key: 'paid', fill: 'fill-[#257de0] dark:fill-[#338ced]', swatch: 'bg-[#257de0] dark:bg-[#338ced]' },
  { key: 'pending', fill: 'fill-[#f47230] dark:fill-[#e76624]', swatch: 'bg-[#f47230] dark:bg-[#e76624]' },
  { key: 'estimated', fill: 'fill-[url(#estimated-hatch)]', swatch: 'bg-[#00b894] dark:bg-[#00a888]' },
] as const;
const badge: Record<IncomeStatus, string> = {
  paid: 'bg-blue-100 text-blue-900 dark:bg-blue-900/50 dark:text-blue-100',
  pending: 'bg-orange-100 text-orange-900 dark:bg-orange-900/50 dark:text-orange-100',
  confirmed: 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100',
  estimated: 'bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100',
};

/** Barras apiladas por mes de pago (función, no componente: las pruebas leen el árbol). */
function monthlyChart(months: IncomeMonth[], label: (month: string) => string, money: (cents: number) => string, names: Record<string, string>, title: string) {
  const width = 640, height = 220, top = 12, bottom = 28, gap = 2;
  const max = Math.max(1, ...months.map(month => Math.max(0, month.paid) + Math.max(0, month.pending) + Math.max(0, month.estimated)));
  const slot = width / Math.max(months.length, 1), bar = Math.min(48, slot * 0.6);
  const scale = (cents: number) => (height - top - bottom) * Math.max(0, cents) / max;
  return <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} className="h-auto w-full" data-income-chart="">
    <defs><pattern id="estimated-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="6" className="fill-[#00b894] dark:fill-[#00a888]" /><line x1="0" y1="0" x2="0" y2="6" stroke="white" strokeWidth="2" strokeOpacity="0.5" /></pattern></defs>
    <line x1="0" x2={width} y1={height - bottom} y2={height - bottom} className="stroke-gray-300 dark:stroke-gray-600" />
    {months.map((month, index) => {
      const x = index * slot + (slot - bar) / 2;
      let y = height - bottom;
      return <g key={month.month}>
        {series.map(({ key, fill }) => {
          const h = scale(month[key]);
          if (h <= 0) return null;
          y -= h;
          const rect = <rect key={key} x={x} y={y} width={bar} height={Math.max(0, h - gap)} rx="4" className={fill}>
            <title>{`${label(month.month)} · ${names[key]}: ${money(month[key])}`}</title></rect>;
          return rect;
        })}
        <text x={index * slot + slot / 2} y={height - 8} textAnchor="middle" className="fill-gray-600 text-[11px] dark:fill-gray-300">{label(month.month)}</text>
      </g>;
    })}
  </svg>;
}

export default async function AirbnbIncomePage({ params, searchParams }: {
  params: Promise<{ locale: string }>; searchParams: Promise<Partial<Record<keyof AirbnbRates, string>>>;
}) {
  const owner = await reportPage();
  const { locale } = await params, query = await searchParams;
  const t = await getTranslations({ locale, namespace: 'airbnbIncome' });
  const rates = parseRates(query), today = inquiryToday();
  const { income, imports, listings, properties, propertyTitles } = await loadAirbnbIncome(owner, today, rates, locale);
  const money = (cents: number | null) => cents == null ? '—' : formatMoney(centsToDecimal(cents), locale);
  const cell = (cents: number | null) => money(cents).replace(/\s*MXN$/, '');
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const day = (value: string | null) => value ? date.format(new Date(`${value}T00:00:00Z`)) : '—';
  const monthName = new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const monthLabel = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`));
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
  const names = { paid: t('status.paid'), pending: t('toCollect'), estimated: t('status.estimated') };
  const unassigned = listings.filter(listing => !listing.propertyId).length;

  return <section className="space-y-6">
    <div><h1 className="text-3xl font-semibold">{t('title')}</h1><p className="mt-1 text-gray-600 dark:text-gray-300">{t('intro')}</p></div>

    <section className={`${card} space-y-3`}>
      <h2 className="text-xl font-semibold">{t('importTitle')}</h2>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('importHelp')}</p>
      <AirbnbCsvUpload />
      {imports.length > 0 && <ul className="space-y-1 text-sm text-gray-600 dark:text-gray-300" data-imports="">
        {imports.map(item => <li key={item.id} className="break-words">{t('importLine', { file: item.filename, date: stamp.format(item.createdAt), rows: item.rowCount, total: formatMoney(String(item.total), locale) })}</li>)}
      </ul>}
    </section>

    <dl className={`${card} grid grid-cols-2 gap-4 sm:grid-cols-4`}>
      {([['paid', income.totals.paid], ['pending', income.totals.pending], ['estimated', income.totals.estimated], ['net', income.totals.net]] as const)
        .map(([key, value]) => <div key={key}><dt className="text-sm text-gray-600 dark:text-gray-300">{t(`totals.${key}`)}</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid={`income-${key}`}>{money(value)}</dd></div>)}
    </dl>

    {income.months.length > 0 && <section className={`${card} space-y-3`}>
      <h2 className="text-xl font-semibold">{t('chartTitle')}</h2>
      <ul className="flex flex-wrap gap-4 text-sm">{series.map(({ key, swatch }) =>
        <li key={key} className="flex items-center gap-2"><span aria-hidden="true" className={`inline-block size-3 rounded-sm ${swatch}`} />{names[key]}</li>)}</ul>
      {monthlyChart(income.months, monthLabel, cents => money(cents), names, t('chartTitle'))}
      <table className="sr-only"><caption>{t('chartTitle')}</caption>
        <thead><tr><th scope="col">{t('month')}</th>{series.map(({ key }) => <th key={key} scope="col">{names[key]}</th>)}</tr></thead>
        <tbody>{income.months.map(month => <tr key={month.month}><th scope="row">{monthLabel(month.month)}</th>
          {series.map(({ key }) => <td key={key}>{money(month[key])}</td>)}</tr>)}</tbody></table>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('chartNote')}</p>
    </section>}

    {listings.length > 0 && <section className={`${card} space-y-3`} data-listings="">
      <h2 className="text-xl font-semibold">{t('listingsTitle')}</h2>
      <p className="text-sm text-gray-600 dark:text-gray-300">{unassigned ? t('listingsPending', { count: unassigned }) : t('listingsHelp')}</p>
      <div className="grid gap-4 sm:grid-cols-2">{listings.map(listing =>
        <ListingPropertySelect key={listing.id} id={listing.id} listingName={listing.listingName} propertyId={listing.propertyId} properties={properties} />)}</div>
    </section>}

    <section className={`${card} space-y-3`}>
      <h2 className="text-xl font-semibold">{t('reservationsTitle')}</h2>
      {!income.reservations.length ? <p className="text-gray-600 dark:text-gray-300">{t('empty')}</p> : <>
        <div className="overflow-x-auto"><table className="w-full min-w-[60rem] text-left text-sm">
          <thead><tr className="text-gray-600 dark:text-gray-300">
            {(['stay', 'guest', 'payout', 'gross', 'serviceFee', 'hostTax', 'withholdings', 'net'] as const).map(key =>
              <th key={key} scope="col" className={`p-2 align-bottom ${['stay', 'guest', 'payout'].includes(key) ? '' : 'text-right'}`}>{t(`columns.${key}`)}</th>)}
          </tr></thead>
          <tbody>{income.reservations.map(item => <tr key={item.key} data-status={item.status} className="border-t align-top dark:border-gray-700">
            <td className="p-2"><span className="block whitespace-nowrap">{day(item.startDate)} – {day(item.endDate)}</span>
              <span className="block break-words text-xs text-gray-600 dark:text-gray-300">
                {(item.propertyId && propertyTitles.get(item.propertyId)) || item.listingName || t('unassigned')}{item.confirmationCode ? ` · ${item.confirmationCode}` : ''}</span></td>
            <td className="p-2 break-words">{item.guestName ?? '—'}</td>
            <td className="p-2 whitespace-nowrap">{day(item.payoutDate)}
              <span className={`mt-1 block w-fit rounded px-1 text-xs ${badge[item.status]}`}>{t(`status.${item.status}`)}{item.estimateSource ? ` · ${t(`estimateSource.${item.estimateSource}`)}` : ''}</span></td>
            <td className={num}>{cell(item.gross)}</td>
            <td className={num}>{item.serviceFee == null ? '—' : cell(-item.serviceFee)}</td>
            <td className={num}>{item.net == null ? '—' : cell(item.hostTax)}</td>
            <td className={num}>{item.net == null ? '—' : cell(item.vatWithholding + item.isrWithholding + item.other)}</td>
            <td className={`${num} font-semibold`}>{cell(item.net)}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="text-sm text-gray-600 dark:text-gray-300">{t('amountsNote')}</p>
      </>}
    </section>

    <form method="get" className={`${card} space-y-3`} data-rates="">
      <h2 className="text-xl font-semibold">{t('ratesTitle')}</h2>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('ratesHelp')}</p>
      <div className="grid gap-4 sm:grid-cols-4">{(['serviceFee', 'hostTax', 'vatWithholding', 'isrWithholding'] as const).map(key =>
        <label key={key} className="block space-y-1"><span>{t(`rates.${key}`)}</span>
          <input type="number" name={key} min="0" max="100" step="0.01" inputMode="decimal" defaultValue={rates[key]} className={inputClass} /></label>)}</div>
      <button type="submit" className={buttonClass}>{t('ratesApply')}</button>
    </form>
  </section>;
}
