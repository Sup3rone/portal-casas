// T-6169 (fase 4 del diseño T-6128): ganancias del propietario (Dueño) en «Mis casas».
// Ganancia = reservas del portal + Airbnb neto − gastos pagados − mantenimientos − comisiones; sin cuota del administrador
// y solo totales por casa y mes (decisiones del 15-dic-2026). SQL real en SQLite en memoria (sin Neon) y SSR.
const assert = require('node:assert/strict');
const { load, memory, req, setSession, setLocale } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');
const { NextRequest } = req('next/server');

const run = (sql, ...args) => memory.prepare(sql).run(...args);
const insert = (table, row) => run(`INSERT INTO "${table}" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`, ...Object.values(row));
for (const [id, role] of [['owner', 'OWNER'], ['owner2', 'OWNER']]) insert('User', { id, role, email: id + '@test.invalid', name: id });
for (const [id, landlordId] of [['pa', 'owner'], ['hidden', 'owner'], ['pb', 'owner2']]) run('UPDATE "Property" SET "landlordId" = ? WHERE id = ?', landlordId, id);

const lib = load('apps/web/src/lib/landlord-earnings.ts');
const service = load('apps/web/src/lib/landlord-earnings-service.ts');
const route = load('apps/web/src/app/api/panel/landlord/earnings/route.ts');
const HousesPage = load('apps/web/src/app/[locale]/panel/mis-casas/page.tsx').default;
const xlsx = load('apps/web/src/lib/xlsx.ts');

const as = id => setSession(id ? { user: { id, role: 'ADMIN' } } : null); // JWT falsificado: manda el rol en BD.
const render = (locale, node) => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale, messages: require(`../apps/web/messages/${locale}.json`), timeZone: 'America/Mexico_City' }, node));
const get = query => route.GET(new NextRequest('http://localhost/api/panel/landlord/earnings?' + new URLSearchParams(query)));
// Lector ZIP mínimo: el texto de la hoja del Excel (mismo enfoque que test-expense-report).
function sheet(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22, count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), offset = view.getUint32(at + 42, true);
    const name = Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString('utf8');
    const begin = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    if (name === 'xl/worksheets/sheet1.xml') return Buffer.from(bytes.subarray(begin, begin + size)).toString('utf8');
    at += 46 + nameLength;
  }
  throw new Error('sin hoja');
}

async function main() {
  // 1. Reglas puras.
  assert.deepEqual(lib.monthsEnding('2027-02', 6), ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'], 'cruza el año');
  const houses = [{ id: 'h1', title: 'Casa B' }, { id: 'h2', title: 'Casa A' }];
  const pure = lib.buildLandlordEarnings('2026-11', houses, {
    bookings: [
      { propertyId: 'h1', startDate: '2026-11-30', rentAmount: '1234.55', cleaningCost: '100.00', commissionPercent: '12.50' }, // entra en nov
      { propertyId: 'h1', startDate: '2026-10-31', rentAmount: '9000.00', cleaningCost: null, commissionPercent: '10.00' },  // octubre: no
      { propertyId: 'h1', startDate: '2026-12-01', rentAmount: '9000.00', cleaningCost: null, commissionPercent: null },     // diciembre: no
      { propertyId: 'otra', startDate: '2026-11-10', rentAmount: '5000.00', cleaningCost: null, commissionPercent: null },  // casa ajena
      { propertyId: 'h2', startDate: '2026-11-02', rentAmount: null, cleaningCost: '300.00', commissionPercent: '10.00' },   // sin renta: sin comisión
    ],
    expenses: [
      { propertyId: 'h1', date: '2026-11-05', amount: '980.40', paid: true },
      { propertyId: 'h1', date: '2026-11-06', amount: '310.00', paid: false }, // sin pagar: no
      { propertyId: 'h1', date: '2026-12-01', amount: '50.00', paid: true },   // otro mes
    ],
    maintenances: [
      { propertyId: 'h2', status: 'terminado', actualCost: '5000.00', startDate: '2026-11-01', endDate: '2026-11-03', createdOn: '2026-10-01' },
      { propertyId: 'h2', status: 'en_proceso', actualCost: '700.00', startDate: '2026-11-01', endDate: null, createdOn: '2026-11-01' }, // sin terminar
      { propertyId: 'h2', status: 'terminado', actualCost: null, startDate: '2026-11-01', endDate: '2026-11-02', createdOn: '2026-11-01' }, // sin costo real
      { propertyId: 'h2', status: 'terminado', actualCost: '99.99', startDate: null, endDate: null, createdOn: '2026-11-20' }, // sin fechas: alta
      { propertyId: 'h2', status: 'terminado', actualCost: '1.00', startDate: '2026-10-30', endDate: '2026-12-02', createdOn: '2026-10-01' }, // terminó en dic
    ],
    airbnb: [
      { propertyId: 'h1', payoutDate: '2026-11-15', net: 432110, status: 'paid' },
      { propertyId: 'h1', payoutDate: '2026-11-28', net: 100000, status: 'pending' }, // CSV con pago a fin de mes: cuenta
      { propertyId: 'h1', payoutDate: '2026-11-20', net: 777700, status: 'estimated' }, // sin CSV: no suma
      { propertyId: null, payoutDate: '2026-11-15', net: 999900, status: 'paid' },      // anuncio sin casa: no
      { propertyId: 'h1', payoutDate: '2026-12-01', net: 111100, status: 'paid' },      // otro mes
    ],
  });
  assert.deepEqual(pure.rows.map(row => row.title), ['Casa A', 'Casa B'], 'orden por nombre; todas las casas, con o sin movimientos');
  const [a, b] = pure.rows;
  // Casa B: portal 1,234.55 + 100.00 (sin impuestos); comisión 1,234.55 × 12.5 % = 154.31875 → 154.32; Airbnb 4,321.10 + 1,000.00.
  assert.deepEqual({ portal: b.portal, airbnb: b.airbnb, income: b.income, expenses: b.expenses, maintenance: b.maintenance, commissions: b.commissions, profit: b.profit },
    { portal: '1334.55', airbnb: '5321.10', income: '6655.65', expenses: '980.40', maintenance: '0.00', commissions: '154.32', profit: '5520.93' });
  // Casa A: solo limpieza 300.00, sin comisión; mantenimientos 5,000.00 + 99.99 → pérdida.
  assert.deepEqual({ portal: a.portal, maintenance: a.maintenance, commissions: a.commissions, costs: a.costs, profit: a.profit },
    { portal: '300.00', maintenance: '5099.99', commissions: '0.00', costs: '5099.99', profit: '-4799.99' });
  assert.equal(pure.totals.profit, '720.94', 'total = suma de casas, con la pérdida restando');
  assert.deepEqual(pure.estimated, { count: 1, amount: '7777.00' });
  assert.equal(lib.buildLandlordEarnings('2026-11', [], { bookings: [], expenses: [], maintenances: [], airbnb: [] }).totals.profit, '0.00');

  // 2. Datos reales en SQLite: casas del propietario (pa, hidden) administradas por «a»; pb es de owner2 y la administra «b».
  insert('Booking', { id: 'k1', propertyId: 'pa', startDate: '2026-11-10', endDate: '2026-11-14', source: 'manual', guestUserId: 'client',
    rentAmount: '10000.00', cleaningCost: '500.00', taxes: '1680.00', commissionPercent: '10.00' });
  insert('Booking', { id: 'k2', propertyId: 'pa', startDate: '2026-10-30', endDate: '2026-11-02', source: 'manual', rentAmount: '3000.00' }); // octubre
  insert('Booking', { id: 'k3', propertyId: 'pa', startDate: '2026-11-12', endDate: '2026-11-14', source: 'ical', icalFeedId: 'fa', icalKind: 'reservation',
    confirmationCode: 'HMX1', rentAmount: '9999.00' }); // Airbnb: cuenta por su CSV, no como reserva del portal
  insert('Booking', { id: 'k4', propertyId: 'pb', startDate: '2026-11-10', endDate: '2026-11-12', source: 'manual', rentAmount: '7777.00' }); // casa ajena
  insert('Booking', { id: 'k5', propertyId: 'pa', startDate: '2026-11-20', endDate: '2026-11-22', source: 'host-block', rentAmount: '8888.00' }); // bloqueo
  insert('ExpenseType', { id: 'luz', name: 'Luz', fixed: 1, active: 1 });
  insert('ExpenseEntry', { id: 'e1', propertyId: 'pa', typeId: 'luz', date: '2026-11-05', amount: '980.40', paid: 1, createdBy: 'a' });
  insert('ExpenseEntry', { id: 'e2', propertyId: 'pa', typeId: 'luz', date: '2026-11-30', amount: '310.00', paid: 0, createdBy: 'a' });
  insert('ExpenseEntry', { id: 'e3', propertyId: 'pb', typeId: 'luz', date: '2026-11-10', amount: '999.00', paid: 1, createdBy: 'b' });
  insert('Maintenance', { id: 'm1', propertyId: 'pa', title: 'Bomba', kind: 'reparacion', status: 'terminado', actualCost: '1200.00', startDate: '2026-11-18', endDate: '2026-11-20', createdAt: '2026-11-18T12:00:00Z' });
  insert('Maintenance', { id: 'm2', propertyId: 'pa', title: 'Pintura', kind: 'mejora', status: 'en_proceso', actualCost: '500.00', startDate: '2026-11-01', createdAt: '2026-11-01T12:00:00Z' });
  insert('Maintenance', { id: 'm3', propertyId: 'hidden', title: 'Vidrio', kind: 'reparacion', status: 'terminado', actualCost: '300.55', startDate: '2026-11-02', createdAt: '2026-11-02T12:00:00Z' });
  insert('AirbnbImport', { id: 'i1', ownerId: 'a', filename: 'a.csv', contentHash: 'h1', rowCount: 1, total: '4321.10' });
  insert('AirbnbImport', { id: 'i2', ownerId: 'b', filename: 'b.csv', contentHash: 'h2', rowCount: 1, total: '5000.00' });
  insert('AirbnbListingMap', { id: 'l1', ownerId: 'a', listingName: 'Casa PA', propertyId: 'pa' });
  insert('AirbnbListingMap', { id: 'l2', ownerId: 'b', listingName: 'Casa PB', propertyId: 'pb' });
  const tx = (id, ownerId, importId, listingName, code, amount) => insert('AirbnbTransaction', { id, ownerId, importId, rowKey: id, payoutDate: '2026-11-15', kind: 'reservation',
    typeLabel: 'Reservación', confirmationCode: code, startDate: '2026-11-12', endDate: '2026-11-14', nights: 2, guestName: 'Huésped Airbnb', listingName, currency: 'MXN',
    amount, grossEarnings: amount, updatedAt: '2026-11-16T00:00:00Z' });
  tx('t1', 'a', 'i1', 'Casa PA', 'HMX1', '4321.10');
  tx('t2', 'b', 'i2', 'Casa PB', 'HMX2', '5000.00');

  const owner = { id: 'owner', role: 'OWNER' };
  const view = await service.loadLandlordEarnings(owner, '2026-11', 'es', '2026-12-15');
  assert.equal(view.airbnbFailed, false);
  assert.deepEqual(view.current.rows.map(row => row.propertyId), ['hidden', 'pa'], 'solo sus casas');
  // pa: portal 10,500 (sin impuestos ni Airbnb ni bloqueo); Airbnb 4,321.10; gasto pagado 980.40; mantenimiento 1,200; comisión 1,000.
  // hidden: mantenimiento 300.55. Total = 14,821.10 − 980.40 − 1,500.55 − 1,000.00 = 11,340.15.
  assert.deepEqual(view.current.totals, { portal: '10500.00', airbnb: '4321.10', income: '14821.10', expenses: '980.40', maintenance: '1500.55',
    commissions: '1000.00', costs: '3480.95', profit: '11340.15' });
  assert.deepEqual(view.history.map(item => item.month), ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
  assert.equal(view.history.at(-2).profit, '3000.00', 'octubre: la reserva que entró el 30');
  const other = await service.loadLandlordEarnings({ id: 'owner2', role: 'OWNER' }, '2026-11', 'es', '2026-12-15');
  assert.deepEqual(other.current.totals, { portal: '7777.00', airbnb: '5000.00', income: '12777.00', expenses: '999.00', maintenance: '0.00',
    commissions: '0.00', costs: '999.00', profit: '11778.00' }, 'owner2 ve solo pb, con el Airbnb de «b»');
  const admin = await service.loadLandlordEarnings({ id: 'admin', role: 'ADMIN' }, '2026-11', 'es', '2026-12-15');
  assert.equal(admin.current.totals.profit, '23118.15', 'el ADMIN ve todas las casas');
  // Un propietario degradado a cliente ya no ve nada (el rol se revalida en la consulta).
  run('UPDATE "User" SET role = ? WHERE id = ?', 'CLIENT', 'owner2');
  assert.deepEqual((await service.loadLandlordEarnings({ id: 'owner2', role: 'OWNER' }, '2026-11', 'es', '2026-12-15')).current.rows, []);
  run('UPDATE "User" SET role = ? WHERE id = ?', 'OWNER', 'owner2');

  // Revisión de dinero: el MISMO CSV importado por otro administrador (aquí el ADMIN, que administra otra casa del propietario)
  // no se cuenta dos veces, ni sus estimados inflan la nota. Cada casa toma solo las líneas de su administrador actual.
  insert('Property', { id: 'pc', ownerId: 'admin', landlordId: 'owner', published: 1, slug: 'pc', titleEs: 'pc', titleEn: 'pc', titleFr: 'pc', maxGuests: 4, rentalType: 'nocturna' });
  insert('AirbnbImport', { id: 'i3', ownerId: 'admin', filename: 'copia.csv', contentHash: 'h3', rowCount: 1, total: '4321.10' });
  tx('t3', 'admin', 'i3', 'Casa PA', 'HMX1', '4321.10'); // sin mapa de anuncio: se liga a pa por el código de confirmación
  const shared = await service.loadLandlordEarnings(owner, '2026-11', 'es', '2026-12-15');
  assert.equal(shared.current.totals.airbnb, '4321.10', 'HMX1 una sola vez');
  assert.equal(shared.current.totals.profit, '11340.15');
  assert.equal(shared.current.estimated.count, 0, 'sin estimados de otro administrador');
  assert.deepEqual(shared.current.rows.map(row => row.propertyId), ['hidden', 'pa', 'pc']);

  // Si Airbnb falla (p. ej. falta la tabla), lo demás sale igual y con aviso, también en el Excel que se guarda y reenvía.
  run('ALTER TABLE "AirbnbTransaction" RENAME TO "AirbnbTransactionX"');
  const original = console.error; console.error = () => {};
  try {
    const degraded = await service.loadLandlordEarnings(owner, '2026-11', 'es', '2026-12-15');
    assert.equal(degraded.airbnbFailed, true);
    assert.equal(degraded.current.totals.profit, '7019.05', 'sin Airbnb: 11,340.15 − 4,321.10');
    as('owner');
    const warned = sheet(new Uint8Array(await (await get({ month: '2026-11', locale: 'es' })).arrayBuffer()));
    assert.ok(warned.includes('No se pudieron leer los cobros de Airbnb'), 'Excel avisa que falta Airbnb');
  } finally { console.error = original; run('ALTER TABLE "AirbnbTransactionX" RENAME TO "AirbnbTransaction"'); }

  // Si las ganancias fallan del todo, «Mis casas» se muestra igual: aviso, solicitudes y casas (antes funcionaba sin ganancias).
  run('ALTER TABLE "ExpenseEntry" RENAME TO "ExpenseEntryX"');
  console.error = () => {};
  try {
    as('owner');
    const page = render('es', await HousesPage({ params: Promise.resolve({ locale: 'es' }), searchParams: Promise.resolve({ month: '2026-11' }) }));
    const m = require('../apps/web/messages/es.json');
    assert.ok(page.includes(m.landlord.earningsFailed) && page.includes(m.sellerRequests.incoming) && page.includes('>pa<'), 'página degradada');
  } finally { console.error = original; run('ALTER TABLE "ExpenseEntryX" RENAME TO "ExpenseEntry"'); }

  // 3. Descarga: solo el propietario o el ADMIN; mes y formato válidos.
  for (const [id, code] of [[null, 401], ['a', 403], ['client', 403]]) { as(id); assert.equal((await get({ month: '2026-11' })).status, code, String(id)); }
  as('owner');
  for (const bad of [{ month: '2026-13' }, {}, { month: '2026-11', format: 'csv' }, { month: '0005-03' }]) assert.equal((await get(bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(lib.monthsEnding('0005-02', 2), ['0005-01', '0005-02'], 'año con ceros');
  const excel = await get({ month: '2026-11', locale: 'es' });
  assert.equal(excel.status, 200);
  assert.match(excel.headers.get('Content-Disposition'), /ganancias-2026-11\.xlsx/);
  const text = sheet(new Uint8Array(await excel.arrayBuffer()));
  assert.ok(text.includes('11340.15') && text.includes('10500.00') && text.includes('Ganancias 2026-11'), 'Excel con las cifras');
  assert.ok(!text.includes('7777') && !text.includes('Huésped') && !text.includes('client'), 'Excel sin casas ajenas ni huéspedes');
  const pdf = await get({ month: '2026-11', format: 'pdf' });
  assert.equal(pdf.status, 200); assert.ok(Buffer.from(await pdf.arrayBuffer()).toString('latin1').startsWith('%PDF-1.4'));

  // 4. Página «Mis casas»: resumen, gráfica, tabla por casa y descargas; sin huéspedes. Un mes futuro o inválido = el actual.
  for (const locale of ['es', 'en', 'fr']) {
    setLocale(locale); as('owner');
    const m = require(`../apps/web/messages/${locale}.json`).landlord;
    const page = render(locale, await HousesPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ month: '2026-11' }) }));
    for (const key of ['profitMonth', 'income', 'costs', 'toApprove', 'chartTitle', 'downloadExcel', 'downloadPdf', 'housesTitle']) assert.ok(page.includes(m[key]), `${key} ${locale}`);
    assert.ok(page.includes('11,340.15') || page.includes('11 340,15') || page.includes('11 340,15'), `ganancia ${locale}`);
    assert.ok(page.includes('/api/panel/landlord/earnings?month=2026-11&amp;locale=' + locale), `descarga ${locale}`);
    assert.ok(!page.includes('Huésped') && !page.includes('>pb<'), `sin huéspedes ni casas ajenas ${locale}`);
    assert.ok(page.includes('>pa<') && page.includes('>hidden<'), `sus casas ${locale}`);
  }
  setLocale('es');
  const future = render('es', await HousesPage({ params: Promise.resolve({ locale: 'es' }), searchParams: Promise.resolve({ month: '2999-01' }) }));
  assert.ok(!future.includes('value="2999-01" selected'), 'mes futuro: no se acepta');
  console.log('test-landlord-earnings: OK');
}
main().catch(error => { console.error(error); process.exit(1); });
