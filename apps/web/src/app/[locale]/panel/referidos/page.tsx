// T-4736/T-4767: lista de referidores — ADMIN todos; el dueño (COLLABORATOR) solo los suyos. Otros roles: 404.
// T-5707: presentación del lienzo del rediseño: totales, tabla con estado y acciones, y «Nuevo referidor» en un panel
// lateral. Mismos datos y permisos.
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { listPartners, referralsPage } from '@/lib/referrals';
import { referralUrl } from '@/lib/referral';
import { siteUrl } from '@/lib/seo';
import { CopyLinkButton, PartnerForm } from '@/components/panel/Referrals';
import NewPartnerDrawer from '@/components/panel/NewPartnerDrawer';

/** «20.00» → «20 %», «12.50» → «12.5 %» (sin decimales de más). */
function percent(value: string, locale: string) {
  const number = Number(value);
  return Number.isFinite(number) ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(number)} %` : value;
}

export default async function ReferralsPage({ params }: { params: Promise<{ locale: string }> }) {
  const manager = await referralsPage();
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'referrals' });
  const rows = await listPartners(manager), owner = manager.role === 'COLLABORATOR';
  const card = 'rounded-2xl border bg-white px-5 py-4 shadow-sm dark:border-gray-700 dark:bg-gray-900';
  const totals = [['activeCount', rows.filter(row => row.active).length], ['inquiriesReferred', rows.reduce((sum, row) => sum + row.inquiryCount, 0)],
    ['bookingsAttributed', rows.reduce((sum, row) => sum + row.bookingCount, 0)]] as const;
  const action = 'inline-flex min-h-10 items-center rounded-full border border-[#8a7f70] bg-white px-4 text-sm font-semibold text-[#2b2722] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100';
  return <section className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl"><h1 className="text-3xl font-semibold">{t(owner ? 'ownerTitle' : 'title')}</h1><p className="mt-1 text-gray-600 dark:text-gray-300">{t(owner ? 'ownerIntro' : 'intro')}</p></div>
      <NewPartnerDrawer label={t('newReferrer')}><PartnerForm /></NewPartnerDrawer>
    </div>
    <dl className="grid gap-4 sm:grid-cols-3">
      {totals.map(([key, value]) => <div key={key} className={card}><dt className="text-sm text-gray-600 dark:text-gray-300">{t(key)}</dt><dd className="mt-1 text-2xl font-bold tabular-nums">{value}</dd></div>)}
    </dl>
    {!rows.length ? <p>{t('empty')}</p> : <div className="relative overflow-x-auto rounded-2xl border bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900"><table className="w-full min-w-[40rem] text-left">
      <thead><tr className="text-sm text-gray-600 dark:text-gray-300">{(['name', 'commission', 'status', 'links', 'bookings'] as const).map(key => <th key={key} scope="col" className={`px-4 py-3 ${['commission', 'links', 'bookings'].includes(key) ? 'text-right' : ''}`}>{t(key)}</th>)}<th scope="col" className="px-4 py-3"><span className="sr-only">{t('actions')}</span></th></tr></thead>
      <tbody>{rows.map(partner => {
        const url = partner.linkCode ? referralUrl(siteUrl(), partner.linkCode, partner.linkSlug) : null;
        return <tr key={partner.id} className="border-t dark:border-gray-700">
          <td className="px-4 py-3"><span className="block break-words font-bold">{partner.name}</span><span className="text-sm text-gray-600 dark:text-gray-300">{t('inquiriesSub', { count: partner.inquiryCount })}</span></td>
          <td className="px-4 py-3 text-right tabular-nums">{percent(partner.commissionPercent, locale)}</td>
          <td className="px-4 py-3"><span className={`rounded-full px-3 py-1 text-sm font-bold ${partner.active ? 'bg-[#e6f0ea] text-[#2f5d4a] dark:bg-[#20352b] dark:text-[#cfe6d8]' : 'bg-[#e9e4db] text-[#2b2722] dark:bg-gray-800 dark:text-gray-100'}`}>{t(partner.active ? 'active' : 'inactive')}</span></td>
          <td className="px-4 py-3 text-right tabular-nums">{partner.linkCount}</td><td className="px-4 py-3 text-right tabular-nums">{partner.bookingCount}</td>
          <td className="px-4 py-3"><div className="flex justify-end gap-2 whitespace-nowrap">
            {url && <><code data-referral-url={url} className="sr-only">{url}</code><CopyLinkButton url={url} /></>}
            <Link href={`/panel/referidos/${partner.id}`} className={action} aria-label={t('viewPartner', { name: partner.name })}>{t('view')}</Link>
          </div></td>
        </tr>;
      })}</tbody>
    </table></div>}
  </section>;
}
