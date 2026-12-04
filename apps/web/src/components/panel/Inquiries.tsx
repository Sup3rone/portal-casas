'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import Image from 'next/image';
import MessageModal, { type MessageData } from '@/components/MessageModal';
import { panelRequest, panelErrorKey, inputClass } from './request';

export type Inquiry = { id: string; name: string; email: string; phone: string | null; body: string; read: boolean; createdAt: string; propertyId: string; title: string; startDate: string | null; endDate: string | null;
  isPast?: boolean; userId?: string | null; slug?: string; photoUrl?: string | null; rentalType?: string; weekdayPrice?: number | null; weekendPrice?: number | null; seasonalPrice?: boolean; referredBy?: string | null; lang?: string | null };

function dateOnly(value: string | null) {
  const day = value?.match(/^(\d{4}-\d{2}-\d{2})(?:$|T| )/)?.[1];
  if (!day) return null;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? date : null;
}
export function inquiryEstimate(row: Inquiry) {
  const start = dateOnly(row.startDate), end = dateOnly(row.endDate);
  const nights = start && end ? (end.getTime() - start.getTime()) / 86_400_000 : 0;
  if (nights <= 0) return { start, end, nights: null, total: null };
  // Solo tarifa nocturna uniforme y sin temporada en el rango; no recrear cotización.
  const price = row.weekdayPrice;
  const total = row.rentalType === 'nocturna' && !row.seasonalPrice && typeof price === 'number'
    && Number.isFinite(price) && price >= 0 && price === row.weekendPrice ? nights * price : null;
  return { start, end, nights, total };
}
export default function Inquiries({ rows }: { rows: Inquiry[] }) {
  const t = useTranslations('panel'), locale = useLocale(), router = useRouter();
  const referrals = useTranslations('referrals');
  const [property, setProperty] = useState(''), [status, setStatus] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<MessageData | null>(null);
  useEffect(() => {
    if (!selected) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSelected(null);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [selected]);
  function open(row: Inquiry) {
    setSelected({ ...row, propertyName: row.title, propertySlug: row.slug ?? '', userId: row.userId ?? null });
  }
  function complete() { setSelected(null); router.refresh(); }
  const properties = [...new Map(rows.map(row => [row.propertyId, row.title])).entries()];
  const filtered = rows.filter(row => (!property || row.propertyId === property) && (status === 'unread' ? !row.read : status === 'pending' ? !row.isPast && inquiryEstimate(row).nights !== null : true));
  const current = filtered.filter(row => !row.isPast);
  const past = filtered.filter(row => row.isPast).sort((a, b) => (b.endDate ?? '').localeCompare(a.endDate ?? ''));
  const dateFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const currencyLocale = locale === 'en' ? 'en-GB' : locale === 'fr' ? 'fr-FR' : 'es-MX';
  async function mark(id: string) {
    setBusy(id); setError('');
    try { await panelRequest('/api/messages/read', 'POST', { id }); router.refresh(); }
    catch (error) { setError(panelErrorKey(error, 'markReadError')); }
    finally { setBusy(null); }
  }
  // T-5706: Bandeja (lienzo del rediseño): estado como grupo de opciones, filtro por propiedad y filas con lo nuevo
  // marcado (punto + nombre en negrita) y lo leído neutro. La fila entera abre el detalle (sin botones anidados).
  const scoped = rows.filter(row => !property || row.propertyId === property);
  const tabs: [string, string, number][] = [['', t('all'), scoped.length], ['unread', t('unread'), scoped.filter(row => !row.read).length],
    ['pending', t('inboxPending'), scoped.filter(row => !row.isPast && inquiryEstimate(row).nights !== null).length]];
  const chip = 'rounded-full bg-[#e9e4db] px-2 py-0.5 text-xs font-bold text-[#2b2722] dark:bg-gray-800 dark:text-gray-100';
  return <section className="space-y-5">
    <div>
      <h1 className="text-3xl font-semibold">{t('inboxTitle')}</h1>
      <p className="mt-1 text-gray-600 dark:text-gray-300">{t('inboxSummary', { total: rows.length, unread: rows.filter(row => !row.read).length })}</p>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      <fieldset className="flex flex-wrap gap-1 rounded-3xl bg-[#e9e4db] p-1 dark:bg-gray-800"><legend className="sr-only">{t('filterStatus')}</legend>
        {tabs.map(([value, label, count]) => <label key={value || 'all'} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-[#2b2722] has-[:checked]:bg-[#2b2722] has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#8a7f70] dark:text-gray-100 dark:has-[:checked]:bg-gray-100 dark:has-[:checked]:text-gray-900">
          <input type="radio" name="inbox-status" value={value} checked={status === value} onChange={() => setStatus(value)} className="sr-only" />{label} <span className="tabular-nums">{count}</span>
        </label>)}
      </fieldset>
      <label className="flex w-full flex-col gap-1 text-sm font-semibold sm:ml-auto sm:w-auto sm:min-w-56">{t('filterProperty')}<select value={property} onChange={event => setProperty(event.target.value)} className={inputClass}>
        <option value="">{t('all')}</option>{properties.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
    </div>
    {!filtered.length && <p>{t('emptyMessages')}</p>}
    {[current, past].map((group, index) => group.length > 0 && <section key={index} className="space-y-3">
      {index === 1 && <h2 className="pt-2 text-2xl font-semibold">{t('pastInquiries')}</h2>}
      {group.map(row => {
      const estimate = inquiryEstimate(row);
      return <article key={row.id} role="button" tabIndex={0} onClick={() => open(row)}
        onKeyDown={event => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault(); open(row);
          }
        }} className="flex cursor-pointer flex-wrap items-center gap-3 rounded-2xl sm:gap-4 border bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <span className="flex w-2.5 flex-none justify-center">{!row.read && <span role="img" aria-label={t('inboxUnreadDot')} className="block h-2.5 w-2.5 rounded-full bg-[#8a4b1f]" />}</span>
      <div className="flex h-12 w-12 flex-none items-center justify-center overflow-hidden rounded-xl sm:h-16 sm:w-16 bg-[#e1dace] text-center text-xs text-[#5c554b] dark:bg-gray-800 dark:text-gray-300">
        {row.photoUrl ? <Image src={row.photoUrl} alt={row.title} width={64} height={64} unoptimized loading="lazy" className="h-full w-full object-cover" /> : t('emptyPhotos')}
      </div>
      <div className="min-w-0 flex-[1_1_180px] space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className={`break-words ${row.read ? 'font-semibold' : 'font-extrabold'}`}>{row.name}</span>
          <a href={`mailto:${row.email}`} onClick={event => event.stopPropagation()} className="break-all text-sm text-gray-600 underline dark:text-gray-300">{row.email}</a>
          {row.phone && <span className="text-sm text-gray-600 dark:text-gray-300">{row.phone}</span>}
          {row.lang && <span className={chip}>{row.lang.toUpperCase()}</span>}
          <span className={chip}>{row.referredBy ? referrals('referredBy', { name: row.referredBy }) : t(row.userId ? 'inboxRegistered' : 'inboxDirect')}</span>
        </div>
        <p className="line-clamp-2 whitespace-pre-wrap break-words">{row.body}</p>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {row.slug ? <Link href={`/casas/${row.slug}`} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()} className="underline">{row.title}</Link> : row.title}
          {' · '}{estimate.start && estimate.end ? `${dateFormat.format(estimate.start)} → ${dateFormat.format(estimate.end)}` : t('inquiryDatesUnavailable')}
          {estimate.nights !== null && <> · {t('inquiryNights', { count: estimate.nights })}</>}
          {estimate.total !== null && <> · {t('inquiryEstimatedTotal', { total: `$${estimate.total.toLocaleString(currencyLocale)} MXN` })}</>}
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:ml-auto sm:w-auto sm:flex-col sm:items-end">
        <time dateTime={row.createdAt} className="text-sm text-gray-600 dark:text-gray-300">{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' }).format(new Date(row.createdAt))}</time>
        {/* Indica que la fila abre el detalle; no es un botón propio (la fila ya es role=button). */}
        <span aria-hidden="true" className="inline-flex min-h-10 items-center rounded-full border border-[#8a7f70] bg-white px-4 text-sm font-semibold text-[#2b2722] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100">{t('inboxOpen')}</span>
        {!row.read && <button disabled={busy === row.id} onClick={event => { event.stopPropagation(); void mark(row.id); }} className="min-h-10 text-sm underline">{t('markRead')}</button>}
      </div>
    </article>; })}</section>)}
    {error && <p role="alert">{t(error)}</p>}
    {selected && <MessageModal message={selected} onClose={() => setSelected(null)} onSuccess={complete}
      onDelete={async id => { await panelRequest('/api/messages/delete', 'POST', { id }); complete(); }} />}
  </section>;
}
