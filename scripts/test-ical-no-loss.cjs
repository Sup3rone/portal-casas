// T-5674 (Airbnb F1): el sync iCal no pierde historial ni importes y no se fía de un feed vacío, cortado o enorme.
// Antes: toda fila del feed ausente en el .ics se borraba (pasadas, con importes y, con feed vacío, todas).
const assert = require('node:assert/strict');
const { load, memory, mockModule, req } = require('./test-property-access.cjs');
const { sql } = req('drizzle-orm');

const calendars = {};
mockModule('node-ical', { fromURL: async url => { const value = calendars[url]; if (value instanceof Error) throw value; return value; } });
const runner = load('apps/web/src/lib/ical-sync-runner.ts');
const lib = load('apps/web/src/lib/ical-sync.ts');

const day = d => Object.assign(new Date(`${d}T00:00:00`), { dateOnly: true });
const ev = (uid, start, end) => ({ type: 'VEVENT', uid, start: day(start), end: day(end) });
const FEED = { id: 'fa', propertyId: 'pa', url: 'fa', source: 'airbnb' };
const at = iso => new Date(iso);
const sync = now => runner.syncFeed(FEED, sql`true`, 8_000, now);
const ids = () => memory.prepare(`SELECT id FROM "Booking" WHERE "icalFeedId" = 'fa' ORDER BY id`).all().map(r => r.id);
const feedRow = () => ({ ...memory.prepare(`SELECT "lastError", "lastSyncedAt" FROM "IcalFeed" WHERE id = 'fa'`).get() });
const insert = row => memory.prepare(`INSERT INTO "Booking" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
  .run(...Object.values(row));
const base = { propertyId: 'pa', icalFeedId: 'fa', source: 'airbnb' };

(async () => {
  try {
    // Validación pura del texto descargado.
    assert.equal(lib.calendarTextError('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'), null);
    assert.equal(lib.calendarTextError('<html>login</html>'), 'NOT_A_CALENDAR');
    assert.equal(lib.calendarTextError('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\n'), 'TRUNCATED', 'Sin END:VCALENDAR');
    assert.equal(lib.calendarTextError('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nEND:VCALENDAR\r\n'), 'TRUNCATED', 'VEVENT sin cerrar');

    // Hoy (México) = 2026-12-03. Filas del feed que ya NO vienen en el .ics:
    insert({ id: 'past', ...base, icalUid: 'past', startDate: '2026-11-12', endDate: '2026-11-16' });         // estancia terminada
    insert({ id: 'now', ...base, icalUid: 'now', startDate: '2026-12-01', endDate: '2026-12-05' });           // en curso
    insert({ id: 'paid', ...base, icalUid: 'paid', startDate: '2027-01-10', endDate: '2027-01-12', rentAmount: '4500.00' });
    insert({ id: 'ref', ...base, icalUid: 'ref', startDate: '2027-01-20', endDate: '2027-01-22', referralMessageId: 'm1', commissionPercent: '10.00' });
    insert({ id: 'gone', ...base, icalUid: 'gone', startDate: '2027-02-01', endDate: '2027-02-03' });        // futura, sin datos propios
    insert({ id: 'own', propertyId: 'pa', startDate: '2027-02-10', endDate: '2027-02-12', source: 'manual' });

    calendars.fa = { vcalendar: { type: 'VCALENDAR' }, k: ev('keep', '2027-03-01', '2027-03-04') };
    let out = await sync(at('2026-12-03T18:00:00Z'));
    assert.equal(out.status, 'ok'); assert.equal(out.removed, 1, 'Solo se retira la futura sin datos propios');
    assert.equal(out.kept, 4, 'Ausentes conservadas: pasada, en curso, con importe y con referido');
    assert.deepEqual(ids().filter(id => id !== 'gone').length, ids().length, 'gone ya no está');
    for (const id of ['past', 'now', 'paid', 'ref']) assert.ok(ids().includes(id), `${id} se conserva`);
    assert.ok(memory.prepare(`SELECT 1 FROM "Booking" WHERE id = 'own'`).get(), 'Reserva manual intacta');

    // Feed vacío pero válido: NO borra a la primera; se marca y se confirma en una lectura posterior (≥ 30 min).
    insert({ id: 'future2', ...base, icalUid: 'future2', startDate: '2027-04-01', endDate: '2027-04-03' });
    calendars.fa = { vcalendar: { type: 'VCALENDAR' } };
    const before = ids();
    out = await sync(at('2026-12-03T19:00:00Z'));
    assert.deepEqual([out.status, out.error, out.removed], ['failed', 'EMPTY_FEED', 0]);
    assert.deepEqual(ids(), before, 'Primera lectura vacía no borra nada'); assert.equal(feedRow().lastError, 'EMPTY_FEED');
    out = await sync(at('2026-12-03T19:10:00Z'));
    assert.deepEqual([out.error, ids()], ['EMPTY_FEED', before], 'Segunda lectura demasiado pronto: sigue sin borrar');
    out = await sync(at('2026-12-03T19:45:00Z'));
    assert.equal(out.status, 'ok', 'Vacío confirmado tras ≥ 30 min'); assert.equal(feedRow().lastError, null);
    assert.deepEqual(ids().sort(), ['now', 'paid', 'past', 'ref'], 'Confirmado: se liberan solo futuras sin datos propios');
    out = await sync(at('2026-12-03T20:00:00Z'));
    assert.deepEqual([out.status, out.removed], ['ok', 0], 'Vacío sin nada que liberar no es alerta');

    // Descarga cortada, enorme o redirigida a red interna: no se toca nada.
    calendars.fa = { vcalendar: { type: 'VCALENDAR' }, k: ev('keep', '2027-03-01', '2027-03-04') };
    await sync(at('2026-12-03T21:00:00Z')); const snapshot = ids();
    for (const [value, error] of [
      ['BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART;VALUE=DATE:20270101\r\n', 'TRUNCATED'],
      [`BEGIN:VCALENDAR\r\nX-PAD:${'a'.repeat(2.1 * 1024 * 1024)}\r\nEND:VCALENDAR\r\n`, 'TOO_LARGE'],
      [{ __finalUrl: 'https://127.0.0.1/cal.ics', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' }, 'FETCH_FAILED'],
    ]) {
      calendars.fa = value; out = await sync(at('2026-12-03T21:30:00Z'));
      assert.deepEqual([out.status, out.error], ['failed', error]); assert.deepEqual(ids(), snapshot, `${error} conserva fechas`);
    }

    // Texto iCal real (parser real de node-ical): upsert normal.
    calendars.fa = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Synthetic//ES', 'BEGIN:VEVENT', 'UID:real-1@example.invalid',
      'DTSTAMP:20261203T120000Z', 'DTSTART;VALUE=DATE:20270510', 'DTEND;VALUE=DATE:20270514', 'SUMMARY:Reserved', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
    out = await sync(at('2026-12-03T22:00:00Z'));
    assert.equal(out.status, 'ok');
    assert.deepEqual({ ...memory.prepare(`SELECT "startDate" s, "endDate" e FROM "Booking" WHERE "icalUid" = 'real-1@example.invalid'`).get() }, { s: '2027-05-10', e: '2027-05-14' });

    console.log('OK iCal sin pérdida: ausentes pasadas/en curso/con importe/con referido se conservan; vacío se confirma en 2 lecturas ≥30 min; cortado, >2 MB o redirigido a red interna no toca fechas; parser real.');
  } finally { memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
