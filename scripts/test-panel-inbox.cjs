// T-5706: Bandeja = Mis consultas + Mensajes. Pestañas (Todas / Sin leer / Por confirmar), filtro por propiedad,
// etiquetas (idioma, Registrado / Directo / Referido), punto de «sin leer», número en el menú y redirecciones.
const assert = require('node:assert/strict'), fs = require('node:fs');
const { load, req, memory, setSession, setLocale, mockModule } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { createTranslator, NextIntlClientProvider } = req('next-intl');
const messages = JSON.parse(fs.readFileSync('apps/web/messages/es.json', 'utf8'));
let states = [], index = 0;
mockModule('react', { ...React, useState(initial) { const slot = index++; if (!(slot in states)) states[slot] = initial; return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }]; }, useEffect() {} });
mockModule('next-intl', { useLocale: () => 'es', useTranslations: ns => createTranslator({ locale: 'es', messages, namespace: ns }) });
mockModule('@/i18n/navigation', { Link: ({ href, children, ...props }) => React.createElement('a', { ...props, href: '/es' + href }, children), useRouter: () => ({ refresh() {} }), usePathname: () => '/panel/bandeja' });
const { default: Inquiries } = load('apps/web/src/components/panel/Inquiries.tsx');
const base = { propertyId: 'pa', slug: 'casa-a', title: 'Casa A', email: 'qa@example.invalid', phone: null, body: 'Hola', createdAt: '2026-11-01T12:00:00Z', rentalType: 'nocturna', weekdayPrice: 1000, weekendPrice: 1000, photoUrl: null, lang: 'en' };
const rows = [
  { ...base, id: 'nuevo', name: 'Nuevo QA', read: false, userId: 'u1', startDate: '2026-12-20', endDate: '2026-12-23', isPast: false },
  { ...base, id: 'leido', name: 'Leído QA', read: true, userId: null, referredBy: 'Ana', startDate: '2026-12-10', endDate: '2026-12-12', isPast: false },
  { ...base, id: 'sinfechas', name: 'Sin fechas QA', read: true, userId: null, startDate: null, endDate: null, isPast: false },
  { ...base, id: 'pasada', name: 'Pasada QA', read: true, userId: null, startDate: '2026-10-01', endDate: '2026-10-03', isPast: true, propertyId: 'pb', title: 'Casa B', slug: 'casa-b' },
];
const html = () => { index = 0; return renderToStaticMarkup(Inquiries({ rows })); };
const names = markup => rows.map(row => row.name).filter(name => markup.includes(name));
const t = createTranslator({ locale: 'es', messages, namespace: 'panel' });

let page = html();
assert.ok(page.includes(t('inboxTitle')) && page.includes(t('inboxSummary', { total: 4, unread: 1 })), 'título y resumen');
assert.deepEqual(names(page), ['Nuevo QA', 'Leído QA', 'Sin fechas QA', 'Pasada QA'], 'Todas, pasadas al final');
assert.ok(page.includes(t('pastInquiries')));
// Pestañas como grupo de opciones con conteos: Todas 4 · Sin leer 1 · Por confirmar 2 (futuras con fechas).
const radios = [...page.matchAll(/<input type="radio"[^>]*name="inbox-status"[^>]*value="([^"]*)"[^>]*\/?>([^<]*) <span[^>]*>(\d+)<\/span>/g)].map(m => [m[1], m[2], Number(m[3])]);
assert.deepEqual(radios, [['', t('all'), 4], ['unread', t('unread'), 1], ['pending', t('inboxPending'), 2]]);
assert.equal((page.match(new RegExp(`aria-label="${t('inboxUnreadDot')}"`, 'g')) || []).length, 1, 'solo lo nuevo lleva punto');
assert.ok(page.includes('>EN<'), 'idioma');
for (const tag of [t('inboxRegistered'), t('inboxDirect'), createTranslator({ locale: 'es', messages, namespace: 'referrals' })('referredBy', { name: 'Ana' })]) assert.ok(page.includes(tag), tag);
assert.equal((page.match(new RegExp(t('inboxOpen'), 'g')) || []).length, 4, '«Ver y confirmar fechas» en cada fila');
assert.ok(!/<article[^>]*>(?:(?!<\/article>).)*<button[^>]*>[^<]*Ver y confirmar/s.test(page), 'sin botón anidado para abrir');

states[1] = 'unread'; page = html();
assert.deepEqual(names(page), ['Nuevo QA']);
states[1] = 'pending'; page = html();
assert.deepEqual(names(page), ['Nuevo QA', 'Leído QA'], 'Por confirmar = futuras con fechas');
states[1] = ''; states[0] = 'pb'; page = html();
assert.deepEqual(names(page), ['Pasada QA'], 'filtro por propiedad');
assert.ok(page.includes(`value="unread"`) && /value="pending"[^>]*\/?>[^<]*<span[^>]*>0</.test(page), 'conteos según la propiedad elegida');

(async () => { try {
  // Rutas viejas → Bandeja.
  mockModule('next/navigation', { redirect: url => { throw new Error('redirect: ' + url); }, notFound: () => { throw new Error('notFound'); } });
  for (const route of ['consultas', 'mensajes']) {
    const Old = load(`apps/web/src/app/[locale]/panel/${route}/page.tsx`).default;
    await assert.rejects(() => Old({ params: Promise.resolve({ locale: 'fr' }) }), e => e.message === 'redirect: /fr/panel/bandeja', route);
  }
  // Menú: una sola «Bandeja» con el número de sin leer del colaborador (solo sus casas).
  mockModule('react', React);
  const Layout = load('apps/web/src/app/[locale]/panel/layout.tsx').default;
  setLocale('es');
  memory.prepare('UPDATE "Message" SET read = 0').run();
  const ownUnread = memory.prepare(`SELECT count(*) AS n FROM "Message" m JOIN "Property" p ON p.id = m."propertyId" WHERE p."ownerId" = 'a' AND m.read = 0`).get().n;
  assert.ok(ownUnread > 0);
  setSession({ user: { id: 'a' } });
  const menu = renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale: 'es', messages, timeZone: 'UTC' }, await Layout({ params: Promise.resolve({ locale: 'es' }), children: null })));
  assert.equal((menu.match(/href="\/es\/panel\/bandeja"/g) || []).length, 3, 'menú lateral, barra móvil y «Más»');
  assert.ok(!menu.includes('/panel/consultas') && !menu.includes('/panel/mensajes'));
  assert.ok(menu.includes(`aria-label="${t('unreadCount', { count: ownUnread })}">${ownUnread}</span>`), 'número de sin leer');
  memory.prepare('UPDATE "Message" SET read = 1').run();
  const quiet = renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale: 'es', messages, timeZone: 'UTC' }, await Layout({ params: Promise.resolve({ locale: 'es' }), children: null })));
  assert.ok(!quiet.includes(`aria-label="${t('unreadCount', { count: 0 })}"`), 'sin número cuando no hay sin leer');
  console.log('OK Bandeja: pestañas y conteos, filtro por propiedad, punto de sin leer, etiquetas, sin botón anidado, redirecciones y número en el menú.');
} finally { memory.close(); } })().catch(error => { console.error(error); process.exitCode = 1; });
