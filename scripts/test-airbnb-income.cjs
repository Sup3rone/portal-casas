// T-5742: «Ingresos Airbnb» — lector del CSV de «Cobros pendientes», importador (sin duplicar, sin teléfono), liga con
// reservas, permisos (solo el dueño) y página en es/en/fr. SQLite en memoria; el DDL real vive en scripts/sql/airbnb-income.sql.
// scripts/fixtures/airbnb-pending.csv = el CSV real del cliente (03-12-2026) con huéspedes, teléfonos y códigos falsos;
// los importes son los reales: la suma de «Monto» debe dar 170,877.97 MXN.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, memory, setSession, setLocale } = require('./test-property-access.cjs');

const lib = load('apps/web/src/lib/airbnb-income.ts');
const service = load('apps/web/src/lib/airbnb-income-service.ts');
const importRoute = load('apps/web/src/app/api/panel/airbnb/import/route.ts');
const listingsRoute = load('apps/web/src/app/api/panel/airbnb/listings/route.ts');
const page = load('apps/web/src/app/[locale]/panel/ingresos/page.tsx').default;
const layout = load('apps/web/src/app/[locale]/panel/layout.tsx').default;
const report = load('apps/web/src/lib/monthly-report-service.ts');
const reportPage = load('apps/web/src/app/[locale]/panel/reporte/page.tsx').default;

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/airbnb-pending.csv'), 'utf8');
const as = (id, role) => setSession(id ? { user: { id, role } } : null);
const upload = (text, name = 'airbnb_pending.csv') => {
  const form = new FormData();
  if (text != null) form.set('file', new File([text], name, { type: 'text/csv' }));
  return importRoute.POST(new Request('http://localhost/api/panel/airbnb/import', { method: 'POST', body: form }));
};
const patch = body => listingsRoute.PATCH(new Request('http://localhost/api/panel/airbnb/listings', {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
const count = (table, where = '1 = 1', ...args) => memory.prepare(`SELECT count(*) AS n FROM "${table}" WHERE ${where}`).get(...args).n;
const text = node => !node || typeof node !== 'object' ? String(node ?? '') : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);
const findAll = (node, predicate, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(child => findAll(child, predicate, out)); return out; }
  if (predicate(node)) out.push(node);
  findAll(node.props?.children, predicate, out); return out;
};
const testId = (tree, id) => text(findAll(tree, node => node.props?.['data-testid'] === id)[0]);

(async () => {
  try {
    // ——— 1. Lector puro ———
    const rows = lib.parseAirbnbCsv(fixture);
    assert.equal(rows.length, 16);
    assert.equal(lib.sumCents(rows), 17_087_797, 'suma de control: 170,877.97 MXN');
    const byKind = rows.reduce((acc, row) => ({ ...acc, [row.kind]: (acc[row.kind] ?? 0) + 1 }), {});
    assert.deepEqual(byKind, { reservation: 4, vat_withholding: 4, isr_withholding: 4, host_tax: 4 });
    const first = rows.find(row => row.confirmationCode === 'HMTEST0001' && row.kind === 'reservation');
    assert.deepEqual({ payout: first.payoutDate, booked: first.bookedDate, start: first.startDate, end: first.endDate, nights: first.nights },
      { payout: '2026-12-26', booked: '2026-11-27', start: '2026-12-23', end: '2026-12-26', nights: 3 }, 'fechas mes/día/año');
    assert.deepEqual([first.amount, first.serviceFee, first.cleaningFee, first.grossEarnings, first.airbnbTaxes], [2_426_912, 553_088, 55_000, 2_980_000, 149_000], 'miles con coma');
    assert.equal(first.guestName, 'Ana Prueba');
    assert.ok(!JSON.stringify(rows).includes('+52'), 'el teléfono («Contacto») no sale del lector');
    assert.equal(new Set(rows.map(row => row.rowKey)).size, 16, 'una clave por renglón');
    // Sin BOM, CRLF y comillas con comas dentro: mismo resultado.
    assert.equal(lib.sumCents(lib.parseAirbnbCsv(fixture.replace(/^﻿/, '').replace(/\n/g, '\r\n'))), 17_087_797);
    assert.deepEqual(lib.parseCsv('a,"b, c","d ""e"""\n1,2,3'), [['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
    for (const bad of ['', 'Fecha,Tipo\n12/26/2026,Reservación', fixture.replace('12/26/2026', '2026-12-26'), fixture.replace('24269.12', '24.269,12'),
      fixture.replace('12/26/2026', '02/30/2026'), 'Fecha,Tipo,Moneda,Monto\n', '"abierto']) {
      assert.throws(() => lib.parseAirbnbCsv(bad), lib.AirbnbCsvError, JSON.stringify(bad.slice(0, 40)));
    }
    assert.equal(lib.parseCents('-2384.00'), -238_400);
    // Revisión de dinero (T-5742): coma decimal, otra moneda, mensualidades y renglones idénticos.
    assert.equal(lib.parseCents('1,234,567.89'), 123_456_789);
    for (const bad of ['5530,88', '1,23.00', '12,3456.00']) assert.throws(() => lib.parseCents(bad), lib.AirbnbCsvError, bad);
    assert.throws(() => lib.parseAirbnbCsv(fixture.replace(',MXN,', ',USD,')), error => error.message === 'airbnbCsvNotMxn');
    const NL = String.fromCharCode(10);
    const [head, line] = fixture.split(NL);
    const installments = lib.parseAirbnbCsv([head, line, line.replace(/^12\/26\/2026/, '01/26/2027').replace('24269.12', '1000.00')].join(NL));
    assert.equal(new Set(installments.map(row => row.rowKey)).size, 2, 'dos mensualidades del mismo código no se pisan');
    assert.equal(lib.sumCents(installments), 2_526_912);
    const twins = lib.parseAirbnbCsv([head, line, line].join(NL));
    assert.deepEqual(twins.map(row => row.rowKey), ['HMTEST0001|reservation|2026-12-26', 'HMTEST0001|reservation|2026-12-26#2'], 'renglones idénticos no se pierden');
    assert.equal(lib.centsToDecimal(-5), '-0.05');

    // ——— 2. Cálculos: neto estimado, estados y meses ———
    assert.equal(lib.estimateNet(2_980_000, lib.DEFAULT_RATES), 2_590_812, '29,800 → 25,908.12 como en el CSV real');
    assert.equal(lib.sumCents(rows.filter(row => row.confirmationCode === 'HMTEST0001')), 2_590_812, 'el estimado cuadra con lo que pagó Airbnb');
    assert.deepEqual(lib.parseRates({ serviceFee: '15', hostTax: 'x', vatWithholding: '-1', isrWithholding: '101' }),
      { ...lib.DEFAULT_RATES, serviceFee: 15 });
    const known = [
      { id: 'bk1', propertyId: 'pa', startDate: '2026-12-23', endDate: '2026-12-26', confirmationCode: 'HMTEST0001', rentAmount: null, cleaningCost: null },
      { id: 'bk2', propertyId: 'pa', startDate: '2026-12-28', endDate: '2027-01-02', confirmationCode: null, rentAmount: null, cleaningCost: null },
      { id: 'bk-future', propertyId: 'pa', startDate: '2027-03-01', endDate: '2027-03-05', confirmationCode: 'HMOTRA', rentAmount: '29250.00', cleaningCost: '550.00' },
      { id: 'bk-past', propertyId: 'pa', startDate: '2026-10-01', endDate: '2026-10-03', confirmationCode: null, rentAmount: '1000.00', cleaningCost: null },
    ];
    const stored = rows.map(({ rowKey, ...row }) => row);
    const listing = 'Luminoso y Amplio Depa Frente al Mar: Aria Ocean';
    const build = (today, map = new Map([[listing, 'pa']])) => lib.buildIncome({ transactions: stored, bookings: known, listingProperty: map, today, rates: lib.DEFAULT_RATES });
    const income = build('2026-12-29');
    const by = code => income.reservations.find(item => item.confirmationCode === code);
    assert.equal(by('HMTEST0001').bookingId, 'bk1', 'liga por código de confirmación');
    assert.equal(by('HMTEST0002').bookingId, 'bk2', 'liga por casa del anuncio + mismas fechas');
    assert.equal(by('HMTEST0001').status, 'paid', 'fecha de pago pasada → «Pagado según fecha»');
    assert.equal(by('HMTEST0002').status, 'pending', 'estancia en curso, pago por venir');
    assert.equal(by('HMTEST0003').status, 'confirmed', 'estancia por venir');
    assert.equal(by('HMTEST0001').net, 2_590_812);
    assert.equal(by('HMTEST0001').vatWithholding + by('HMTEST0001').isrWithholding, -312_900);
    const estimate = income.reservations.find(item => item.status === 'estimated');
    assert.equal(estimate.bookingId, 'bk-future', 'solo se estiman reservas sin CSV que no han terminado');
    assert.equal(estimate.net, 2_590_812, 'estimado con las tasas por omisión');
    assert.equal(estimate.estimateSource, 'booking', 'con renta capturada, el estimado sale de la reserva');
    assert.equal(estimate.gross - estimate.serviceFee + estimate.hostTax + estimate.vatWithholding + estimate.isrWithholding, estimate.net, 'el desglose estimado cuadra con su neto');
    const quotedOnly = lib.buildIncome({ transactions: [], listingProperty: new Map(), today: '2026-12-29', rates: lib.DEFAULT_RATES,
      bookings: [{ id: 'q', propertyId: 'pa', startDate: '2027-02-01', endDate: '2027-02-03', confirmationCode: null, rentAmount: null, cleaningCost: null, quotedRent: 400_000, quotedCleaning: 50_000 }] });
    assert.deepEqual([quotedOnly.reservations[0].estimateSource, quotedOnly.reservations[0].gross], ['pageRates', 450_000], 'sin renta capturada: tarifas de la página');
    const capturedWins = lib.buildIncome({ transactions: [], listingProperty: new Map(), today: '2026-12-29', rates: lib.DEFAULT_RATES,
      bookings: [{ id: 'c', propertyId: 'pa', startDate: '2027-02-01', endDate: '2027-02-03', confirmationCode: null, rentAmount: '1000.00', cleaningCost: null, quotedRent: 400_000, quotedCleaning: 50_000 }] });
    assert.deepEqual([capturedWins.reservations[0].estimateSource, capturedWins.reservations[0].gross], ['booking', 150_000], 'la renta capturada gana a la cotizada; la limpieza que falta sale de la página');
    const partial = lib.buildIncome({ transactions: [], listingProperty: new Map(), today: '2026-12-29', rates: lib.DEFAULT_RATES,
      bookings: [{ id: 'p', propertyId: 'pa', startDate: '2027-02-01', endDate: '2027-02-03', confirmationCode: null, rentAmount: null, cleaningCost: '550.00', quotedRent: 400_000, quotedCleaning: 50_000 }] });
    assert.equal(partial.reservations[0].gross, 455_000, 'limpieza capturada + renta cotizada (no solo la limpieza)');
    // Revisión de dinero: mensualidades, anuncio sin casa con dos casas en las mismas fechas, ajustes «otros».
    const tx = (over) => ({ kind: 'reservation', typeLabel: 'Reservación', confirmationCode: null, reservationStatus: null, bookedDate: null, startDate: '2026-11-01',
      endDate: '2026-12-31', nights: 60, guestName: null, listingName: null, currency: 'MXN', amount: 0, serviceFee: null, cleaningFee: null, grossEarnings: null, airbnbTaxes: null, ...over });
    const long = lib.buildIncome({ listingProperty: new Map(), today: '2026-12-29', rates: lib.DEFAULT_RATES, bookings: [], transactions: [
      tx({ confirmationCode: 'HMLONG', payoutDate: '2026-11-02', amount: 81_440, grossEarnings: 100_000, serviceFee: 18_560 }),
      tx({ confirmationCode: 'HMLONG', payoutDate: '2026-12-02', amount: 81_440, grossEarnings: 100_000, serviceFee: 18_560 })] });
    for (const month of ['2026-11', '2026-12']) {
      const section = lib.airbnbMonth(long, month);
      assert.deepEqual([section.totals.count, section.totals.gross, section.totals.net], [1, 100_000, 81_440], `mensualidad de ${month} en su mes`);
    }
    const twoHouses = lib.buildIncome({ listingProperty: new Map(), today: '2026-12-01', rates: lib.DEFAULT_RATES, transactions: [
      tx({ confirmationCode: 'HMA', listingName: 'L', startDate: '2026-12-11', endDate: '2026-12-13', payoutDate: '2026-12-13', amount: 100_000, grossEarnings: 100_000 })],
      bookings: ['p1', 'p2'].map(id => ({ id, propertyId: id, startDate: '2026-12-11', endDate: '2026-12-13', confirmationCode: null, rentAmount: '3000.00', cleaningCost: null }))});
    assert.equal(twoHouses.reservations.filter(item => item.status === 'estimated').length, 1, 'el renglón sin casa cubre una reserva, la otra se estima');
    const adjusted = lib.airbnbMonth(lib.buildIncome({ listingProperty: new Map(), today: '2026-12-29', rates: lib.DEFAULT_RATES, bookings: [], transactions: [
      tx({ confirmationCode: 'HMADJ', payoutDate: '2026-12-02', amount: 81_440, grossEarnings: 100_000, serviceFee: 18_560 }),
      tx({ confirmationCode: 'HMADJ', payoutDate: '2026-12-02', kind: 'other', typeLabel: 'Ajuste', amount: -20_000 })] }), '2026-12');
    const [adjLine] = adjusted.lines;
    assert.equal(adjLine.gross - adjLine.serviceFee + adjLine.hostTax + adjLine.withholdings, adjLine.net, 'con ajustes el desglose cuadra con el neto');
    assert.equal(adjLine.net, 61_440);
    assert.equal(income.reservations.length, 5);
    assert.equal(income.totals.net - income.totals.estimated, 17_087_797);
    assert.equal(income.totals.paid + income.totals.pending, 17_087_797);
    assert.deepEqual(income.months.map(month => month.month), ['2026-12', '2027-01', '2027-03']);
    assert.equal(income.unmatched, 0);
    assert.equal(build('2026-12-29', new Map()).unmatched, 3, 'sin anuncio asignado, solo la reserva con código queda ligada');
    // Anuncio sin casa + iCal sin código con las mismas fechas: la reserva del CSV no se vuelve a sumar como estimado.
    const unlinked = build('2026-12-29', new Map());
    assert.equal(unlinked.reservations.filter(item => item.status === 'estimated').map(item => item.bookingId).join(), 'bk-future', 'bk2 no se estima: ya viene en el CSV');
    assert.equal(unlinked.totals.net - unlinked.totals.estimated, 17_087_797);

    // ——— 3. Importador y permisos ———
    for (const [id, role, status] of [[null, null, 401], ['admin', 'ADMIN', 403], ['client', 'CLIENT', 403], ['viewer', 'VIEWER', 403]]) {
      as(id, role);
      assert.equal((await upload(fixture)).status, status, `${id} no importa`);
      assert.equal((await patch({ id: 'x', propertyId: null })).status, status);
    }
    as(null);
    const huge = await importRoute.POST(new Request('http://localhost/api/panel/airbnb/import', { method: 'POST', headers: { 'content-length': '999999999' }, body: 'x' }));
    assert.equal(huge.status, 401, 'sin sesión se rechaza antes de leer el cuerpo');
    assert.equal(count('AirbnbTransaction'), 0);
    memory.prepare('INSERT INTO "Booking" ("id", "propertyId", "startDate", "endDate", "source", "icalFeedId", "icalKind", "confirmationCode") VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bk-airbnb', 'pa', '2026-12-23', '2026-12-26', 'ical', 'fa', 'reservation', 'HMTEST0001');
    as('a', 'COLLABORATOR');
    assert.equal((await upload(null)).status, 400);
    const invalid = await upload('hola,mundo\n1,2');
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'invalidAirbnbCsv', code: 'INVALID_AIRBNB_CSV' });
    assert.equal((await (await upload('x'.repeat(lib.MAX_AIRBNB_CSV_BYTES + 1))).json()).code, 'AIRBNB_CSV_TOO_LARGE');
    assert.equal((await (await upload(fixture.replace(',MXN,', ',USD,'))).json()).code, 'AIRBNB_CSV_NOT_MXN');
    assert.equal(count('AirbnbImport'), 0, 'un archivo inválido no deja rastro');

    const imported = await upload(fixture);
    assert.equal(imported.status, 200);
    assert.deepEqual(await imported.json(), { status: 'imported', rows: 16, total: '170877.97', listings: 1 });
    assert.equal(count('AirbnbTransaction', '"ownerId" = ?', 'a'), 16);
    assert.equal(memory.prepare('SELECT sum(CAST("amount" AS REAL)) AS s FROM "AirbnbTransaction"').get().s.toFixed(2), '170877.97');
    const everything = JSON.stringify(memory.prepare('SELECT * FROM "AirbnbTransaction"').all()) + JSON.stringify(memory.prepare('SELECT * FROM "AirbnbImport"').all());
    assert.ok(!everything.includes('+52') && !everything.includes('0000 000'), 'el teléfono no se guarda');
    assert.ok(everything.includes('Ana Prueba'), 'el nombre del huésped sí, completo');
    const map = memory.prepare('SELECT * FROM "AirbnbListingMap" WHERE "ownerId" = ?').all('a');
    assert.deepEqual(map.map(row => [row.listingName, row.propertyId]), [[listing, 'pa']], 'anuncio asignado solo por el código de la reserva del iCal');

    const again = await (await upload(fixture, 'otra-vez.csv')).json();
    assert.equal(again.status, 'duplicate', 'el mismo archivo no se importa dos veces');
    assert.equal(count('AirbnbImport'), 1);
    // Un CSV posterior con un importe distinto actualiza el renglón; no lo duplica.
    const later = await (await upload(fixture.replace('24269.12', '24000.00'))).json();
    assert.equal(later.status, 'imported');
    assert.equal(count('AirbnbTransaction'), 16, 'misma reserva y tipo → se actualiza');
    assert.equal(memory.prepare(`SELECT "amount" FROM "AirbnbTransaction" WHERE "rowKey" = 'HMTEST0001|reservation|2026-12-26'`).get().amount, '24000.00');
    await upload(fixture); // vuelve al importe real (su archivo ya estaba: no cambia nada)
    assert.equal(memory.prepare(`SELECT "amount" FROM "AirbnbTransaction" WHERE "rowKey" = 'HMTEST0001|reservation|2026-12-26'`).get().amount, '24000.00');
    memory.prepare(`UPDATE "AirbnbTransaction" SET "amount" = '24269.12' WHERE "rowKey" = 'HMTEST0001|reservation|2026-12-26'`).run();

    // Asignar casa: solo una casa propia y solo un anuncio propio.
    const listingId = map[0].id;
    assert.equal((await patch({ id: listingId, propertyId: 'pb' })).status, 400, 'casa ajena');
    assert.equal((await patch({ id: listingId, propertyId: 'hidden' })).status, 200, 'casa propia (aunque no esté publicada)');
    assert.equal((await patch({ id: listingId, propertyId: null })).status, 200);
    assert.equal((await patch({ id: listingId, propertyId: 'pa' })).status, 200);
    assert.equal((await patch({ id: listingId })).status, 400);
    as('b', 'COLLABORATOR');
    assert.equal((await patch({ id: listingId, propertyId: 'pb' })).status, 400, 'anuncio de otro dueño');
    assert.equal(memory.prepare('SELECT "propertyId" FROM "AirbnbListingMap" WHERE id = ?').get(listingId).propertyId, 'pa');

    // ——— 4. Página: solo el dueño; el otro dueño no ve nada ajeno ———
    const render = (locale, searchParams = {}) => page({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(searchParams) });
    const other = await render('es');
    assert.match(testId(other, 'income-net'), /^\$?0\.00/, 'el otro dueño: total en cero');
    assert.ok(!text(other).includes('Ana Prueba'), 'el otro dueño no ve huéspedes ajenos');
    assert.ok(text(other).includes('Todavía no hay cobros'));
    as('admin', 'ADMIN');
    await assert.rejects(() => render('es'), error => error.status === 404, 'el ADMIN no ve los ingresos');
    as('a', 'COLLABORATOR');
    for (const locale of ['es', 'en', 'fr']) {
      setLocale(locale);
      const tree = await render(locale);
      const net = testId(tree, 'income-net');
      assert.match(net.replace(/\s/g, ''), /170[,.  ]?877[.,]97/, `${locale}: total neto ${net}`);
      assert.equal(findAll(tree, node => node.props?.['data-status']).length, 4, `${locale}: 4 reservas`);
      assert.ok(text(tree).includes('Ana Prueba'));
      assert.equal(findAll(tree, node => node.props?.['data-income-chart'] !== undefined).length, 1, `${locale}: gráfica`);
      assert.equal(findAll(tree, node => node.type === 'input' && node.props?.type === 'number').length, 4, `${locale}: tasas editables`);
    }
    setLocale('es');
    const recalculated = await render('es', { serviceFee: '10' });
    assert.equal(findAll(recalculated, node => node.type === 'input' && node.props?.name === 'serviceFee')[0].props.defaultValue, 10);

    // ——— 5. Reporte mensual: Airbnb aparte de las reservas de la página, por mes de pago ———
    memory.prepare('INSERT INTO "Booking" ("id", "propertyId", "startDate", "endDate", "source", "rentAmount", "cleaningCost", "taxes") VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bk-direct', 'pa', '2026-12-10', '2026-12-12', 'manual', '5000.00', '500.00', '0.00');
    memory.prepare('INSERT INTO "Booking" ("id", "propertyId", "startDate", "endDate", "source", "icalFeedId", "icalKind") VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('bk-airbnb-nocode', 'pa', '2026-12-05', '2026-12-07', 'ical', 'fa', 'reservation');
    // La página es la referencia: la reserva iCal sin renta capturada se estima con las tarifas de pa (sáb 5 base 3000 + dom 6
    // temporada 4000 + limpieza 500 = 7,500 brutos).
    memory.prepare('UPDATE "Property" SET "baseWeekdayPrice" = 2000, "baseWeekendPrice" = 3000, "cleaningPrice" = 500 WHERE id = ?').run('pa');
    memory.prepare('UPDATE "SeasonRate" SET "name" = ?, "startDate" = ?, "endDate" = ?, "weekdayPrice" = 3500, "weekendPrice" = 4000, "priority" = 1 WHERE id = ?')
      .run('Navidad', '2026-12-06', '2026-12-06', 'ra');
    const manager = { id: 'a', role: 'COLLABORATOR', canPublishProperties: false };
    const december = await report.loadMonthlyReport(manager, '2026-12', null, 'es');
    const quotedLine = december.airbnb.lines.find(line => line.status === 'estimated');
    assert.deepEqual([quotedLine.estimateSource, quotedLine.gross, quotedLine.serviceFee, quotedLine.hostTax, quotedLine.withholdings, quotedLine.net],
      ['pageRates', 750_000, 139_200, 120_000, -78_750, 652_050], 'estimado con tarifas de la página (base + temporada + limpieza) y tasas de Airbnb');
    assert.deepEqual([december.airbnb.totals.count, december.airbnb.totals.estimatedCount, december.airbnb.totals.estimated], [1, 1, 652_050],
      'el estimado se cuenta y suma aparte');
    setLocale('es');
    const decemberPage = await reportPage({ params: Promise.resolve({ locale: 'es' }), searchParams: Promise.resolve({ month: '2026-12' }) });
    const banner = text(findAll(decemberPage, node => node.props?.['data-airbnb-estimated-note'] != null)[0]);
    assert.match(banner, /1 reserva de Airbnb todavía no está en un CSV/);
    assert.match(text(decemberPage), /Airbnb · Estimado — pendiente CSV · tarifas de la página/);
    assert.match(text(decemberPage), /Airbnb · CSV · Confirmado/, 'la reserva que ya vino en el CSV dice CSV');
    const decemberSheet = (await report.reportSheet(december, 'es')).map(row => row.cells.map(c => c && typeof c === 'object' ? c.number : c ?? '').join('|'));
    assert.ok(decemberSheet.some(row => row.includes('Estimado — pendiente CSV (tarifas de la página)') && row.includes('|7500.00|') && row.includes('|6520.50|')), 'Excel/PDF: renglón estimado');
    assert.ok(decemberSheet.some(row => row.startsWith('Total Airbnb (1 reserva)')), 'el total cuenta solo reservas con CSV');
    // Al subir el CSV de esa estancia, el «Estimado» se quita y queda la cifra real del CSV.
    const importId = memory.prepare('SELECT id FROM "AirbnbImport" LIMIT 1').get().id;
    memory.prepare('INSERT INTO "AirbnbTransaction" ("id", "ownerId", "importId", "rowKey", "payoutDate", "kind", "typeLabel", "startDate", "endDate", "listingName", "currency", "amount", "grossEarnings", "serviceFee", "updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('tx-confirma', 'a', importId, 'sin-codigo|confirma', '2026-12-07', 'reservation', 'Reservación', '2026-12-05', '2026-12-07', 'Luminoso y Amplio Depa Frente al Mar: Aria Ocean', 'MXN', '6000.00', '7000.00', '1000.00', new Date().toISOString());
    const confirmed = await report.loadMonthlyReport(manager, '2026-12', null, 'es');
    assert.deepEqual([confirmed.airbnb.totals.estimatedCount, confirmed.airbnb.totals.count, confirmed.airbnb.totals.net], [0, 2, 2_590_812 + 600_000],
      'con CSV ya no hay estimado: la estancia suma con su cifra real');
    memory.prepare('DELETE FROM "AirbnbTransaction" WHERE id = ?').run('tx-confirma');
    assert.deepEqual(december.groups.flatMap(group => group.lines.map(line => line.id)), ['bk-direct'], 'la tabla de la página ya no lleva reservas de Airbnb');
    assert.equal(december.totals.total, '5500.00', 'el total de la página no suma Airbnb');
    assert.deepEqual(december.airbnb.lines.map(line => [line.confirmationCode, line.status]).sort(),
      [['HMTEST0001', 'confirmed'], [null, 'estimated']].sort((x, y) => String(x[0]).localeCompare(String(y[0]))).sort(), 'pago en diciembre: HMTEST0001 + iCal sin CSV como estimado');
    assert.equal(december.airbnb.totals.net, 2_590_812, 'neto Airbnb de diciembre (sin el estimado)');
    const january = await report.loadMonthlyReport(manager, '2027-01', null, 'es');
    assert.equal(january.airbnb.totals.net, 5_199_012, 'enero: HMTEST0002 (2-ene) + HMTEST0003 (7-ene)');
    assert.equal(january.airbnb.totals.count, 2);
    const march = await report.loadMonthlyReport(manager, '2027-03', null, 'es');
    assert.equal(december.airbnb.totals.net + january.airbnb.totals.net + march.airbnb.totals.net, 17_087_797, 'los meses de pago cuadran con el CSV');
    assert.equal((await report.loadMonthlyReport(manager, '2026-12', 'p1', 'es')).airbnb, null, 'con filtro de referidor no hay sección Airbnb');
    const sheet = await report.reportSheet(january, 'es');
    const flat = sheet.map(row => row.cells.map(c => c && typeof c === 'object' ? c.number : c ?? '').join('|'));
    assert.ok(flat.some(row => row.startsWith('Airbnb · por mes de pago')), 'Excel/PDF: encabezado de la sección');
    assert.ok(flat.some(row => row.startsWith('Total Airbnb (2 reservas)') && row.includes('|51990.12|')), 'Excel/PDF: total neto Airbnb de enero');
    assert.ok(!flat.some(row => row.includes('+52')), 'sin teléfono en el reporte');
    const pdf = await report.reportPdf(january, 'es');
    assert.ok(pdf.byteLength > 1000);
    for (const locale of ['es', 'en', 'fr']) {
      setLocale(locale);
      const tree = await reportPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ month: '2027-01' }) });
      assert.equal(findAll(tree, node => node.props?.['data-airbnb-status']).length, 2, `${locale}: 2 renglones Airbnb en enero`);
      assert.match(testId(tree, 'airbnb-net').replace(/\s/g, ''), /51[,.  ]?990[.,]12/);
    }
    setLocale('es');
    let mail;
    globalThis.__testMailer = message => { mail = message; };
    memory.prepare('UPDATE "User" SET "reportEmails" = ? WHERE id = ?').run(JSON.stringify(['dueno@test.invalid']), 'a');
    const sent = await report.deliverMonthlyReport({ id: 'a', name: 'a' }, '2027-01', 'manual', 'es');
    assert.equal(sent.status, 'sent', JSON.stringify(sent));
    assert.match(mail.html, /Airbnb \(aparte\): 2 reservas con pago este mes/);
    assert.doesNotMatch(mail.html, /Airbnb estimado/, 'enero no tiene estimados');
    await report.deliverMonthlyReport({ id: 'a', name: 'a' }, '2026-12', 'manual', 'es');
    assert.match(mail.html, /Airbnb estimado \(sin CSV todavía\): 1 reserva, neto aprox\. \$6,520\.50/);
    globalThis.__testMailer = undefined;

    // Si lo de Airbnb falla (p. ej. sin migración), el reporte de comisiones sale igual, con aviso.
    memory.exec('ALTER TABLE "AirbnbTransaction" RENAME TO "AirbnbTransactionOff"');
    const muted = console.error; console.error = () => {};
    let degraded;
    try { degraded = await report.loadMonthlyReport(manager, '2026-12', null, 'es'); }
    finally { console.error = muted; memory.exec('ALTER TABLE "AirbnbTransactionOff" RENAME TO "AirbnbTransaction"'); }
    assert.deepEqual([degraded.airbnb, degraded.airbnbFailed, degraded.totals.total], [null, true, '5500.00'], 'sin tablas de Airbnb el reporte sale igual');

    // ——— 6. Menú: «Ingresos Airbnb» solo para el dueño ———
    const nav = async () => text(await layout({ children: null, params: Promise.resolve({ locale: 'es' }) }));
    assert.ok((await nav()).includes('Ingresos Airbnb'));
    as('admin', 'ADMIN');
    assert.ok(!(await nav()).includes('Ingresos Airbnb'));

    console.log('OK: CSV de Airbnb (16 renglones, 170,877.97 MXN), sin duplicar, sin teléfono, ligado a reservas, solo el dueño, es/en/fr.');
  } catch (error) { console.error(error); process.exitCode = 1; }
})();
