import Image from 'next/image';
import { propertyLocation } from '@/lib/destinations';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { panelManager } from '@/lib/panel-server';
import { propertyCards } from '@/lib/panel-property-cards';
import PublicationButton from '@/components/panel/PublicationButton';

// T-5704: «Mis propiedades» según el lienzo del rediseño del panel: tarjeta con foto, estado, consultas y próxima
// reserva; Editar y Gastos a la vista; «Despublicar» dentro de ⋯ (con confirmación) para no competir con Editar.
const pill = 'inline-flex min-h-11 items-center rounded-full border border-[#8a7f70] bg-white px-4 text-sm font-semibold text-[#2b2722] hover:bg-[#f3f0ea] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800';
const chip = 'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm';

export default async function PanelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params, manager = await panelManager(locale);
  const t = await getTranslations({ locale, namespace: 'panel' });
  const rows = await propertyCards(manager);
  const canPublish = manager.role === 'ADMIN' || manager.canPublishProperties;
  const date = (day: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(day + 'T12:00:00'));
  return <section className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl font-semibold">{t(manager.role === 'ADMIN' ? 'allProperties' : 'properties')}</h1>
        {rows.length > 0 && <p className="mt-1 text-gray-600 dark:text-gray-300">{t('propertiesSummary', { count: rows.length, published: rows.filter(row => row.published).length })}</p>}
      </div>
      {manager.role === 'COLLABORATOR' && <Link href="/panel/nueva" className="panel-primary inline-flex min-h-11 items-center gap-2 rounded-full px-5 font-bold">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>{t('newProperty')}</Link>}
    </div>
    {!rows.length && <p>{t('emptyProperties')}</p>}
    {rows.map(property => {
      const title = (locale === 'en' ? property.titleEn : locale === 'fr' ? property.titleFr : property.titleEs) || property.slug;
      return <article key={property.id} className="flex flex-wrap items-center gap-5 rounded-2xl border bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        {property.cover
          ? <Image src={property.cover} alt="" width={112} height={84} unoptimized className="h-[84px] w-28 flex-none rounded-xl object-cover" />
          : <div className="flex h-[84px] w-28 flex-none items-center justify-center rounded-xl bg-[#e1dace] text-xs text-[#5c554b] dark:bg-gray-800 dark:text-gray-300">{t('noPhoto')}</div>}
        <div className="min-w-0 flex-[1_1_260px]">
          <h2 className="text-xl font-semibold leading-tight">{title}</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{propertyLocation(property)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {property.published
              ? <span className={chip + ' bg-[#e6f0ea] font-bold text-[#2f5d4a] dark:bg-[#20352b] dark:text-[#cfe6d8]'}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>{t('published')}</span>
              : <span className={chip + ' bg-[#f6ecd9] font-bold text-[#3d2f12] dark:bg-[#3a2f17] dark:text-[#f3e6c8]'}>{t('draft')}</span>}
            <span className={chip + ' bg-[#e9e4db] text-[#2b2722] dark:bg-gray-800 dark:text-gray-100'}>{t('inquiriesCount', { count: property.inquiries })}{property.unread > 0 && <strong>· {t('unreadCount', { count: property.unread })}</strong>}</span>
            <span className={chip + ' bg-[#e9e4db] text-[#2b2722] dark:bg-gray-800 dark:text-gray-100'}>{property.nextStay ? t('nextStay', { date: date(property.nextStay) }) : t('noUpcoming')}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/panel/propiedades/${property.id}`} className={pill}>{t('edit')}</Link>
          {/* T-5248: mantenimientos y gastos de la casa. */}
          <Link href={`/panel/propiedades/${property.id}/gastos`} className={pill}>{t('expenses')}</Link>
          {!property.published ? <PublicationButton id={property.id} published={false} canManagePublication={canPublish} className={pill} /> : canPublish && <details className="relative">
            <summary aria-label={t('moreActions')} title={t('moreActions')} className={pill + ' w-11 cursor-pointer list-none justify-center px-0 [&::-webkit-details-marker]:hidden'}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></summary>
            <div className="absolute right-0 z-20 mt-2 min-w-48 rounded-xl border bg-white p-2 shadow-lg dark:border-gray-700 dark:bg-gray-900">
              <PublicationButton id={property.id} published canManagePublication={canPublish} title={title} className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-semibold text-[#2b2722] hover:bg-[#f3f0ea] disabled:opacity-50 dark:text-gray-100 dark:hover:bg-gray-800" />
            </div>
          </details>}
        </div>
      </article>;
    })}
  </section>;
}
