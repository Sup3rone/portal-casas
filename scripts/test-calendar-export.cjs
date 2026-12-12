// Sync Airbnb, fase A: calendario del portal en .ics para Airbnb. Qué se exporta (solo lo propio, sin eco del iCal),
// sin datos del huésped, formato RFC 5545, token revocable, permisos del panel y 503 (nunca vacío) si falla la base.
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
process.env.PUBLIC_SITE_URL = 'https://aliaforrent.vercel.app';
const lib = load('apps/web/src/lib/calendar-export.ts');
const manage = load('apps/web/src/app/api/properties/[id]/calendar-export/route.ts');
const feed = load('apps/web/src/app/api/calendar/[file]/route.ts');
const { default: Editor } = load('apps/web/src/components/panel/CalendarExportEditor.tsx');
const insert = (table, row) => memory.prepare(`INSERT INTO "${table}" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
const call = (method, id = 'pa') => manage[method](new Request('http://localhost/test', { method }), { params: Promise.resolve({ id }) });
const fetchIcs = file => feed.GET(new Request('http://localhost/api/calendar/' + file), { params: Promise.resolve({ file }) });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = days => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const compact = day => day.replaceAll('-', '');
const tokenOf = url => url.match(/\/api\/calendar\/([A-Za-z0-9_-]{32})\.ics$/)[1];

(async () => {
  try {
    // Formato puro: DTEND exclusivo, CRLF, líneas ≤ 75, rangos inválidos fuera, UID sin caracteres raros.
    const ics = lib.calendarIcs([{ uid: 'blockdate-' + 'x'.repeat(90), start: '2027-01-10', end: '2027-01-14' }, { uid: 'bad', start: '2027-01-05', end: '2027-01-05' },
      { uid: 'booking-a b@c', start: '2027-02-01', end: '2027-02-03' }], new Date('2026-12-11T18:00:00Z'), 'aliaforrent.vercel.app');
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
    assert.ok(ics.split('\r\n').every(line => line.length <= 75), 'Líneas plegadas a 75');
    assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2, 'Un rango vacío no se exporta');
    assert.ok(ics.includes('DTSTART;VALUE=DATE:20270110\r\nDTEND;VALUE=DATE:20270114') && ics.includes('DTSTAMP:20261211T180000Z'));
    assert.ok(ics.includes('UID:booking-abc@aliaforrent.vercel.app'));
    assert.equal(lib.exportTokenFromFile('abc.ics'), null); assert.equal(lib.newExportToken().length, 32);

    // Datos: lo propio de «pa» entra; lo de un iCal, otros orígenes, lo terminado y la otra casa, no.
    insert('Message', { id: 'm-secret', propertyId: 'pa', name: 'Cliente Secreto', email: 'secreto@test.invalid', phone: '3221234567', read: 0, body: '-' });
    insert('BlockDate', { id: 'bd-hold', propertyId: 'pa', startDate: plus(5), endDate: plus(9), createdBy: 'a', createdAt: '2026-12-01 10:00:00', messageId: 'm-secret' });
    insert('BlockDate', { id: 'bd-past', propertyId: 'pa', startDate: plus(-9), endDate: plus(-2), createdBy: 'a', createdAt: '2026-12-01 10:00:00' });
    insert('BlockDate', { id: 'bd-ends-today', propertyId: 'pa', startDate: plus(-3), endDate: today, createdBy: 'a', createdAt: '2026-12-01 10:00:00' });
    insert('Booking', { id: 'b-direct', propertyId: 'pa', startDate: plus(-1), endDate: plus(2), source: 'manual', guestUserId: 'client' });
    insert('Booking', { id: 'b-host', propertyId: 'pa', startDate: plus(20), endDate: plus(22), source: 'host-block' });
    insert('Booking', { id: 'b-ical', propertyId: 'pa', icalFeedId: 'fa', icalUid: 'x@airbnb.com', startDate: plus(30), endDate: plus(33), source: 'airbnb', icalKind: 'reservation' });
    // Candado propio contra el eco: aunque una fila del iCal dijera «manual», si trae feed no se exporta.
    insert('Booking', { id: 'b-ical-manual', propertyId: 'pa', icalFeedId: 'fa', icalUid: 'y@airbnb.com', startDate: plus(35), endDate: plus(37), source: 'manual' });
    insert('Booking', { id: 'b-airbnb-nofeed', propertyId: 'pa', startDate: plus(40), endDate: plus(42), source: 'airbnb' });
    insert('Booking', { id: 'b-google', propertyId: 'pa', startDate: plus(50), endDate: plus(52), source: 'google' });
    insert('Booking', { id: 'b-other-house', propertyId: 'pb', startDate: plus(5), endDate: plus(8), source: 'manual' });

    // Permisos del panel: sin sesión 401, cliente 403, colaborador ajeno 404; el dueño y el ADMIN sí.
    setSession(null); assert.equal((await call('POST')).status, 401);
    setSession({ user: { id: 'client' } }); assert.equal((await call('POST')).status, 403);
    setSession({ user: { id: 'b' } }); assert.equal((await call('POST')).status, 404, 'Casa ajena');
    assert.equal((await call('GET')).status, 404);
    setSession({ user: { id: 'a' } });
    assert.deepEqual(await (await call('GET')).json(), { url: null, createdAt: null, lastFetchedAt: null });
    let res = await call('POST'), status = await res.json();
    assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(status.url, /^https:\/\/aliaforrent\.vercel\.app\/api\/calendar\/[A-Za-z0-9_-]{32}\.ics$/);
    const first = tokenOf(status.url);
    assert.equal(memory.prepare('SELECT "createdBy" c FROM "CalendarExport" WHERE "propertyId" = ?').get('pa').c, 'a');

    // El .ics: 200, text/calendar, sin caché ni indexación, solo bloqueo propio + reserva directa + bloqueo de la propietaria.
    res = await fetchIcs(first + '.ics'); const body = await res.text();
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /^text\/calendar/);
    assert.equal(res.headers.get('cache-control'), 'no-store'); assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    const uids = [...body.matchAll(/^UID:([^@]+)@aliaforrent\.vercel\.app$/gm)].map(m => m[1]);
    assert.deepEqual(uids, ['booking-b-direct', 'blockdate-bd-hold', 'booking-b-host'], 'Orden por fecha; sin iCal, sin otros orígenes, sin lo terminado ni la otra casa');
    assert.ok(body.includes(`DTSTART;VALUE=DATE:${compact(plus(5))}\r\nDTEND;VALUE=DATE:${compact(plus(9))}`), 'Apartado con su salida libre');
    assert.ok(body.includes(`DTSTART;VALUE=DATE:${compact(plus(-1))}`), 'Una estancia en curso se sigue exportando');
    for (const secret of ['Cliente Secreto', 'secreto@', '3221234567', 'client', 'm-secret', 'Reserved']) assert.ok(!body.includes(secret), 'Sin datos del huésped: ' + secret);
    assert.equal(body.match(/SUMMARY:Not available/g).length, 3);
    assert.deepEqual([...(await (await fetchIcs(first + '.ics')).text()).matchAll(/^UID:(.+)$/gm)].map(m => m[1]), uids.map(u => u + '@aliaforrent.vercel.app'), 'UID estable entre lecturas');
    const fetched = await (await call('GET')).json();
    assert.ok(fetched.lastFetchedAt, 'La ficha muestra que alguien lo leyó');

    // Formas de enlace inválidas → 404 sin consultar.
    for (const file of ['x.ics', first, first + '.txt', first + 'a.ics', '../' + first + '.ics']) assert.equal((await fetchIcs(file)).status, 404, file);

    // Cambiar el enlace: el anterior deja de responder; el ADMIN también puede.
    setSession({ user: { id: 'admin' } });
    status = await (await call('POST')).json(); const second = tokenOf(status.url);
    assert.notEqual(second, first); assert.equal(status.lastFetchedAt, null);
    assert.equal((await fetchIcs(first + '.ics')).status, 404, 'El enlace anterior ya no sirve');
    assert.equal((await fetchIcs(second + '.ics')).status, 200);

    // Fallo de base → 503 con Retry-After, nunca un calendario vacío (Airbnb liberaría las fechas).
    memory.exec('ALTER TABLE "CalendarExport" RENAME TO "CalendarExportOff"');
    const nativeError = console.error; console.error = () => {};
    try { res = await fetchIcs(second + '.ics'); } finally { console.error = nativeError; memory.exec('ALTER TABLE "CalendarExportOff" RENAME TO "CalendarExport"'); }
    assert.equal(res.status, 503); assert.equal(res.headers.get('retry-after'), '600'); assert.ok(!(await res.text()).includes('VCALENDAR'));

    // Desactivar: 404 y la ficha vuelve a «sin enlace». La otra casa nunca tuvo enlace.
    status = await (await call('DELETE')).json();
    assert.deepEqual(status, { url: null, createdAt: null, lastFetchedAt: null });
    assert.equal((await fetchIcs(second + '.ics')).status, 404);
    assert.equal(memory.prepare('SELECT count(*) n FROM "CalendarExport"').get().n, 0);

    // Pantalla de la ficha en es/en/fr: sin enlace ofrece crearlo; con enlace muestra pasos, copiar, cambiar y desactivar.
    for (locale of ['es', 'en', 'fr']) {
      const t = JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')).calendarExport;
      const render = initial => { hooks = {}; index = 0; return renderToStaticMarkup(Editor({ propertyId: 'pa', initial })); };
      let html = render({ url: null, createdAt: null, lastFetchedAt: null });
      assert.ok(html.includes(t.create) && html.includes(t.empty) && !html.includes(t.copy), locale + ': sin enlace');
      html = render({ url: 'https://aliaforrent.vercel.app/api/calendar/' + 'a'.repeat(32) + '.ics', createdAt: null, lastFetchedAt: null });
      for (const key of ['copy', 'regenerate', 'disable', 'step1', 'step2', 'neverFetched']) assert.ok(html.includes(renderToStaticMarkup(React.createElement(React.Fragment, null, t[key]))), locale + ': ' + key);
      assert.ok(html.includes('readOnly') || html.includes('readonly'), locale + ': enlace de solo lectura');
    }
    console.log('OK exportación del calendario a Airbnb: solo lo propio (sin eco del iCal ni otros orígenes), sin datos del huésped, RFC 5545 (DTEND exclusivo, CRLF, plegado), UID estable, token revocable/cambiable, permisos 401/403/404, 503 nunca vacío, es/en/fr.');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { memory.close(); }
})();
