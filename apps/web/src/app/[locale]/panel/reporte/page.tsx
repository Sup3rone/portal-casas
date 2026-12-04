// T-4739: «Reporte mensual» del COLABORADOR — reservas del mes de sus propiedades, agrupadas por propiedad,
// con desglose y comisión; descarga Excel; destinatarios del envío automático y bitácora de envíos.
// Otros roles (ADMIN incluido: solo administra funcionalidades) → 404. Sin paginación: la consulta ya está
// acotada a un mes y a las propiedades del colaborador.
import { getTranslations } from 'next-intl/server';
import { inquiryToday } from '@/lib/inquiry-validation';
import { isMonth, previousMonth } from '@/lib/monthly-report';
import { getReportEmails, listDeliveries, loadMonthlyReport, reportPage, reportPartnerOptions } from '@/lib/monthly-report-service';
import { formatMoney } from '@/lib/booking-breakdown';
import { inputClass, buttonClass } from '@/components/panel/request';
import { ReportRecipientsForm, SendReportButton } from '@/components/panel/MonthlyReportControls';
import { loadExpenseReport } from '@/lib/expense-report-service';
import { Link } from '@/i18n/navigation';
import { centsToDecimal } from '@/lib/airbnb-income';

// T-5707: presentación según el lienzo del rediseño (tarjetas, una sola descarga Excel/PDF, cifras alineadas y la moneda
// una vez por tabla). Mismos datos, filtros, enlaces y permisos.
const card = 'rounded-2xl border bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900';
const num = 'p-2 text-right tabular-nums whitespace-nowrap';
const menu = 'inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full border border-[#8a7f70] bg-white px-4 text-sm font-semibold text-[#2b2722] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 [&::-webkit-details-marker]:hidden';
const menuItem = 'flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-[#f3f0ea] dark:hover:bg-gray-800';
// Función (no componente) para que los enlaces queden en el árbol que leen las pruebas del reporte.
function downloadMenu({ label, excel, pdf, excelLabel, pdfLabel }: { label: string; excel: string; pdf: string; excelLabel: string; pdfLabel: string }) {
  return <details className="relative">
    <summary className={menu}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>{label} <span className="font-normal text-gray-600 dark:text-gray-300">Excel · PDF</span></summary>
    <div className="absolute right-0 z-20 mt-2 min-w-52 rounded-xl border bg-white p-2 shadow-lg dark:border-gray-700 dark:bg-gray-900">
      <a href={excel} className={menuItem} download>{excelLabel}</a><a href={pdf} className={menuItem} download>{pdfLabel}</a>
    </div>
  </details>;
}

export default async function MonthlyReportPage({ params, searchParams }: {
  params: Promise<{ locale: string }>; searchParams: Promise<{ month?: string; partner?: string }>;
}) {
  const manager = await reportPage();
  const { locale } = await params, query = await searchParams;
  const t = await getTranslations({ locale, namespace: 'monthlyReport' });
  const month = isMonth(query.month) ? query.month : previousMonth(inquiryToday());
  const partnerOptions = await reportPartnerOptions(manager);
  const partner = partnerOptions.some(option => option.id === query.partner) ? query.partner! : null;
  const [report, recipients, deliveries, expenses] = await Promise.all([
    loadMonthlyReport(manager, month, partner, locale), getReportEmails(manager.id), listDeliveries(manager.id),
    loadExpenseReport(manager, month, locale)]); // T-5248 (fase 3): gastos y mantenimientos del mismo mes
  const e = await getTranslations({ locale, namespace: 'expenseReport' });
  const a = await getTranslations({ locale, namespace: 'airbnbIncome' }); // T-5742
  const cents = (value: number | null) => value == null ? '—' : cell(centsToDecimal(value));
  const expensesDownload = `/api/panel/reports/expenses?${new URLSearchParams({ month, locale })}`;
  const expensesPdf = `${expensesDownload}&format=pdf`; // T-5417
  const money = (value: string | null) => formatMoney(value, locale);
  const cell = (value: string | null) => money(value).replace(/\s*MXN$/, ''); // la moneda va una vez, en la nota de la tabla
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const day = (value: string) => date.format(new Date(`${value}T00:00:00Z`));
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
  const download = `/api/panel/reports/monthly?${new URLSearchParams({ month, locale, ...(partner ? { partner } : {}) })}`;
  const downloadPdf = `${download}&format=pdf`; // T-5417
  const lastFailure = deliveries.find(delivery => delivery.status === 'failed');
  const failedLatest = deliveries[0]?.status === 'failed';
  const columns = ['checkIn', 'guest', 'referredBy', 'rent', 'cleaning', 'taxes', 'total', 'percent', 'commission'] as const;

  return <section className="space-y-6">
    <div><h1 className="text-3xl font-semibold">{t('title')}</h1><p className="mt-1 text-gray-600 dark:text-gray-300">{t('intro')}</p></div>
    {failedLatest && lastFailure && <p role="alert" className="rounded-lg border border-red-700 p-3 text-red-800 dark:border-red-400 dark:text-red-300">
      {t('lastFailed', { month: lastFailure.month, error: lastFailure.error ?? '' })}</p>}

    <form className="flex flex-wrap items-end gap-4" method="get">
      <label className="block space-y-1"><span>{t('month')}</span><input type="month" name="month" defaultValue={month} required className={inputClass} /></label>
      <label className="block space-y-1"><span>{t('partnerFilter')}</span>
        <select name="partner" defaultValue={partner ?? ''} className={inputClass}><option value="">{t('allPartners')}</option>
          {partnerOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
      <button type="submit" className={buttonClass}>{t('apply')}</button>
      <div className="ml-auto">{downloadMenu({ label: t('downloadMenu'), excel: download, pdf: downloadPdf, excelLabel: t('download'), pdfLabel: t('downloadPdf') })}</div>
    </form>

    <dl className={`${card} grid grid-cols-2 gap-4 sm:grid-cols-4`}>
      {([['bookingsCount', String(report.totals.bookings)], ['total', money(report.totals.total)], ['taxes', money(report.totals.taxes)], ['commission', money(report.totals.commission)]] as const)
        .map(([key, value]) => <div key={key}><dt className="text-sm text-gray-600 dark:text-gray-300">{t(key)}</dt><dd className="mt-1 text-2xl font-bold tabular-nums" data-testid={`total-${key}`}>{value}</dd></div>)}
    </dl>

    {!report.groups.length && <p className={`${card} text-center text-gray-600 dark:text-gray-300`}>{t('empty', { month })} <Link href="/panel/calendario" className="font-semibold text-[#2b2722] underline dark:text-gray-100">{t('viewCalendar')}</Link></p>}
    {report.groups.map(group => <section key={group.propertyId} className={`${card} space-y-2`}>
      <h2 className="break-words text-xl font-semibold">{group.propertyTitle}</h2>
      <div className="overflow-x-auto"><table className="w-full min-w-[56rem] text-left text-sm">
        <thead><tr className="text-gray-600 dark:text-gray-300">{columns.map(key => <th key={key} scope="col" className={`p-2 align-bottom ${['checkIn', 'guest', 'referredBy'].includes(key) ? '' : 'text-right'}`}>{t(key)}</th>)}</tr></thead>
        <tbody>
          {group.lines.map(line => <tr key={`${line.id}-${line.kind}`} className="border-t align-top dark:border-gray-700">
            <td className="p-2 whitespace-nowrap">{day(line.startDate)} – {day(line.endDate)}
              <span className="block text-xs text-gray-600 dark:text-gray-300">{t('nightsLabel', { here: line.nightsThisMonth, total: line.nights })}</span>
              {line.kind === 'continuation'
                ? <span className="mt-1 block rounded bg-amber-100 px-1 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{t('continuation', { month: line.countedIn })}</span>
                : line.nightsOtherMonths > 0 && <span className="mt-1 block rounded bg-amber-100 px-1 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                  {t('crossesNext', { here: line.nightsThisMonth, total: line.nights, next: line.nightsOtherMonths })}</span>}
            </td>
            <td className="p-2 break-words">{line.guestName ?? '—'}</td>
            <td className="p-2 break-words">{line.referredBy ?? '—'}</td>
            <td className={num}>{cell(line.rentAmount)}</td>
            <td className={num}>{cell(line.cleaningCost)}</td>
            <td className={num}>{cell(line.taxes)}</td>
            <td className={num}>{cell(line.total)}</td>
            <td className={num}>{line.kind === 'entry' && line.commissionPercent != null ? `${line.commissionPercent} %` : '—'}</td>
            <td className={num}>{cell(line.commission)}</td>
          </tr>)}
          {/* T-5677: limpieza/preparación deducida del iCal; sin importes ni comisión. */}
          {group.cleaning.map(line => <tr key={`${line.id}-cleaning`} data-cleaning="" className="border-t align-top bg-teal-50 dark:border-gray-700 dark:bg-teal-950/40">
            <td className="p-2 whitespace-nowrap">{day(line.startDate)} – {day(line.endDate)}
              <span className="mt-1 block rounded bg-teal-100 px-1 text-xs text-teal-900 dark:bg-teal-900/50 dark:text-teal-100">{t('cleaningRow')}</span>
            </td>
            <td className="p-2 text-gray-600 dark:text-gray-300" colSpan={8}>{t('cleaningNights', { count: line.nightsThisMonth })}</td>
          </tr>)}
          <tr className="border-t font-semibold dark:border-gray-700">
            <td className="p-2" colSpan={3}>{t('subtotal', { property: group.propertyTitle })}{group.cleaningNights > 0 && <span className="block text-xs font-normal">{t('cleaningNights', { count: group.cleaningNights })}</span>}</td>
            <td className={num}>{cell(group.totals.rentAmount)}</td><td className={num}>{cell(group.totals.cleaningCost)}</td>
            <td className={num}>{cell(group.totals.taxes)}</td><td className={num}>{cell(group.totals.total)}</td>
            <td className="p-2" /><td className={num}>{cell(group.totals.commission)}</td>
          </tr>
        </tbody>
      </table></div>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('amountsNote')}</p>
    </section>)}

    {/* T-5742: Airbnb aparte de las reservas de la página, por mes de pago (importes del CSV de cobros). */}
    {report.airbnbFailed && <p role="alert" data-airbnb-failed="" className={`${card} text-red-800 dark:text-red-300`}>{a('reportFailed')}</p>}
    {report.airbnb && report.airbnb.lines.length > 0 && <section data-airbnb-report="" className={`${card} space-y-2`}>
      <h2 className="text-xl font-semibold">{a('reportSection')}</h2>
      {report.airbnb.totals.estimatedCount > 0 && <p data-airbnb-estimated-note="" className="rounded border border-teal-300 bg-teal-50 p-2 text-sm text-teal-900 dark:border-teal-700 dark:bg-teal-900/40 dark:text-teal-100">
        {a('reportEstimatedBanner', { count: report.airbnb.totals.estimatedCount })}</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[56rem] text-left text-sm">
        <thead><tr className="text-gray-600 dark:text-gray-300">
          {(['stay', 'guest', 'payout', 'gross', 'serviceFee', 'hostTax', 'withholdings', 'net'] as const).map(key =>
            <th key={key} scope="col" className={`p-2 align-bottom ${['stay', 'guest', 'payout'].includes(key) ? '' : 'text-right'}`}>{a(`columns.${key}`)}</th>)}
        </tr></thead>
        <tbody>
          {report.airbnb.lines.map(line => <tr key={line.key} data-airbnb-status={line.status} className="border-t align-top dark:border-gray-700">
            <td className="p-2"><span className="block whitespace-nowrap">{line.startDate ? day(line.startDate) : '—'} – {line.endDate ? day(line.endDate) : '—'}</span>
              <span className="block break-words text-xs text-gray-600 dark:text-gray-300">{line.propertyTitle ?? a('unassigned')}{line.confirmationCode ? ` · ${line.confirmationCode}` : ''}</span></td>
            <td className="p-2 break-words">{line.guestName ?? '—'}</td>
            <td className="p-2 whitespace-nowrap">{day(line.payoutDate)}<span className="mt-1 block w-fit rounded bg-rose-100 px-1 text-xs text-rose-900 dark:bg-rose-900/50 dark:text-rose-100">Airbnb · {line.status === 'estimated' ? a('reportLabel.estimated') : a('reportLabel.csv', { status: a(`status.${line.status}`) })}{line.estimateSource ? ` · ${a(`estimateSource.${line.estimateSource}`)}` : ''}</span></td>
            <td className={num}>{cents(line.gross)}</td>
            <td className={num}>{line.serviceFee == null ? '—' : cents(-line.serviceFee)}</td>
            <td className={num}>{line.net == null ? '—' : cents(line.hostTax)}</td>
            <td className={num}>{line.net == null ? '—' : cents(line.withholdings)}</td>
            <td className={num}>{cents(line.net)}</td>
          </tr>)}
          <tr className="border-t font-semibold dark:border-gray-700">
            <td className="p-2" colSpan={3}>{a('reportTotal', { count: report.airbnb.totals.count })}</td>
            <td className={num}>{cents(report.airbnb.totals.gross)}</td><td className={num}>{cents(-report.airbnb.totals.serviceFee)}</td>
            <td className={num}>{cents(report.airbnb.totals.hostTax)}</td><td className={num}>{cents(report.airbnb.totals.withholdings)}</td>
            <td className={num} data-testid="airbnb-net">{cents(report.airbnb.totals.net)}</td>
          </tr>
          {report.airbnb.totals.estimatedCount > 0 && <tr className="text-gray-600 dark:text-gray-300">
            <td className="p-2" colSpan={7}>{a('reportEstimated', { count: report.airbnb.totals.estimatedCount })}</td><td className={num}>{cents(report.airbnb.totals.estimated)}</td></tr>}
        </tbody>
      </table></div>
      <p className="text-sm text-gray-600 dark:text-gray-300">{a('reportNote')} <Link href="/panel/ingresos" className="font-semibold text-[#2b2722] underline dark:text-gray-100">{a('navTitle')}</Link></p>
    </section>}

    {/* T-5248 (fase 3): gastos y mantenimientos del mes, por casa, con su Excel. */}
    <section data-expense-report="" className={`${card} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-semibold">{e('title', { month })}</h2>
        {downloadMenu({ label: t('downloadMenu'), excel: expensesDownload, pdf: expensesPdf, excelLabel: e('download'), pdfLabel: e('downloadPdf') })}
      </div>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {([['paid', money(expenses.totals.paid)], ['pending', money(expenses.totals.pending)], ['maintenances', String(expenses.totals.maintenances)], ['overBudget', String(expenses.totals.overBudget)]] as const)
          .map(([key, value]) => <div key={key}><dt className="text-sm text-gray-600 dark:text-gray-300">{e(`totals.${key}`)}</dt><dd className="mt-1 text-xl font-bold tabular-nums" data-testid={`expense-${key}`}>{value}</dd></div>)}
      </dl>
      {!expenses.groups.length ? <p>{e('empty', { month })}</p> : <div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-sm">
        <thead><tr className="text-gray-600 dark:text-gray-300">{(['property', 'payments', 'paid', 'pending', 'maintenances', 'actualCost'] as const).map(key => <th key={key} scope="col" className={`p-2 ${key === 'property' ? '' : 'text-right'}`}>{e(`columns.${key}`)}</th>)}</tr></thead>
        <tbody>{expenses.groups.map(group => <tr key={group.propertyId} className="border-t dark:border-gray-700">
          <td className="p-2 break-words">{group.propertyTitle}</td><td className={num}>{group.totals.payments}</td>
          <td className={num}>{cell(group.totals.paid)}</td><td className={num}>{cell(group.totals.pending)}</td>
          <td className={num}>{group.totals.maintenances}{group.totals.overBudget > 0 && <span className="ml-2 text-red-800 dark:text-red-300">{e('overBudgetCount', { count: group.totals.overBudget })}</span>}</td>
          <td className={`${num} font-bold`}>{cell(group.totals.actualCost)}</td>
        </tr>)}</tbody>
      </table></div>}
      {expenses.groups.length > 0 && <p className="text-sm text-gray-600 dark:text-gray-300">{t('amountsNote')}</p>}
    </section>

    <section className={`${card} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{t('autoTitle')}</h2>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${recipients.length ? 'bg-[#e6f0ea] text-[#2f5d4a] dark:bg-[#20352b] dark:text-[#cfe6d8]' : 'bg-[#e9e4db] text-[#2b2722] dark:bg-gray-800 dark:text-gray-100'}`}>{recipients.length ? t('autoActive', { count: recipients.length }) : t('autoInactive')}</span></div>
      <p className="text-gray-600 dark:text-gray-300">{t('autoIntro')}</p>
      <ReportRecipientsForm initial={recipients} />
      <SendReportButton month={month} disabled={!recipients.length} />
      {!recipients.length && <p className="text-sm">{t('noRecipients')}</p>}
      <div className="space-y-2 border-t pt-4 dark:border-gray-700">
      <h3 className="text-lg font-semibold">{t('deliveriesTitle')}</h3>
      {!deliveries.length ? <p>{t('noDeliveries')}</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr>{(['when', 'month', 'trigger', 'status', 'recipients'] as const).map(key => <th key={key} scope="col" className="p-2">{t(`delivery.${key}`)}</th>)}</tr></thead>
        <tbody>{deliveries.map(delivery => <tr key={delivery.id} className="border-t dark:border-gray-700">
          <td className="p-2 whitespace-nowrap">{stamp.format(new Date(delivery.createdAt))}</td><td className="p-2">{delivery.month}</td>
          <td className="p-2">{t(`delivery.${delivery.trigger}`)}</td>
          <td className={`p-2 ${delivery.status === 'failed' ? 'text-red-800 dark:text-red-300' : ''}`}>{t(`delivery.${delivery.status}`)}{delivery.error ? ` · ${delivery.error}` : ''}</td>
          <td className="p-2 break-all">{(delivery.recipients ?? []).join(', ') || '—'}</td>
        </tr>)}</tbody>
      </table></div>}
      </div>
    </section>
  </section>;
}
