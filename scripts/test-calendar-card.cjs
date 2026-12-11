// Calendario: quién rentó (de dónde sale cada nombre), quién bloqueó, quitar bloqueos de BlockDate y la tarjeta
// emergente. Handlers y SQL reales en SQLite en memoria; sin red ni Neon.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, mockModule, setSession } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server');
let hooks, index, locale = 'es';
mockModule('react', { ...React, useState(initial) {
  const slot = index++;
  if (!(slot in hooks)) hooks[slot] = typeof initial === 'function' ? initial() : initial;
  return [hooks[slot], value => { hooks[slot] = typeof value === 'function' ? value(hooks[slot]) : value; }];
} });
mockModule('next-intl', { useLocale: () => locale, useTranslations: namespace => req('next-intl').createTranslator({ locale, namespace,
  messages: JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')), onError: error => { throw error; } }) });
mockModule('@/i18n/navigation', { useRouter: () => ({ refresh() {} }) });
const { default: Board, isRemovableBlock, isUnlockableBlock, stayNights } = load('apps/web/src/components/CalendarBoard.tsx');
const { occupationCalendar } = load('apps/web/src/lib/occupation-calendar.ts');
const route = load('apps/web/src/app/api/properties/[id]/calendar-blocks/[blockId]/route.ts');
const insert = (table, row) => memory.prepare(`INSERT INTO "${table}" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
const find = (node, predicate, out = []) => { if (!node || typeof node !== 'object') return out; if (predicate(node)) out.push(node); for (const child of [node.props?.children].flat(Infinity)) find(child, predicate, out); return out; };
const remove = (id, blockId) => route.DELETE(new Request('http://localhost/test', { method: 'DELETE' }), { params: Promise.resolve({ id, blockId }) });

(async () => {
  const nativeFetch = global.fetch, nativeWindow = global.window;
  try {
    assert.equal(stayNights({ start: '2027-03-01', end: '2027-03-04' }), 3, 'La salida no cuenta');
    const booking = row => insert('Booking', { source: 'manual', ...row });
    const message = row => insert('Message', { read: 0, email: 'x@test.invalid', body: '-', ...row });
    // 1) Huésped con cuenta propia.
    booking({ id: 'r-account', propertyId: 'pa', startDate: '2027-03-01', endDate: '2027-03-04', guestUserId: 'client' });
    // 2) Reserva confirmada desde un «Apartar»: guestUserId es el vendedor (colaborador), el cliente está en la consulta.
    booking({ id: 'r-seller', propertyId: 'pa', startDate: '2027-03-10', endDate: '2027-03-13', guestUserId: 'a' });
    message({ id: 'm-seller', propertyId: 'pa', name: 'Laura Cliente', startDate: '2027-03-10', endDate: '2027-03-13', userId: 'a' });
    // 3) Dos consultas distintas con las mismas fechas: no se adivina.
    booking({ id: 'r-ambiguous', propertyId: 'pa', startDate: '2027-04-01', endDate: '2027-04-05' });
    message({ id: 'm-amb-1', propertyId: 'pa', name: 'Uno', startDate: '2027-04-01', endDate: '2027-04-05' });
    message({ id: 'm-amb-2', propertyId: 'pa', name: 'Otra', startDate: '2027-04-01', endDate: '2027-04-05' });
    // 4) La misma persona preguntó dos veces: sí se usa.
    booking({ id: 'r-twice', propertyId: 'pa', startDate: '2027-04-10', endDate: '2027-04-12' });
    message({ id: 'm-twice-1', propertyId: 'pa', name: 'Mario Ruiz', startDate: '2027-04-10', endDate: '2027-04-12' });
    message({ id: 'm-twice-2', propertyId: 'pa', name: 'mario ruiz ', startDate: '2027-04-10', endDate: '2027-04-12' });
    // 5) Consulta ligada por referido: manda aunque las fechas de la consulta sean otras.
    message({ id: 'm-linked', propertyId: 'pa', name: 'Sofía Ligada', startDate: '2027-05-01', endDate: '2027-05-09' });
    booking({ id: 'r-linked', propertyId: 'pa', startDate: '2027-05-02', endDate: '2027-05-06', referralMessageId: 'm-linked' });
    // 6) Una consulta de OTRA casa con las mismas fechas no nombra a nadie aquí.
    booking({ id: 'r-other-house', propertyId: 'pa', startDate: '2027-06-01', endDate: '2027-06-03' });
    message({ id: 'm-foreign', propertyId: 'pb', name: 'Ajena', startDate: '2027-06-01', endDate: '2027-06-03' });
    // 7) Airbnb: el nombre sale del CSV del dueño, por código de confirmación. El CSV de otro dueño no cuenta.
    booking({ id: 'r-airbnb', propertyId: 'pa', startDate: '2027-07-01', endDate: '2027-07-05', source: 'airbnb', icalKind: 'reservation', confirmationCode: 'HMAAA11111' });
    booking({ id: 'r-airbnb-2', propertyId: 'pa', startDate: '2027-07-10', endDate: '2027-07-12', source: 'airbnb', icalKind: 'reservation', confirmationCode: 'HMBBB22222' });
    const payout = row => insert('AirbnbTransaction', { importId: 'i', payoutDate: '2027-07-06', kind: 'reservation', typeLabel: 'Reserva', currency: 'MXN', amount: '100.00', ...row });
    payout({ id: 't1', ownerId: 'a', rowKey: 'k1', confirmationCode: 'HMAAA11111', guestName: 'Ana Airbnb' });
    payout({ id: 't2', ownerId: 'b', rowKey: 'k2', confirmationCode: 'HMBBB22222', guestName: 'De Otro Dueño' });
    // 8) Bloqueos de BlockDate: manual (hecho en el calendario) y apartado de un vendedor.
    insert('BlockDate', { id: 'bd-manual', propertyId: 'pa', startDate: '2027-08-01', endDate: '2027-08-04', createdBy: 'a', createdAt: '2027-07-20 10:00:00' });
    message({ id: 'm-hold', propertyId: 'pa', name: 'Cliente Apartado', startDate: '2027-08-10', endDate: '2027-08-12', userId: 'admin' });
    insert('BlockDate', { id: 'bd-hold', propertyId: 'pa', startDate: '2027-08-10', endDate: '2027-08-12', createdBy: 'admin', messageId: 'm-hold' });
    insert('BlockDate', { id: 'bd-foreign', propertyId: 'pb', startDate: '2027-08-01', endDate: '2027-08-04', createdBy: 'b' });

    const owner = await occupationCalendar({ id: 'a', role: 'COLLABORATOR' }, 'es');
    const row = (data, id) => data.bookings.find(b => b.id === id || b.blockId === id);
    assert.deepEqual([row(owner, 'r-account').guestName, row(owner, 'r-account').guestSource, row(owner, 'r-account').registeredBy], ['client', 'account', null]);
    assert.deepEqual([row(owner, 'r-seller').guestName, row(owner, 'r-seller').guestSource, row(owner, 'r-seller').registeredBy], ['Laura Cliente', 'inquiry', 'a'],
      'El vendedor no sale como huésped: el cliente viene de la consulta');
    assert.deepEqual([row(owner, 'r-ambiguous').guestName, row(owner, 'r-ambiguous').guestSource], [null, null], 'Dos candidatas: sin nombre');
    assert.equal(row(owner, 'r-twice').guestName, 'Mario Ruiz');
    assert.deepEqual([row(owner, 'r-linked').guestName, row(owner, 'r-linked').guestSource], ['Sofía Ligada', 'inquiry']);
    assert.equal(row(owner, 'r-other-house').guestName, null, 'Consulta de otra casa');
    assert.deepEqual([row(owner, 'r-airbnb').guestName, row(owner, 'r-airbnb').guestSource, row(owner, 'r-airbnb').confirmationCode], ['Ana Airbnb', 'airbnb', 'HMAAA11111']);
    assert.equal(row(owner, 'r-airbnb-2').guestName, null, 'El CSV de otro dueño no nombra a sus huéspedes');
    const manual = row(owner, 'bd-manual'), hold = row(owner, 'bd-hold');
    assert.deepEqual([manual.manualBlock, manual.ownBlock, manual.blockedBy, manual.hold, manual.holdFor, manual.createdAt], [true, true, 'a', false, null, '2027-07-20T10:00:00.000Z']);
    assert.deepEqual([hold.ownBlock, hold.blockedBy, hold.hold, hold.holdFor], [false, 'admin', true, 'Cliente Apartado']);
    assert.equal(row(owner, 'bd-foreign'), undefined, 'Bloqueo de casa ajena');
    assert.ok(isRemovableBlock(manual) && isRemovableBlock(hold) && !isUnlockableBlock(manual));
    assert.ok(!isRemovableBlock(row(owner, 'r-account')) && !isRemovableBlock(row(owner, 'r-airbnb')));
    // El ADMIN ve todas las casas, pero no lee el CSV privado del dueño (T-5742).
    const admin = await occupationCalendar({ id: 'admin', role: 'ADMIN' }, 'es');
    assert.equal(row(admin, 'r-airbnb').guestName, null); assert.equal(row(admin, 'r-seller').guestName, 'Laura Cliente'); assert.ok(row(admin, 'bd-foreign'));
    assert.ok(!JSON.stringify(owner).includes('test.invalid'), 'Ni correos ni teléfonos en los datos del calendario');

    // Quitar un bloqueo de BlockDate: solo quien gestiona la casa, y con la casa correcta en la URL.
    const count = id => memory.prepare('SELECT count(*) n FROM BlockDate WHERE id = ?').get(id).n;
    setSession(null); assert.equal((await remove('pa', 'bd-manual')).status, 401);
    setSession({ user: { id: 'client' } }); assert.equal((await remove('pa', 'bd-manual')).status, 403);
    setSession({ user: { id: 'b' } }); assert.equal((await remove('pa', 'bd-manual')).status, 404, 'Colaborador ajeno');
    setSession({ user: { id: 'a' } });
    assert.equal((await remove('pb', 'bd-foreign')).status, 404); assert.equal((await remove('hidden', 'bd-manual')).status, 404, 'Casa equivocada en la URL');
    assert.equal((await remove('pa', 'no-existe')).status, 404);
    assert.deepEqual([count('bd-manual'), count('bd-foreign'), count('bd-hold')], [1, 1, 1]);
    assert.equal((await remove('pa', 'bd-manual')).status, 200); assert.equal(count('bd-manual'), 0);
    insert('BlockDate', { id: 'bd-manual', propertyId: 'pa', startDate: '2027-08-01', endDate: '2027-08-04', createdBy: 'a', createdAt: '2027-07-20 10:00:00' });

    // Tarjeta: quién rentó, de dónde salió el nombre, fechas, noches, código; el bloqueo se quita por su ruta.
    const calls = []; let confirmed = true;
    global.window = { confirm: () => confirmed };
    global.fetch = async (url, options) => { calls.push([url, options.method]);
      const [, id, blockId] = url.match(/^\/api\/properties\/([^/]+)\/calendar-blocks\/([^/]+)$/); return remove(id, blockId); };
    const propiedades = [{ id: 'pa', slug: 'pa', title: 'Casa Azul' }];
    for (locale of ['es', 'en', 'fr']) {
      const t = JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')).occupationCalendar;
      const render = (props = {}) => { index = 0; return Board({ propiedades, bookings: owner.bookings, ...props }); };
      const card = (month, day, props) => { hooks = {}; render(props); hooks[0] = month; hooks[4] = { id: 'pa', day };
        const node = find(render(props), n => n.props?.role === 'dialog')[0]; return { node, html: renderToStaticMarkup(node) }; };
      let view = card(new Date(2027, 2, 1), '2027-03-11');
      assert.ok(view.html.includes('Laura Cliente') && view.html.includes(t.guestFromInquiry) && view.html.includes(t.registeredBy), locale + ': cliente de la consulta');
      assert.ok(view.html.includes(t.nights.match(/other \{# ([^}]+)\}/)[1]) && view.html.includes(t.checkIn), locale + ': noches y entrada');
      assert.ok(find(view.node, n => n.type === 'a' && String(n.props.href).endsWith('/panel/reservas/r-seller')).length === 1, locale + ': enlace a la reserva');
      // La barra del mes lleva el nombre de quien rentó.
      const bars = find(render(), n => n.type === 'div' && n.props['aria-hidden'] === 'true' && String(n.props.style?.gridColumn || '').includes('span'));
      assert.deepEqual(bars.map(n => renderToStaticMarkup(n).replace(/<[^>]+>/g, '')), ['client', 'Laura Cliente']);
      view = card(new Date(2027, 6, 1), '2027-07-02');
      assert.ok(view.html.includes('Ana Airbnb') && view.html.includes(t.guestFromAirbnb) && view.html.includes('HMAAA11111'), locale + ': huésped de Airbnb por el CSV');
      view = card(new Date(2027, 6, 1), '2027-07-10', { airbnbNamesHint: true });
      assert.ok(view.html.includes(t.airbnbGuest) && view.html.includes(t.airbnbNameUnknown) && view.html.includes('/panel/ingresos'), locale + ': sin CSV, dice cómo verlo');
      assert.ok(!card(new Date(2027, 6, 1), '2027-07-10').html.includes('/panel/ingresos'), locale + ': el enlace al CSV es solo para el dueño');
      view = card(new Date(2027, 7, 1), '2027-08-10');
      assert.ok(view.html.includes(t.heldFor.replace('{name}', 'Cliente Apartado')) && view.html.includes(t.holdOrigin) && !view.html.includes(t.readOnly), locale + ': apartado con su cliente');
      view = card(new Date(2027, 7, 1), '2027-08-02');
      assert.ok(view.html.includes(t.blockedByYou) && view.html.includes(t.createdOn) && !view.html.includes(t.readOnly), locale + ': bloqueo propio');
      const unlock = find(view.node, n => n.type === 'button' && n.props.onClick?.toString().includes('unlock(b)'))[0];
      confirmed = false; await unlock.props.onClick(); assert.equal(calls.length, 0, locale + ': cancelar no borra');
      confirmed = true; await unlock.props.onClick();
      assert.deepEqual(calls.splice(0), [['/api/properties/pa/calendar-blocks/bd-manual', 'DELETE']]); assert.equal(count('bd-manual'), 0);
      const after = render();
      assert.ok(find(after, n => n.type === 'button' && n.props['aria-label']?.startsWith('2027-08-02 ·'))[0].props['aria-label'].endsWith(t.free), locale + ': el día queda libre sin recargar');
      assert.equal(find(after, n => n.props?.role === 'dialog').length, 0);
      insert('BlockDate', { id: 'bd-manual', propertyId: 'pa', startDate: '2027-08-01', endDate: '2027-08-04', createdBy: 'a', createdAt: '2027-07-20 10:00:00' });
    }
    assert.equal(memory.prepare('SELECT count(*) n FROM Message WHERE id = ?').get('m-hold').n, 1, 'Quitar un apartado no borra su consulta');

    // Solape: lo que registra el portal (apartado, reserva) gana al «no disponible» de la plataforma, que no dice quién.
    {
      locale = 'es';
      const t = JSON.parse(fs.readFileSync('apps/web/messages/es.json', 'utf8')).occupationCalendar;
      const platform = { id: 'ab-block', propertyId: 'pa', start: '2027-12-17', end: '2028-01-03', source: 'airbnb', icalKind: 'block', guestName: null };
      const hold = { blockId: 'bd-felix', propertyId: 'pa', start: '2027-12-20', end: '2027-12-23', source: 'manual', icalKind: null, guestName: null, manualBlock: true, hold: true, holdFor: 'Cliente de Félix', blockedBy: 'Félix Vendedor' };
      const board = (bookings, day) => { hooks = {}; index = 0; Board({ propiedades, bookings }); hooks[0] = new Date(2027, 11, 1); if (day) hooks[4] = { id: 'pa', day }; index = 0; return Board({ propiedades, bookings }); };
      const label = (tree, day) => find(tree, n => n.type === 'button' && n.props['aria-label']?.startsWith(day + ' ·'))[0].props['aria-label'];
      const barsOf = tree => find(tree, n => n.type === 'div' && n.props['aria-hidden'] === 'true' && String(n.props.style?.gridColumn || '').includes('span'))
        .map(n => [n.props.style.gridColumn, renderToStaticMarkup(n).replace(/<[^>]+>/g, '')]);
      const held = t.heldFor.replace('{name}', 'Cliente de Félix'), heldBar = t.barHeldFor.replace('{name}', 'Cliente de Félix');
      for (const order of [[platform, hold], [hold, platform]]) {
        const tree = board(order);
        assert.ok(label(tree, '2027-12-21').includes('Cliente de Félix'), 'El día solapado muestra el apartado, no el bloqueo de la plataforma');
        assert.ok(label(tree, '2027-12-18').includes(t.externalBlock) && label(tree, '2027-12-24').includes(t.externalBlock), 'Fuera del solape sigue el bloqueo de la plataforma');
        // Las barras no se enciman: tres tramos seguidos (17–19 plataforma, 20–22 apartado, 23–31 plataforma).
        assert.deepEqual(barsOf(tree), [['18 / span 3', t.barBlock], ['21 / span 3', heldBar], ['24 / span 9', t.barBlock]]);
        const html = renderToStaticMarkup(find(board(order, '2027-12-21'), n => n.props?.role === 'dialog')[0]);
        assert.ok(html.includes(held) && html.includes(t.externalBlock) && html.indexOf(held) < html.indexOf(t.externalBlock), 'La tarjeta lista los dos, el apartado primero');
      }
      // Mismas fechas exactas (el caso reportado): una sola barra, la del apartado.
      const same = board([platform, { ...hold, start: platform.start, end: platform.end }]);
      assert.deepEqual(barsOf(same), [['18 / span 15', heldBar]]);
      // Una reserva directa con nombre también gana al bloqueo de la plataforma.
      const direct = board([platform, { id: 'r-direct', propertyId: 'pa', start: '2027-12-26', end: '2027-12-29', source: 'manual', icalKind: null, guestName: 'Rosa Directa' }]);
      assert.ok(label(direct, '2027-12-27').includes('Rosa Directa'));
      assert.deepEqual(barsOf(direct).map(b => b[1]), [t.barBlock, 'Rosa Directa', t.barBlock]);
    }
    console.log('OK tarjeta del calendario: el portal gana al bloqueo de la plataforma en el mismo día, huésped por consulta/cuenta/CSV de Airbnb (solo del dueño), vendedor nunca como huésped, sin adivinar entre dos consultas, bloqueos con autor y cliente, DELETE de BlockDate con permisos, es/en/fr.');
  } finally { global.fetch = nativeFetch; global.window = nativeWindow; memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
