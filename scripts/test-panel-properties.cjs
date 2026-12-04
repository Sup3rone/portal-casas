// T-5704: «Mis propiedades» rediseñada (foto, consultas, próxima reserva, ⋯ con Despublicar) y menú agrupado. SQLite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, setSession, setLocale } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');
const { propertyCards } = load('apps/web/src/lib/panel-property-cards.ts');
const Page = load('apps/web/src/app/[locale]/panel/page.tsx').default;
const Layout = load('apps/web/src/app/[locale]/panel/layout.tsx').default;
const insert = (table, row) => memory.prepare(`INSERT INTO "${table}" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };

(async () => {
  try {
    // Portada: la marcada como portada gana a la de menor orden; los videos no cuentan.
    insert('Media', { id: 'm1', propertyId: 'pa', url: 'https://img.test/primera.jpg', type: 'PHOTO', order: 0, category: 'principal', isCover: 0 });
    insert('Media', { id: 'm2', propertyId: 'pa', url: 'https://img.test/portada.jpg', type: 'PHOTO', order: 5, category: 'principal', isCover: 1, coverOrder: 0 });
    insert('Media', { id: 'm3', propertyId: 'hidden', url: 'https://img.test/video.mp4', type: 'VIDEO', order: 0, category: 'principal', isCover: 0 });
    insert('Message', { id: 'ma2', propertyId: 'pa', userId: 'client', read: 1 });
    // Próxima reserva: solo estancias reales a futuro (no pasadas, ni bloqueos/limpiezas iCal, ni bloqueos del dueño).
    for (const [id, start, end, source, icalKind] of [['past', day(-10), day(-5), 'manual', null], ['blk', day(2), day(4), 'airbnb', 'block'], ['cln', day(3), day(4), 'airbnb', 'cleaning'],
      ['host', day(4), day(6), 'host-block', null], ['real', day(9), day(12), 'airbnb', 'reservation'], ['later', day(20), day(22), 'manual', null]])
      insert('Booking', { id, propertyId: 'pa', startDate: start, endDate: end, source, icalKind });
    const cards = await propertyCards({ id: 'a', role: 'COLLABORATOR' });
    assert.deepEqual(cards.map(c => c.id), ['hidden', 'pa'], 'Solo sus casas');
    const pa = cards.find(c => c.id === 'pa'), hidden = cards.find(c => c.id === 'hidden');
    assert.equal(pa.cover, 'https://img.test/portada.jpg'); assert.equal(hidden.cover, null, 'Un video no es portada');
    assert.deepEqual([pa.inquiries, pa.unread], [2, 1]);
    assert.equal(pa.nextStay, day(9), 'La primera estancia real a futuro');
    assert.equal(hidden.nextStay, null);

    for (const locale of ['es', 'en', 'fr']) {
      setLocale(locale);
      const messages = JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')), t = messages.panel;
      const render = node => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale, messages, timeZone: 'America/Mexico_City', onError(error) { throw error; } }, node));
      const tr = req('next-intl').createTranslator({ locale, messages, namespace: 'panel' });
      setSession({ user: { id: 'a' } });
      let html = render(await Page({ params: Promise.resolve({ locale }) }));
      assert.ok(html.includes(tr('propertiesSummary', { count: 2, published: 1 })), locale + ': resumen');
      assert.ok(html.includes('https://img.test/portada.jpg') && html.includes(t.noPhoto), locale + ': foto y sin foto');
      assert.ok(html.includes(tr('inquiriesCount', { count: 2 })) && html.includes(tr('unreadCount', { count: 1 })) && html.includes(tr('inquiriesCount', { count: 0 })), locale + ': consultas');
      assert.ok(html.includes(t.noUpcoming), locale + ': sin reservas próximas');
      assert.ok(html.includes(`href="/${locale}/panel/nueva"`) && html.includes(t.newProperty), locale + ': Crear propiedad');
      assert.ok(!html.includes(`aria-label="${t.moreActions}"`), locale + ': sin permiso de publicar no hay ⋯ (ni Despublicar)');
      memory.prepare('UPDATE "User" SET "canPublishProperties" = 1 WHERE id = ?').run('a');
      html = render(await Page({ params: Promise.resolve({ locale }) }));
      assert.equal(html.split(`aria-label="${t.moreActions}"`).length - 1, 1, locale + ': ⋯ solo en la publicada');
      assert.ok(html.includes(t.unpublish) && html.includes(t.approve), locale + ': Despublicar en ⋯ y publicar el borrador a la vista');
      memory.prepare('UPDATE "User" SET "canPublishProperties" = 0 WHERE id = ?').run('a');
      assert.ok(html.includes(`/${locale}/panel/propiedades/pa`) && html.includes(`/${locale}/panel/propiedades/pa/gastos`), locale + ': Editar y Gastos');
      // ADMIN: aprueba borradores a la vista, sin «Crear propiedad».
      setSession({ user: { id: 'admin' } });
      html = render(await Page({ params: Promise.resolve({ locale }) }));
      assert.ok(html.includes(t.approve) && !html.includes(`href="/${locale}/panel/nueva"`), locale + ': admin');
      // Menú agrupado: grupos del colaborador y del ADMIN.
      setSession({ user: { id: 'a' } });
      const menu = render(await Layout({ params: Promise.resolve({ locale }), children: null }));
      for (const key of ['navGroupProperties', 'navGroupGuests', 'navGroupBusiness']) assert.ok(menu.includes(t[key]), locale + ': grupo ' + key);
      assert.ok(!menu.includes(t.navGroupAdmin));
      assert.ok(menu.indexOf(`/${locale}/panel/calendario`) < menu.indexOf(`/${locale}/panel/consultas`) && menu.indexOf(`/${locale}/panel/consultas`) < menu.indexOf(`/${locale}/panel/reporte`), locale + ': orden Propiedades → Huéspedes → Negocio');
      setSession({ user: { id: 'admin' } });
      assert.ok(render(await Layout({ params: Promise.resolve({ locale }), children: null })).includes(t.navGroupAdmin), locale + ': grupo Administración');
    }
    // Despublicar confirma antes (publicar no).
    const button = fs.readFileSync('apps/web/src/components/panel/PublicationButton.tsx', 'utf8');
    assert.match(button, /if \(published && title !== undefined && !window\.confirm\(t\('unpublishConfirm'/);
    console.log('OK Mis propiedades: portada, consultas/sin leer, próxima estancia real, resumen, ⋯ con Despublicar confirmado, admin aprueba; menú agrupado por rol es/en/fr.');
  } finally { memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
