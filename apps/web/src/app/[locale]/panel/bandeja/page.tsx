import { db, messages, properties, partners } from '@portal/db';
import { desc, eq, sql } from 'drizzle-orm';
import { panelManager } from '@/lib/panel-server';
import { managedProperties } from '@/lib/property-access';
import Inquiries from '@/components/panel/Inquiries';
import { inquiryToday } from '@/lib/inquiry-validation';
import { getTranslations } from 'next-intl/server';
import { deciderRequestList, orEmpty } from '@/lib/seller-requests';
import SellerRequestList from '@/components/seller/SellerRequestList';

// T-5706: Bandeja = «Mis consultas» + «Mensajes» en una sola pantalla (lienzo del rediseño del panel). Las reservas
// viven en /panel/reservas; /panel/consultas y /panel/mensajes redirigen aquí.
export default async function PanelInboxPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params, manager = await panelManager(locale);
  const title = locale === 'en' ? properties.titleEn : locale === 'fr' ? properties.titleFr : properties.titleEs;
  const rows = await db.select({ id: messages.id, name: messages.name, email: messages.email, phone: messages.phone, body: messages.body,
      lang: messages.lang, read: messages.read, createdAt: messages.createdAt, propertyId: messages.propertyId, userId: messages.userId, title,
      referredBy: partners.name, // T-4736: nombre de quien refirió (null = sin referido)
      slug: properties.slug, rentalType: properties.rentalType,
      weekdayPrice: properties.baseWeekdayPrice, weekendPrice: properties.baseWeekendPrice,
      photoUrl: sql<string | null>`(select m."url" from "Media" m where m."propertyId" = "Property"."id" and m."type" = 'PHOTO'
        order by m."isCover" desc, case when m."isCover" then m."coverOrder" else m."order" end asc, m."id" limit 1)`,
      seasonalPrice: sql<boolean>`exists (select 1 from "SeasonRate" r where r."propertyId" = "Property"."id"
        and r."startDate" < ${messages.endDate} and r."endDate" >= ${messages.startDate})`,
      startDate: messages.startDate, endDate: messages.endDate }).from(messages)
    .innerJoin(properties, eq(messages.propertyId, properties.id)).leftJoin(partners, eq(partners.id, messages.referredByPartnerId))
    .where(managedProperties(manager)).orderBy(desc(messages.createdAt));
  const today = inquiryToday(); // Fecha civil de America/Mexico_City, calculada solo en servidor.
  // T-6164: quien administra la casa también decide las solicitudes de fechas de los vendedores (solo si hay).
  const requests = await orEmpty(deciderRequestList({ id: manager.id, role: manager.role }, locale));
  const r = await getTranslations({ locale, namespace: 'sellerRequests' });
  const inbox = <Inquiries rows={rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(),
    isPast: Boolean(row.endDate && /^\d{4}-\d{2}-\d{2}$/.test(row.endDate) && row.endDate < today) }))} />;
  if (!requests.length) return inbox;
  return <div className="space-y-6">
    <section className="space-y-2">
      <h2 className="text-xl font-semibold">{r('incoming')}</h2>
      <SellerRequestList rows={requests} mode="decider" locale={locale} />
    </section>
    {inbox}
  </div>;
}
