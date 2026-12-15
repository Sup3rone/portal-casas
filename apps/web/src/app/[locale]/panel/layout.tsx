import { getTranslations } from 'next-intl/server';
import { db, messages, properties } from '@portal/db';
import { and, eq, sql } from 'drizzle-orm';
import { managedProperties, type PropertyManager } from '@/lib/property-access';
import { Link } from '@/i18n/navigation';
import { panelMember } from '@/lib/panel-server';
import { privateMetadata } from '@/lib/seo';
import RegisterServiceWorker from '@/components/panel/RegisterServiceWorker';
import PanelNavActive from '@/components/panel/PanelNavActive';

export const metadata = privateMetadata;

export const dynamic = 'force-dynamic';
export default async function PanelLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const manager = await panelMember(locale);
  const t = await getTranslations({ locale, namespace: 'panel' });
  const admin = await getTranslations({ locale, namespace: 'adminUsers' });
  const nav = await getTranslations({ locale, namespace: 'nav' });
  const content = await getTranslations({ locale, namespace: 'siteContent' });
  const referrals = await getTranslations({ locale, namespace: 'referrals' });
  const report = await getTranslations({ locale, namespace: 'monthlyReport' });
  const income = await getTranslations({ locale, namespace: 'airbnbIncome' }); // T-5742
  const vendor = await getTranslations({ locale, namespace: 'vendor' });
  const emails = await getTranslations({ locale, namespace: 'emailLog' });
  // T-5706: número de consultas sin leer junto a «Bandeja» (solo el colaborador tiene Bandeja en el menú).
  const unread = manager.role === 'COLLABORATOR' ? Number((await db.select({ n: sql<number>`count(*)` }).from(messages)
    .innerJoin(properties, eq(messages.propertyId, properties.id))
    .where(and(eq(messages.read, false), managedProperties(manager as PropertyManager))))[0]?.n ?? 0) : 0;
  // T-5201: la misma lista de enlaces va en el menú de escritorio (md+) y dentro de «Más» de la barra móvil.
  // T-5322: el diseñador solo ve Contenido (ni Vender, ni reservas, ni referidores, ni usuarios).
  const designer = manager.role === 'DESIGNER';
  // T-6128: el propietario (OWNER) solo ve «Mis casas»; no gestiona casas, reservas, referidores ni usuarios.
  const owner = manager.role === 'OWNER';
  const landlord = await getTranslations({ locale, namespace: 'landlord' });
  // T-5704: menú agrupado (Propiedades / Huéspedes / Negocio / Administración) según el lienzo del rediseño; mismos
  // enlaces por rol que antes (las pruebas de acceso leen este bloque).
  const g = 'px-3 pb-1 pt-4 text-xs font-bold uppercase tracking-wide text-[#5c554b] first:pt-0 dark:text-gray-400';
  const l = 'panel-nav-link flex min-h-10 items-center rounded-lg px-3 text-sm';
  const links = designer ? <Link href="/panel/contenido" className={l}>{content('title')}</Link>
    : owner ? <Link href="/panel/mis-casas" className={l}>{landlord('title')}</Link> : <>
      {manager.role === 'COLLABORATOR' && <>
      <p className={g}>{t('navGroupProperties')}</p>
      <Link href="/panel" className={l}>{t('properties')}</Link>
      <Link href="/panel/nueva" className={l}>{t('newProperty')}</Link>
      <Link href="/panel/tarifas" className={l}>{nav('tarifas')}</Link>
      <Link href="/panel/calendario" className={l}>{nav('calendario')}</Link>
      <p className={g}>{t('navGroupGuests')}</p>
      {/* T-5706: «Mis consultas» y «Mensajes» se unieron en la Bandeja. */}
      <Link href="/panel/bandeja" className={l}>{t('inboxTitle')}{unread > 0 && <span className="ml-auto rounded-full bg-[#8a4b1f] px-2 text-xs font-bold leading-5 text-white" aria-label={t('unreadCount', { count: unread })}>{unread}</span>}</Link>
      </>}
      {manager.role === 'ADMIN' && <p className={g}>{t('navGroupProperties')}</p>}
      {manager.role === 'ADMIN' && <Link href="/admin/calendario" className={l}>{nav('calendario')}</Link>}
      {manager.role === 'ADMIN' && <p className={g}>{t('navGroupGuests')}</p>}
      {/* T-4738: reservas con desglose de precio (ADMIN todas; colaborador las suyas). */}
      <Link href="/panel/reservas" className={l}>{t('bookings')}</Link>
      <p className={g}>{t('navGroupBusiness')}</p>
      {/* T-4739: reporte mensual de comisiones, solo para el colaborador (el ADMIN administra funcionalidades). */}
      {manager.role === 'COLLABORATOR' && <Link href="/panel/reporte" className={l}>{report('navTitle')}</Link>}
      {/* T-5742: ingresos de Airbnb, solo el dueño (como el reporte mensual). */}
      {manager.role === 'COLLABORATOR' && <Link href="/panel/ingresos" className={l}>{income('navTitle')}</Link>}
      {/* T-4767: el ADMIN ve todos los referidores; el dueño (COLLABORATOR) administra los suyos. «Mis referidos» (T-4736) descontinuado. */}
      <Link href="/panel/referidos" className={l}>{referrals(manager.role === 'ADMIN' ? 'title' : 'ownerTitle')}</Link>
      <Link href="/panel/vender" className={l}>{vendor('navSell')}</Link>
      {manager.role === 'ADMIN' && <p className={g}>{t('navGroupAdmin')}</p>}
      {manager.role === 'ADMIN' && <Link href="/panel/usuarios" className={l}>{admin('title')}</Link>}
      {manager.role === 'ADMIN' && <Link href="/panel/contenido" className={l}>{content('title')}</Link>}
      {/* T-5310: bitácora de correos enviados (solo ADMIN). */}
      {manager.role === 'ADMIN' && <Link href="/panel/correos" className={l}>{emails('navTitle')}</Link>}
      {/* T-6169: cobros por SPEI de las casas propias (cada quien los de sus casas; el ADMIN no ve los ajenos). */}
      <Link href="/panel/cobros" className={l}>{t('navPayments')}</Link>
  </>;
  // T-5201: en el teléfono, una barra fija con los accesos del vendedor; el resto, en «Más». El ADMIN no tiene
  // Bandeja en el panel, así que su tercer acceso es Reservas.
  const quick = designer ? [{ href: '/panel/contenido', label: content('title') }]
    : owner ? [{ href: '/panel/mis-casas', label: landlord('title') }] : [
    { href: '/panel/vender', label: vendor('navSell') },
    { href: manager.role === 'ADMIN' ? '/admin/calendario' : '/panel/calendario', label: nav('calendario') },
    manager.role === 'ADMIN' ? { href: '/panel/reservas', label: t('bookings') } : { href: '/panel/bandeja', label: t('inboxTitle') },
  ];
  const tab = 'flex min-h-14 items-center justify-center px-1 text-center text-sm font-semibold text-green-800 dark:text-green-300';
  // T-5704: en escritorio, menú lateral fijo a la izquierda y contenido a la derecha (lienzo del rediseño).
  return <main data-panel-palette="paper" className="panel-skin mx-auto max-w-7xl px-4 pb-28 pt-6 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8 md:py-10">
    <nav id="panel-nav" aria-label={t('title')} className="hidden md:flex md:sticky md:top-6 md:max-h-[calc(100dvh-3rem)] md:flex-col md:gap-0.5 md:self-start md:overflow-y-auto md:pb-4">
      {links}
      {/* T-5704: herramientas de la página (p. ej. secciones al editar una propiedad) bajo el menú, en escritorio. */}
      <div id="panel-side-slot" />
    </nav>
    <PanelNavActive navId="panel-nav" />
    <div className="min-w-0 space-y-6 md:space-y-8">{children}</div>
    {/* T-5213: la app instalada (PWA/TWA) necesita el service worker; se registra desde el panel. */}
    <RegisterServiceWorker />
    <nav data-mobile-nav="" aria-label={vendor('mobileNav')} className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-gray-700 dark:bg-gray-900/95">
      <ul className={`grid ${designer || owner ? 'grid-cols-2' : 'grid-cols-4'}`}>
        {quick.map(item => <li key={item.href}><Link href={item.href} className={tab}>{item.label}</Link></li>)}
        <li>
          <details className="group relative">
            <summary className={`${tab} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{vendor('more')}</summary>
            <div className="absolute bottom-full right-2 mb-2 flex max-h-[70vh] w-64 flex-col gap-0.5 overflow-y-auto rounded-xl border border-gray-200 bg-white p-4 shadow-xl dark:border-gray-700 dark:bg-gray-900">
              {links}
            </div>
          </details>
        </li>
      </ul>
    </nav>
  </main>;
}
