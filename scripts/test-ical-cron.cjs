// T-5676 (Airbnb F4): /api/cron/ical sincroniza SOLO los calendarios iCal, para llamarlo cada 3 h desde
// GitHub Actions (Vercel Hobby solo permite un cron diario y /api/cron/daily también manda correos).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, mockModule } = require('./test-property-access.cjs');

const calendars = {}, mails = [];
const day = d => Object.assign(new Date(`${d}T00:00:00`), { dateOnly: true });
mockModule('node-ical', { fromURL: async url => { const value = calendars[url]; if (value instanceof Error) throw value; return value ?? { vcalendar: { type: 'VCALENDAR' } }; } });
globalThis.__testMailer = message => mails.push(message);
const route = load('apps/web/src/app/api/cron/ical/route.ts');
const call = auth => route.GET(new Request('http://localhost/api/cron/ical', { headers: auth ? { authorization: auth } : {} }));
const AUTH = 'Bearer secreto-ical-de-prueba-12345';
const imported = feedId => memory.prepare('SELECT "startDate" s, "endDate" e FROM "Booking" WHERE "icalFeedId" = ? ORDER BY "startDate"').all(feedId).map(r => [r.s, r.e]);

(async () => {
  try {
    // Falla cerrado: sin CRON_SECRET, sin cabecera o con otro secreto → 401 y no descarga nada.
    delete process.env.CRON_SECRET;
    assert.equal((await call(AUTH)).status, 401);
    process.env.CRON_SECRET = AUTH.slice(7);
    assert.equal((await call()).status, 401);
    assert.equal((await call('Bearer otro-secreto-distinto-123456')).status, 401);
    assert.deepEqual(imported('fa'), []);

    // Con secreto: sincroniza todos los feeds no anuales y responde el resumen sin URLs.
    calendars.fa = { vcalendar: { type: 'VCALENDAR' }, a: { type: 'VEVENT', uid: 'a@airbnb.com', start: day('2027-07-10'), end: day('2027-07-12') } };
    calendars.fb = new Error('ENOTFOUND');
    let res = await call(AUTH), body = await res.json();
    assert.equal(res.status, 200, 'Un feed caído no tumba la corrida');
    assert.deepEqual([body.feeds, body.synced, body.failedFeeds], [2, 1, 1]);
    assert.deepEqual(body.failed, [{ feedId: 'fb', error: 'FETCH_FAILED' }]);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(!JSON.stringify(body).includes('://'), 'Sin URLs de calendario en la respuesta');
    assert.deepEqual(imported('fa'), [['2027-07-10', '2027-07-12']]);
    assert.deepEqual(Object.keys(body).sort(), ['failed', 'failedFeeds', 'feeds', 'kept', 'removed', 'synced'], 'Solo iCal: ni reporte mensual ni avisos de gastos');

    // Ningún feed legible → 502 (el workflow falla y GitHub avisa por correo).
    calendars.fa = new Error('ECONNRESET');
    res = await call(AUTH);
    assert.equal(res.status, 502);
    assert.deepEqual(imported('fa'), [['2027-07-10', '2027-07-12']], 'Feed caído conserva sus fechas');
    assert.deepEqual(mails, [], 'No envía ningún correo');

    // El cron de Vercel sigue siendo uno diario; el de cada 3 h vive en GitHub Actions.
    assert.deepEqual(JSON.parse(fs.readFileSync('apps/web/vercel.json', 'utf8')).crons, [{ path: '/api/cron/daily', schedule: '0 12 * * *' }]);
    const workflow = fs.readFileSync('.github/workflows/ical-sync.yml', 'utf8');
    assert.match(workflow, /cron: '\d{1,2} \*\/3 \* \* \*'/, 'Cada 3 h');
    assert.match(workflow, /workflow_dispatch/);
    assert.match(workflow, /\/api\/cron\/ical/);
    assert.match(workflow, /secrets\.CRON_SECRET/);
    assert.ok(!/Bearer [A-Za-z0-9-]{16,}/.test(workflow), 'Sin secretos escritos en el workflow');

    // Sync Airbnb, fase B: clave propia para el cron externo de cada 30 min. Abre el sync iCal y NADA más.
    const daily = load('apps/web/src/app/api/cron/daily/route.ts');
    const OWN = 'Bearer clave-solo-ical-de-prueba-9876';
    process.env.ICAL_CRON_SECRET = OWN.slice(7);
    calendars.fa = { vcalendar: { type: 'VCALENDAR' }, b: { type: 'VEVENT', uid: 'b@airbnb.com', start: day('2027-08-01'), end: day('2027-08-04') } };
    const logs = [], nativeLog = console.log; console.log = (...args) => logs.push(args.join(' '));
    try { res = await call(OWN); } finally { console.log = nativeLog; }
    assert.equal(res.status, 200, 'ICAL_CRON_SECRET abre /api/cron/ical');
    assert.equal((await call(AUTH)).status, 200, 'CRON_SECRET sigue sirviendo (GitHub y el cron diario)');
    const dailyRes = await daily.GET(new Request('http://localhost/api/cron/daily', { headers: { authorization: OWN } }));
    assert.equal(dailyRes.status, 401, 'La clave del cron externo NO abre el cron diario (correos)');
    assert.deepEqual(mails, [], 'Ningún correo');
    // Rastro de lo liberado: la estancia del 10-jul ya no viene en el feed y se retira; queda en el log sin URL.
    assert.deepEqual(imported('fa'), [['2027-08-01', '2027-08-04']]);
    const trail = logs.find(line => line.startsWith('iCal retirado'));
    assert.ok(trail && trail.includes('"feedId":"fa"') && trail.includes('"start":"2027-07-10"') && trail.includes('"end":"2027-07-12"'), 'Rastro del retiro');
    assert.ok(!logs.join('\n').includes('://'), 'Sin URLs en el log');
    process.env.ICAL_CRON_SECRET = 'corta';
    const nativeError = console.error; console.error = () => {};
    try { assert.equal((await call('Bearer corta')).status, 401, 'Una clave de menos de 16 se ignora'); } finally { console.error = nativeError; }
    delete process.env.ICAL_CRON_SECRET;
    assert.equal((await call(OWN)).status, 401, 'Sin ICAL_CRON_SECRET configurada, esa clave no sirve');

    console.log('OK cron iCal: 401 sin secreto, clave propia ICAL_CRON_SECRET que no abre el cron diario, rastro de fechas liberadas, solo sincroniza iCal (sin correos ni reporte), 502 si ningún feed se lee, workflow cada 3 h sin secretos en el repo.');
  } finally { memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
