import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { panelProperty } from '@/lib/panel-server';
import { propertyResources } from '@/lib/panel-resources';
import PropertyForm from '@/components/panel/PropertyForm';
import PropertyRentalType, { AnnualOnly, RentalTypeResources } from '@/components/panel/PropertyRentalType';
import PropertyTabs from '@/components/panel/PropertyTabs';
import PropertyPresentationEditor from '@/components/panel/PropertyPresentationEditor';
import PublicationButton from '@/components/panel/PublicationButton';
import ResourceEditor from '@/components/panel/ResourceEditor';
// Descontinuado en UI, vivo en BD: restaurar import y render para reactivar.
// import SectionBackgroundEditor from '@/components/panel/SectionBackgroundEditor';
import AvailabilityEditor from '@/components/panel/AvailabilityEditor';
import IcalFeedsEditor from '@/components/panel/IcalFeedsEditor';
import { listIcalFeeds } from '@/lib/ical-feeds';
import CalendarExportEditor from '@/components/panel/CalendarExportEditor';
import { calendarExportStatus } from '@/lib/calendar-export';
import PropertyBankAccount from '@/components/payment/PropertyBankAccount';
import { propertyAccount } from '@/lib/spei-payments';
import SectionSlider from '@/components/SectionSlider';
import PropertySectionsEditor from '@/components/panel/PropertySectionsEditor';
import { sectionsForProperty } from '@/lib/property-sections';
import { sectionModules } from '@/lib/section-modules';
import { readAutoTranslated } from '@/lib/auto-translation';
import { fieldNameForKey, propertyGroups, sectionGroup } from '@/lib/translation-groups';

export default async function EditPropertyPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams?: Promise<{ ical?: string }> }) {
  const { locale, id } = await params, { manager, property } = await panelProperty(id, locale);
  const icalNotice = (await searchParams)?.ical; // T-4739: resultado del calendario conectado en el alta
  const resources = await propertyResources(id, manager);
  const feeds = await listIcalFeeds(id, manager); // T-4739: calendarios externos (iCal)
  // Sync Airbnb, fase A: enlace del calendario del portal. Si la tabla aún no existe (SQL sin aplicar), la ficha no se cae.
  const calendarExport = await calendarExportStatus(id, manager).catch(() => null);
  const sections = await sectionsForProperty(id, manager);
  // T-6169 (cobro por casa): la CLABE la ve y la captura solo el colaborador de la casa (el ADMIN no, si no es suya).
  // Si la tabla aún no existe (SQL sin aplicar), la ficha no se cae.
  const ownHouse = property.ownerId === manager.id;
  const bankAccount = ownHouse ? await propertyAccount(manager, id).catch(() => undefined) : undefined;
  const modules = sectionModules(property, sections, resources.media);
  // T-5072: qué campos en/fr muestran hoy la traducción automática (etiqueta en el panel).
  const auto = await readAutoTranslated([...propertyGroups(id, property), ...sections.map(section => sectionGroup(id, section.section, section))]);
  const autoFor = (prefix: string) => [...auto].filter(key => key.startsWith(prefix)).map(fieldNameForKey);
  const sectionAuto = Object.fromEntries(sections.map(section => [section.section, autoFor(`section:${id}:${section.section}:`)]));
  const t = await getTranslations({ locale, namespace: 'panel' });
  // T-5712: la ficha va por pestañas (Datos · Fotos · Tarifas y calendario · Secciones); todo sigue montado.
  return <section key={property.id} className="space-y-6">
    <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm"><Link href="/panel" className="font-semibold underline">{t('back')}</Link>
      {/* T-5248: mantenimientos y gastos de esta casa. */}
      <Link href={`/panel/propiedades/${id}/gastos`} className="font-semibold underline">{t('expenses')}</Link></div>
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-3xl font-semibold">{t('edit')}</h1>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${property.published ? 'bg-[#e6f0ea] text-[#2f5d4a] dark:bg-[#20352b] dark:text-[#cfe6d8]' : 'bg-[#e9e4db] text-[#2b2722] dark:bg-gray-800 dark:text-gray-100'}`}>{t(property.published ? 'published' : 'draft')}</span></div>
      <PublicationButton id={id} published={property.published} canManagePublication={manager.role === 'ADMIN' || manager.canPublishProperties} /></div>
    <PropertyTabs>
    <PropertyRentalType key={`${id}:${property.rentalType}`} initial={property.rentalType}>
    <div data-tab-panel="details" className="grid gap-6">
    <PropertyForm property={property} autoTranslated={autoFor(`property:${id}:`)} />
    <PropertyPresentationEditor key={JSON.stringify(property.sectionTitles)} property={property} modules={modules} />
    </div>
    <div data-tab-panel="rates" className="grid gap-6">
    <AnnualOnly><p className="rounded-2xl border bg-white p-5 text-gray-600 shadow-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">{t('editRatesAnnual')}</p></AnnualOnly>
    <RentalTypeResources>
    <ResourceEditor propertyId={id} resource="rates" items={resources.rates} />
    <AvailabilityEditor propertyId={id} bookings={resources.bookings} />
    <IcalFeedsEditor propertyId={id} feeds={feeds} notice={icalNotice} />
    {calendarExport && <CalendarExportEditor propertyId={id} initial={calendarExport} />}
    </RentalTypeResources>
    {bankAccount !== undefined && <PropertyBankAccount propertyId={id} account={bankAccount} />}
    </div>
    </PropertyRentalType>
    {/* T-6269: «Subir fotos» del alta llega con #fotos y PropertyTabs abre esta pestaña. */}
    <div id="fotos" data-tab-panel="photos" className="grid scroll-mt-24 gap-6">
    {resources.media.length > 0 && <SectionSlider slides={resources.media} />}
    <ResourceEditor propertyId={id} resource="media" items={resources.media.filter(item => item.type === 'PHOTO')} />
    {/* <SectionBackgroundEditor property={property} media={resources.media} /> */}
    </div>
    <div data-tab-panel="sections" className="grid gap-6">
    <PropertySectionsEditor propertyId={id} sections={sections} media={resources.media} modules={modules} order={property.sectionsOrder} autoTranslated={sectionAuto} />
    </div>
    </PropertyTabs>
  </section>;
}
