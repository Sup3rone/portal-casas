import { getTranslations } from 'next-intl/server';
import { panelLandlord } from '@/lib/panel-server';
import { landlordHouses } from '@/lib/landlord';

// T-6128 fase 1: página del propietario. Ve sus casas y quién las administra; no edita nada.
export const dynamic = 'force-dynamic';
export default async function LandlordHousesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const landlord = await panelLandlord(locale);
  const t = await getTranslations({ locale, namespace: 'landlord' }), panel = await getTranslations({ locale, namespace: 'panel' });
  const houses = await landlordHouses(landlord);
  return <section className="space-y-6">
    <h1 className="text-3xl font-semibold">{t('title')}</h1>
    <p>{t('intro')}</p>
    {!houses.length && <p>{t('empty')}</p>}
    <ul className="space-y-3">
      {houses.map(house => <li key={house.id} className="rounded-lg border p-4 dark:border-gray-700">
        <p className="font-semibold">{locale === 'en' ? house.titleEn : locale === 'fr' ? house.titleFr : house.titleEs}</p>
        <p className="text-sm">{panel(house.published ? 'published' : 'draft')}{house.managerName ? ` · ${t('managedBy', { name: house.managerName })}` : ''}</p>
      </li>)}
    </ul>
    <p className="text-sm text-gray-600 dark:text-gray-300">{t('comingSoon')}</p>
  </section>;
}
