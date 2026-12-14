// T-6127: un calendario que se LEE bien pero no se puede GUARDAR ya no tumba la corrida de todas las casas.
// Caso real (3 al 13-dic-2026): Booking_icalKind_check en producción no aceptaba 'cleaning'; el primer evento de
// limpieza lanzaba y /api/cron/ical respondía 500 sin sincronizar ningún otro calendario.
// Aquí se reproduce con un trigger de SQLite que rechaza 'cleaning' solo en el feed «fb», igual que aquel CHECK.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, mockModule } = require('./test-property-access.cjs');

const calendars = {};
const day = d => Object.assign(new Date(`${d}T00:00:00`), { dateOnly: true });
mockModule('node-ical', { fromURL: async url => calendars[url] ?? { vcalendar: { type: 'VCALENDAR' } } });
const route = load('apps/web/src/app/api/cron/ical/route.ts');
const { FEED_ERRORS } = load('apps/web/src/lib/ical-sync-runner.ts');
const AUTH = 'Bearer secreto-ical-de-prueba-12345';
const call = () => route.GET(new Request('http://localhost/api/cron/ical', { headers: { authorization: AUTH } }));
const imported = feedId => memory.prepare('SELECT "startDate" s, "endDate" e FROM "Booking" WHERE "icalFeedId" = ? ORDER BY "startDate"').all(feedId).map(r => [r.s, r.e]);
const feedState = id => memory.prepare('SELECT "lastError" FROM "IcalFeed" WHERE "id" = ?').get(id);

(async () => {
  try {
    process.env.CRON_SECRET = AUTH.slice(7);
    // fb ya tenía una estancia futura que ahora Airbnb no lista: un guardado fallido NO debe liberarla.
    memory.prepare('INSERT INTO "Booking" ("id", "propertyId", "icalFeedId", "icalUid", "startDate", "endDate", "source") VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('vieja-fb', 'pb', 'fb', 'vieja@airbnb.com', '2027-09-01', '2027-09-05', 'airbnb');
    memory.exec(`CREATE TRIGGER "rechaza_cleaning_fb" BEFORE INSERT ON "Booking"
      WHEN NEW."icalFeedId" = 'fb' AND NEW."icalKind" = 'cleaning'
      BEGIN SELECT RAISE(ABORT, 'new row for relation "Booking" violates check constraint "Booking_icalKind_check"'); END`);

    calendars.fa = { vcalendar: { type: 'VCALENDAR' },
      a: { type: 'VEVENT', uid: 'a@airbnb.com', summary: 'Reserved', start: day('2027-07-10'), end: day('2027-07-12') } };
    // fb: una reserva y, pegado a ella, un bloqueo de 1 noche que el sync deduce como limpieza ('cleaning').
    calendars.fb = { vcalendar: { type: 'VCALENDAR' },
      r: { type: 'VEVENT', uid: 'r@airbnb.com', summary: 'Reserved', start: day('2027-08-01'), end: day('2027-08-04') },
      c: { type: 'VEVENT', uid: 'c@airbnb.com', summary: 'Airbnb (Not available)', start: day('2027-08-04'), end: day('2027-08-05') } };

    const errors = [], nativeError = console.error; console.error = (...args) => errors.push(args.join(' '));
    let res, body;
    try { res = await call(); body = await res.json(); } finally { console.error = nativeError; }

    assert.equal(res.status, 200, 'Un calendario que no se pudo guardar no da 500: la corrida sigue');
    assert.deepEqual([body.feeds, body.failedFeeds], [2, 1]);
    assert.deepEqual(body.failed, [{ feedId: 'fb', error: 'SAVE_FAILED' }]);
    assert.deepEqual(imported('fa'), [['2027-07-10', '2027-07-12']], 'El otro calendario sí se sincronizó');
    assert.ok(imported('fb').some(([s, e]) => s === '2027-09-01' && e === '2027-09-05'), 'No se liberan fechas del calendario que falló');
    assert.equal(feedState('fb').lastError, 'SAVE_FAILED', 'Queda marcado para el aviso del panel');
    assert.equal(feedState('fa').lastError, null);
    const log = errors.join('\n');
    assert.match(log, /fb leído pero no guardado \(SAVE_FAILED/);
    assert.ok(!log.includes('://') && !log.includes('insert into') && !log.includes('@airbnb.com'), 'El log no trae URL, consulta ni UIDs');

    // Si ya ningún calendario falla, todo vuelve a la normalidad.
    memory.exec('DROP TRIGGER "rechaza_cleaning_fb"');
    res = await call(); body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.failedFeeds, 0);
    assert.equal(feedState('fb').lastError, null);

    // El aviso del panel y los textos es/en/fr conocen el nuevo código.
    assert.ok(FEED_ERRORS.includes('SAVE_FAILED'));
    assert.match(fs.readFileSync('apps/web/src/components/panel/IcalFeedsEditor.tsx', 'utf8'), /'SAVE_FAILED'/);
    for (const lang of ['es', 'en', 'fr']) {
      const text = JSON.stringify(JSON.parse(fs.readFileSync(`apps/web/messages/${lang}.json`, 'utf8')));
      assert.match(text, /"SAVE_FAILED":"[^"]+"/, `${lang}: texto de SAVE_FAILED`);
    }

    // El SQL deja el CHECK al día aunque ya exista: borra y crea, nunca «si no existe».
    const migration = fs.readFileSync('scripts/sql/booking-ical-kind.sql', 'utf8').split('\n').filter(line => !line.startsWith('--')).join('\n');
    assert.match(migration, /DROP CONSTRAINT IF EXISTS "Booking_icalKind_check";\s*ALTER TABLE "Booking" ADD CONSTRAINT "Booking_icalKind_check"/);
    assert.match(migration, /'reservation', 'block', 'cleaning'/);
    assert.ok(!/IF NOT EXISTS \(SELECT 1 FROM pg_constraint/.test(migration), 'Sin el «si no existe» que dejó la regla vieja');

    console.log('OK sync iCal blindado: un calendario que no se guarda queda SAVE_FAILED (sin liberar fechas ni filtrar URL/consulta) y los demás se sincronizan (200); textos es/en/fr; SQL que recrea el CHECK.');
  } finally { memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
