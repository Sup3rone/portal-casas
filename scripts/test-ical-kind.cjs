// T-5677 (Airbnb F2): el .ics de Airbnb distingue reserva («Reserved», con enlace a la reserva) de bloqueo
// («Airbnb (Not available)»). El sync guarda el tipo y el código de confirmación (nunca el enlace ni los dígitos
// del teléfono); los bloqueos dejan de contar como reservas en Reservas, reporte mensual y aviso de limpieza, pero
// siguen ocupando el calendario. Fixture SINTÉTICO con la estructura vista en un feed real (3-dic-2026).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, mockModule, req } = require('./test-property-access.cjs');
const { sql } = req('drizzle-orm');

const calendars = {};
mockModule('node-ical', { fromURL: async url => calendars[url] });
const lib = load('apps/web/src/lib/ical-sync.ts');
const runner = load('apps/web/src/lib/ical-sync-runner.ts');
const details = load('apps/web/src/lib/booking-details.ts');
const report = load('apps/web/src/lib/monthly-report-service.ts');
const { occupationCalendar } = load('apps/web/src/lib/occupation-calendar.ts');
const { isCleaningNoticeBooking } = load('apps/web/src/lib/cleaning-notice.ts');

const ADMIN = { id: 'admin', role: 'ADMIN', canPublishProperties: true };
const ics = events => ['BEGIN:VCALENDAR', 'PRODID:-//Synthetic//ES', 'CALSCALE:GREGORIAN', 'VERSION:2.0',
  ...events.flatMap(([uid, start, end, summary, description]) => ['BEGIN:VEVENT', 'DTSTAMP:20261203T120000Z',
    `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, `SUMMARY:${summary}`, `UID:${uid}`,
    ...(description ? [`DESCRIPTION:${description}`] : []), 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
const reservedDesc = code => `Reservation URL: https://www.airbnb.com/hosting/reservations/details/${code}\\nPhone Number (Last 4 Digits): 4321`;

(async () => {
  try {
    // Clasificación pura.
    assert.equal(lib.icalKind('Reserved'), 'reservation');
    assert.equal(lib.icalKind('Airbnb (Not available)'), 'block');
    assert.equal(lib.icalKind('CLOSED - Not available'), 'block', 'Booking.com');
    assert.equal(lib.icalKind('Blocked'), 'block');
    assert.equal(lib.icalKind('Mi evento de Google'), null, 'Otro texto: sin clasificar (se trata como hoy)');
    assert.equal(lib.icalKind(undefined), null);
    assert.equal(lib.confirmationCode(reservedDesc('HMAB12CD34')), 'HMAB12CD34');
    assert.equal(lib.confirmationCode('Reservation URL: https://evil.example/hosting/reservations/details/HMAB12CD34'), null, 'Solo enlaces de airbnb');
    assert.equal(lib.confirmationCode('Phone Number (Last 4 Digits): 4321'), null);
    assert.equal(lib.confirmationCode(undefined), null);

    // Sync con el parser real: guarda tipo y código; ni enlace ni teléfono.
    calendars.fa = ics([
      ['r1@airbnb.com', '20270110', '20270113', 'Reserved', reservedDesc('HMAB12CD34')],
      ['b1@airbnb.com', '20270113', '20270115', 'Airbnb (Not available)'],
      ['o1@example.invalid', '20270120', '20270121', 'Evento sin tipo'],
    ]);
    const out = await runner.syncFeed({ id: 'fa', propertyId: 'pa', url: 'fa', source: 'airbnb' }, sql`true`, 8_000, new Date('2026-12-03T18:00:00Z'));
    assert.equal(out.status, 'ok');
    const rows = Object.fromEntries(memory.prepare(`SELECT "icalUid" u, "icalKind" k, "confirmationCode" c FROM "Booking" WHERE "icalFeedId" = 'fa'`).all().map(r => [r.u, [r.k, r.c]]));
    assert.deepEqual(rows, { 'r1@airbnb.com': ['reservation', 'HMAB12CD34'], 'b1@airbnb.com': ['block', null], 'o1@example.invalid': [null, null] });
    const dump = JSON.stringify(memory.prepare(`SELECT * FROM "Booking"`).all());
    assert.ok(!dump.includes('4321') && !dump.includes('airbnb.com/hosting'), 'Ni dígitos del teléfono ni enlace guardados');

    // Si Airbnb convierte el bloqueo en reserva (mismo UID), se actualiza el tipo.
    calendars.fa = ics([['r1@airbnb.com', '20270110', '20270113', 'Reserved', reservedDesc('HMAB12CD34')],
      ['b1@airbnb.com', '20270113', '20270115', 'Reserved', reservedDesc('HMZZ98YY76')], ['o1@example.invalid', '20270120', '20270121', 'Evento sin tipo']]);
    await runner.syncFeed({ id: 'fa', propertyId: 'pa', url: 'fa', source: 'airbnb' }, sql`true`, 8_000, new Date('2026-12-03T19:00:00Z'));
    assert.deepEqual({ ...memory.prepare(`SELECT "icalKind" k, "confirmationCode" c FROM "Booking" WHERE "icalUid" = 'b1@airbnb.com'`).get() }, { k: 'reservation', c: 'HMZZ98YY76' });
    calendars.fa = ics([['r1@airbnb.com', '20270110', '20270113', 'Reserved', reservedDesc('HMAB12CD34')],
      ['b1@airbnb.com', '20270113', '20270115', 'Airbnb (Not available)'], ['o1@example.invalid', '20270120', '20270121', 'Evento sin tipo']]);
    await runner.syncFeed({ id: 'fa', propertyId: 'pa', url: 'fa', source: 'airbnb' }, sql`true`, 8_000, new Date('2026-12-03T20:00:00Z'));

    // Reservas del panel: sin bloqueos de Airbnb; con código.
    const listed = await details.listManagedBookings(ADMIN);
    const mine = listed.filter(row => row.startDate >= '2027-01-01' && row.startDate < '2027-02-01');
    assert.deepEqual(mine.map(row => [row.startDate, row.confirmationCode]).sort(), [['2027-01-10', 'HMAB12CD34'], ['2027-01-20', null]]);
    const block = memory.prepare(`SELECT id FROM "Booking" WHERE "icalUid" = 'b1@airbnb.com'`).get().id;
    await assert.rejects(() => details.getManagedBooking(block, ADMIN), error => error.status === 404, 'El detalle de un bloqueo no existe');
    await assert.rejects(() => details.updateBookingBreakdown(block, { rentAmount: '100', cleaningCost: '', taxes: '' }, ADMIN), error => error.status === 404);

    // Reporte mensual: el bloqueo no es una reserva del mes.
    const monthly = await report.loadMonthlyReport(ADMIN, '2027-01', null);
    const json = JSON.stringify(monthly);
    assert.ok(json.includes('2027-01-10'), 'La reserva sí está en el reporte');
    assert.ok(!json.includes('2027-01-15'), 'Reporte sin el bloqueo (13→15)');

    // Calendario: el bloqueo sigue ocupando las fechas y lleva su tipo; sin aviso de limpieza.
    const calendar = await occupationCalendar(ADMIN, 'es');
    const blockRow = calendar.bookings.find(b => b.id === block);
    assert.ok(blockRow, 'El bloqueo de Airbnb sigue en el calendario'); assert.equal(blockRow.icalKind, 'block');
    assert.equal(isCleaningNoticeBooking(blockRow), false, 'Sin aviso de limpieza para un bloqueo');
    assert.equal(isCleaningNoticeBooking({ source: 'airbnb', icalKind: 'reservation' }), true);
    assert.equal(isCleaningNoticeBooking({ source: 'airbnb', icalKind: null }), true, 'Sin clasificar: como hoy');

    // Textos es/en/fr y SQL con rollback.
    for (const lang of ['es', 'en', 'fr']) {
      const t = JSON.parse(fs.readFileSync(`apps/web/messages/${lang}.json`, 'utf8'));
      assert.ok(t.bookingDetail.confirmationCode, `${lang}.bookingDetail.confirmationCode`);
      assert.ok(t.occupationCalendar.externalBlock, `${lang}.occupationCalendar.externalBlock`);
      assert.ok(t.panel.externalBlockSource, `${lang}.panel.externalBlockSource`);
    }
    const migration = fs.readFileSync('scripts/sql/booking-ical-kind.sql', 'utf8');
    assert.match(migration, /ADD COLUMN IF NOT EXISTS "icalKind"/); assert.match(migration, /ADD COLUMN IF NOT EXISTS "confirmationCode"/);
    assert.match(migration, /Rollback/i);

    console.log('OK iCal reserva vs bloqueo: tipo y código desde el .ics (parser real), sin enlace ni teléfono; bloqueos fuera de Reservas, detalle, reporte y limpieza; siguen en el calendario; textos es/en/fr; SQL con rollback.');
  } finally { memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
