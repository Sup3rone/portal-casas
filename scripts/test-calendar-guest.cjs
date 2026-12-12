// Sync Airbnb, fase C: «Anotar quién rentó» desde la tarjeta del calendario. Permisos, validación, prioridad sobre lo
// deducido, el sync iCal no lo borra ni lo usa para retener fechas, y la tarjeta en es/en/fr.
// Handlers y SQL reales en SQLite en memoria; sin red ni Neon.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, mockModule, setSession } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server');
let hooks = {}, index = 0, locale = 'es';
mockModule('react', { ...React, useState(initial) {
  const slot = index++;
  if (!(slot in hooks)) hooks[slot] = typeof initial === 'function' ? initial() : initial;
  return [hooks[slot], value => { hooks[slot] = typeof value === 'function' ? value(hooks[slot]) : value; }];
} });
mockModule('next-intl', { useLocale: () => locale, useTranslations: namespace => req('next-intl').createTranslator({ locale, namespace,
  messages: JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')), onError: error => { throw error; } }) });
mockModule('@/i18n/navigation', { useRouter: () => ({ refresh() {} }) });
const calendars = {};
const day = d => Object.assign(new Date(`${d}T00:00:00`), { dateOnly: true });
mockModule('node-ical', { fromURL: async url => calendars[url] ?? { vcalendar: { type: 'VCALENDAR' } } });
const { default: Board } = load('apps/web/src/components/CalendarBoard.tsx');
const { occupationCalendar } = load('apps/web/src/lib/occupation-calendar.ts');
const route = load('apps/web/src/app/api/properties/[id]/calendar-guest/route.ts');
const cron = load('apps/web/src/app/api/cron/ical/route.ts');
const insert = (table, row) => memory.prepare(`INSERT INTO "${table}" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
const find = (node, predicate, out = []) => { if (!node || typeof node !== 'object') return out; if (predicate(node)) out.push(node); for (const child of [node.props?.children].flat(Infinity)) find(child, predicate, out); return out; };
const patch = (body, id = 'pa') => route.PATCH(new Request('http://localhost/test', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const noted = (table, id) => ({ ...memory.prepare(`SELECT "guestName" n, "guestNameSource" s FROM "${table}" WHERE id = ?`).get(id) });
const entry = async (key, value) => (await occupationCalendar({ id: 'a', role: 'COLLABORATOR', canPublishProperties: false }, 'es')).bookings.find(b => b[key] === value);

(async () => {
  try {
    // Un bloqueo de Airbnb (sin nombre), un bloqueo manual, una reserva directa con consulta ligada y una ajena.
    insert('Booking', { id: 'ab-block', propertyId: 'pa', icalFeedId: 'fa', icalUid: 'blk@airbnb.com', startDate: '2027-12-17', endDate: '2028-01-03', source: 'airbnb', icalKind: 'block' });
    insert('Message', { id: 'm-link', propertyId: 'pa', name: 'Consulta Ligada', email: 'x@test.invalid', body: '-', read: 0 });
    insert('Booking', { id: 'r-direct', propertyId: 'pa', startDate: '2027-11-01', endDate: '2027-11-04', source: 'manual', referralMessageId: 'm-link' });
    insert('BlockDate', { id: 'bd-own', propertyId: 'pa', startDate: '2027-10-01', endDate: '2027-10-05', createdBy: 'a', createdAt: '2027-09-01 10:00:00' });
    insert('Booking', { id: 'r-foreign', propertyId: 'pb', startDate: '2027-10-01', endDate: '2027-10-03', source: 'manual' });

    // Permisos: sin sesión 401, cliente 403, colaborador ajeno 404, casa equivocada en la URL 404.
    setSession(null); assert.equal((await patch({ bookingId: 'ab-block', name: 'X' })).status, 401);
    setSession({ user: { id: 'client' } }); assert.equal((await patch({ bookingId: 'ab-block', name: 'X' })).status, 403);
    setSession({ user: { id: 'b' } }); assert.equal((await patch({ bookingId: 'ab-block', name: 'X' })).status, 404);
    assert.equal((await patch({ blockId: 'bd-own', name: 'X' })).status, 404, 'Bloqueo de una casa ajena');
    assert.equal((await patch({ blockId: 'bd-own', name: 'X' }, 'pb')).status, 404, 'Bloqueo ajeno usando su propia casa en la URL');
    assert.equal(noted('BlockDate', 'bd-own').n, null);
    setSession({ user: { id: 'a' } });
    assert.equal((await patch({ bookingId: 'r-foreign', name: 'X' }, 'pb')).status, 404, 'Reserva de otra persona');
    assert.equal((await patch({ bookingId: 'ab-block', name: 'X' }, 'hidden')).status, 404, 'Casa equivocada en la URL');
    assert.equal(noted('Booking', 'ab-block').n, null);

    // Validación: uno solo de bookingId/blockId, nombre de una línea y ≤ 80, sin campos extra.
    for (const body of [{ name: 'X' }, { bookingId: 'ab-block', blockId: 'bd-own', name: 'X' }, { bookingId: 'ab-block', name: 'x'.repeat(81) },
      { bookingId: 'ab-block', name: 'Ana\u0007' }, { bookingId: 'ab-block', name: 5 }, { bookingId: 'ab-block', name: 'X', guestNameSource: 'csv' }]) {
      assert.equal((await patch(body)).status, 400, JSON.stringify(body));
    }
    assert.equal(noted('Booking', 'ab-block').n, null);

    // Guardar: espacios normalizados, fuente «manual»; el calendario lo muestra y gana sobre la consulta ligada.
    let res = await patch({ bookingId: 'ab-block', name: '  Rosa   de Félix  ' });
    assert.equal(res.status, 200); assert.deepEqual(await res.json(), { guestName: 'Rosa de Félix' });
    assert.deepEqual(noted('Booking', 'ab-block'), { n: 'Rosa de Félix', s: 'manual' });
    assert.equal((await patch({ bookingId: 'r-direct', name: 'Nombre Corregido' })).status, 200);
    assert.equal((await patch({ blockId: 'bd-own', name: 'Renta por fuera' })).status, 200);
    let e = await entry('id', 'ab-block'); assert.deepEqual([e.guestName, e.guestSource], ['Rosa de Félix', 'manual']);
    e = await entry('id', 'r-direct'); assert.deepEqual([e.guestName, e.guestSource], ['Nombre Corregido', 'manual'], 'Lo anotado gana sobre la consulta');
    e = await entry('blockId', 'bd-own'); assert.deepEqual([e.guestName, e.guestSource], ['Renta por fuera', 'manual']);
    // Quitar: vuelve lo deducido.
    assert.deepEqual(await (await patch({ bookingId: 'r-direct', name: '' })).json(), { guestName: null });
    e = await entry('id', 'r-direct'); assert.deepEqual([e.guestName, e.guestSource], ['Consulta Ligada', 'inquiry']);

    // Sync iCal: si Airbnb sigue mandando el bloqueo, el nombre se conserva; si lo quita, las fechas se liberan igual.
    process.env.CRON_SECRET = 'secreto-ical-de-prueba-12345';
    const sync = () => cron.GET(new Request('http://localhost/api/cron/ical', { headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } }));
    const nativeLog = console.log; console.log = () => {};
    try {
      calendars.fa = { vcalendar: { type: 'VCALENDAR' }, blk: { type: 'VEVENT', uid: 'blk@airbnb.com', summary: 'Airbnb (Not available)', start: day('2027-12-17'), end: day('2028-01-04') } };
      await sync();
      assert.deepEqual(noted('Booking', 'ab-block'), { n: 'Rosa de Félix', s: 'manual' }, 'El upsert del sync no borra el nombre');
      assert.equal(memory.prepare('SELECT "endDate" e FROM "Booking" WHERE id = ?').get('ab-block').e, '2028-01-04', 'Y sí actualiza las fechas');
      calendars.fa = { vcalendar: { type: 'VCALENDAR' }, other: { type: 'VEVENT', uid: 'otro@airbnb.com', start: day('2028-02-01'), end: day('2028-02-03') } };
      await sync();
    } finally { console.log = nativeLog; }
    assert.equal(memory.prepare('SELECT count(*) n FROM "Booking" WHERE id = ?').get('ab-block').n, 0, 'Un nombre anotado no retiene fechas que Airbnb liberó');

    // Tarjeta en es/en/fr: el bloqueo anotado muestra el nombre, «Anotado a mano» y el botón para cambiarlo;
    // sin nombre ofrece anotarlo; un huésped con nombre deducido no lo ofrece; la limpieza tampoco.
    const propiedades = [{ id: 'pa', slug: 'pa', title: 'Casa Del Canto' }];
    const base = { propertyId: 'pa', icalKind: null, confirmationCode: null, referredBy: null, registeredBy: null, manualBlock: false, ownBlock: false, blockedBy: null, hold: false, holdFor: null, createdAt: null };
    const bookingsFixture = [
      { ...base, id: 'k1', start: '2027-12-17', end: '2028-01-03', source: 'airbnb', icalKind: 'block', guestName: 'Rosa de Félix', guestSource: 'manual' },
      { ...base, id: 'k2', start: '2027-12-05', end: '2027-12-08', source: 'airbnb', icalKind: 'block', guestName: null, guestSource: null },
      { ...base, id: 'k3', start: '2027-12-10', end: '2027-12-13', source: 'airbnb', icalKind: 'reservation', guestName: 'Ana Csv', guestSource: 'airbnb' },
      { ...base, id: 'k4', start: '2027-12-13', end: '2027-12-14', source: 'airbnb', icalKind: 'cleaning', guestName: null, guestSource: null }];
    for (locale of ['es', 'en', 'fr']) {
      const t = JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')).occupationCalendar;
      const card = day => { hooks = {}; index = 0; Board({ propiedades, bookings: bookingsFixture }); hooks[0] = new Date(2027, 11, 1); hooks[4] = { id: 'pa', day }; index = 0;
        const node = find(Board({ propiedades, bookings: bookingsFixture }), n => n.props?.role === 'dialog')[0]; return renderToStaticMarkup(node); };
      let html = card('2027-12-20');
      assert.ok(html.includes('Rosa de Félix') && html.includes(t.guestNoted) && html.includes(t.editGuest), locale + ': bloqueo anotado');
      assert.ok(!html.includes(t.platformBlockNote), locale + ': lo anotado reemplaza la nota genérica');
      html = card('2027-12-06'); assert.ok(html.includes(t.annotateGuest) && html.includes(t.platformBlockNote), locale + ': sin nombre ofrece anotarlo');
      html = card('2027-12-11'); assert.ok(html.includes('Ana Csv') && !html.includes(t.annotateGuest) && !html.includes(t.editGuest), locale + ': nombre deducido, sin formulario');
      html = card('2027-12-13'); assert.ok(!html.includes(t.annotateGuest), locale + ': la limpieza no se anota');
      // La barra del tramo dice el nombre anotado.
      hooks = {}; index = 0; Board({ propiedades, bookings: bookingsFixture }); hooks[0] = new Date(2027, 11, 1); index = 0;
      const bars = find(Board({ propiedades, bookings: bookingsFixture }), n => n.type === 'div' && n.props['aria-hidden'] === 'true' && String(n.props.style?.gridColumn || '').includes('span'))
        .map(n => renderToStaticMarkup(n).replace(/<[^>]+>/g, ''));
      assert.ok(bars.includes('Rosa de Félix') && bars.includes(t.barBlock), locale + ': barra con el nombre anotado');
    }
    console.log('OK anotar quién rentó: permisos 401/403/404, validación (una línea, ≤ 80, un solo destino), gana sobre lo deducido, quitar vuelve a lo deducido, el sync no lo borra ni retiene fechas por él, tarjeta y barra es/en/fr.');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { memory.close(); }
})();
