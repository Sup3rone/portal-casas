// T-6164 (roles, fase 2b): el vendedor pide fechas, el propietario o el administrador decide, aprobada = apartado 48 h,
// vendida = reserva con comisión, liberada o vencida = fechas libres. SQL real en SQLite en memoria (sin Neon).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, setSession, setLocale } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');

const run = (sql, ...args) => memory.prepare(sql).run(...args);
const one = (sql, ...args) => memory.prepare(sql).get(...args);
const user = (id, role) => run('INSERT INTO "User" (id,email,role,name) VALUES (?,?,?,?)', id, id + '@test.invalid', role, id);
user('owner', 'OWNER'); user('owner2', 'OWNER'); user('seller', 'CLIENT'); user('seller2', 'CLIENT');
for (const [id, landlordId] of [['pa', 'owner'], ['hidden', 'owner'], ['pb', 'owner2']]) run('UPDATE "Property" SET "landlordId" = ? WHERE id = ?', landlordId, id);
run('UPDATE "Property" SET "baseWeekdayPrice" = 1000, "baseWeekendPrice" = 1500, "cleaningPrice" = 500 WHERE id = ?', 'pa');
const partner = (id, ownerId, userId) => run('INSERT INTO "Partner" (id,name,"commissionPercent",active,"ownerId","userId","canRequestDates") VALUES (?,?,?,?,?,?,?)', id, 'Vendedor ' + id, '10.00', 1, ownerId, userId, 1);
partner('v-a', 'a', 'seller'); partner('v-a2', 'a', 'seller2');
run('INSERT INTO "PartnerProperty" ("partnerId","propertyId","assignedById") VALUES (?,?,?)', 'v-a', 'pa', 'owner');
// seller2 es vendedor válido del mismo administrador pero NO tiene pa asignada.

const lib = load('apps/web/src/lib/seller-requests.ts');
const ask = load('apps/web/src/app/api/seller-requests/route.ts');
const step = load('apps/web/src/app/api/seller-requests/[id]/route.ts');
const { portalEvents } = load('apps/web/src/lib/calendar-export.ts');
const SellerHouses = load('apps/web/src/components/SellerHouses.tsx').default;
const HousesPage = load('apps/web/src/app/[locale]/panel/mis-casas/page.tsx').default;
const InboxPage = load('apps/web/src/app/[locale]/panel/bandeja/page.tsx').default;

const mails = [];
globalThis.__testMailer = message => { mails.push(message); };
const as = id => setSession(id ? { user: { id, role: 'ADMIN' } } : null); // JWT falsificado: manda el rol en BD.
const post = (url, body) => new Request('http://localhost' + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const request = body => ask.POST(post('/api/seller-requests', body));
const act = (id, action) => step.POST(post('/api/seller-requests/' + id, { action }), { params: Promise.resolve({ id }) });
const render = (locale, node) => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale, messages: require(`../apps/web/messages/${locale}.json`), timeZone: 'America/Mexico_City' }, node));
const status = id => one('SELECT status FROM "SellerRequest" WHERE id = ?', id).status;
const blocks = () => memory.prepare('SELECT id FROM "BlockDate" WHERE "propertyId" = ?').all('pa').map(row => row.id);
const body = (start, end, extra = {}) => ({ propertyId: 'pa', start, end, guests: 2, clientName: 'Ana Cliente', ...extra });
async function newRequest(start, end) {
  as('seller'); const response = await request(body(start, end));
  assert.equal(response.status, 200, `${start} → ${end}`);
  return (await response.json()).id;
}

async function main() {
  // 1. Pedir: solo el vendedor con la casa asignada, fechas futuras válidas, huéspedes que caben, libre.
  as('seller2'); assert.equal((await request(body('2099-01-02', '2099-01-05'))).status, 404, 'sin la casa asignada');
  as('client'); assert.equal((await request(body('2099-01-02', '2099-01-05'))).status, 404, 'cliente cualquiera');
  as(null); assert.equal((await request(body('2099-01-02', '2099-01-05'))).status, 401);
  as('seller');
  for (const bad of [null, {}, body('2020-01-01', '2020-01-03'), body('2099-02-30', '2099-03-02'), body('2099-01-05', '2099-01-02'),
    body('2099-01-02', '2099-01-05', { guests: 0 }), body('2099-01-02', '2099-01-05', { guests: 1.5 }), body('2099-01-02', '2099-01-05', { clientName: ' ' }),
    body('2099-01-02', '2099-01-05', { clientName: 'x'.repeat(101) }), body('2099-01-02', '2099-01-05', { extra: 1 }), body('2099-01-02', '2099-01-05', { guests: 9 })]) {
    assert.equal((await request(bad)).status, 400, JSON.stringify(bad));
  }
  mails.length = 0;
  const first = await newRequest('2099-01-02', '2099-01-05');
  assert.equal(status(first), 'pending');
  assert.deepEqual(blocks(), [], 'pedir no aparta');
  // Aviso al propietario y a quien administra la casa (no al vendedor).
  assert.deepEqual(mails.map(m => m.to).sort(), ['a@test.invalid', 'owner@test.invalid']);
  assert.ok(mails[0].html.includes('Ana Cliente') && !mails[0].html.includes('<script'));

  // 2. Decidir: otro propietario, otro administrador, el vendedor o un cliente no pueden.
  for (const [id, code] of [['owner2', 404], ['b', 404], ['seller', 403], ['client', 403], [null, 401]]) {
    as(id); assert.equal((await act(first, 'approve')).status, code, String(id));
  }
  for (const bad of ['vender', '', null]) { as('owner'); assert.equal((await act(first, bad)).status, 400, String(bad)); }
  assert.equal(status(first), 'pending');

  // 3. Aprobar: aparta (BlockDate, también en el .ics de Airbnb) por 48 h y avisa al vendedor. Repetir = 409.
  mails.length = 0;
  const before = Date.now();
  // Aviso Airbnb al aprobar: la propietaria (no administra) recibe el calendario de Airbnb y el wa.me a la empresa.
  run('UPDATE "IcalFeed" SET url = ? WHERE id = ?', 'https://www.airbnb.mx/calendar/ical/555.ics?s=TOKENSECRETO', 'fa');
  run('UPDATE "Property" SET whatsapp = ? WHERE id = ?', '5213300000000', 'pa');
  as('owner'); const approvedResponse = await act(first, 'approve'); assert.equal(approvedResponse.status, 200);
  const links = await approvedResponse.json();
  assert.equal(links.airbnbCalendar, 'https://www.airbnb.mx/multicalendar/555');
  assert.ok(links.ownerNotice?.startsWith('https://wa.me/5213300000000?text=') && !JSON.stringify(links).includes('TOKENSECRETO'), JSON.stringify(links));
  const approved = one('SELECT status, "blockId", "expiresAt", "decidedById" FROM "SellerRequest" WHERE id = ?', first);
  assert.equal(approved.status, 'approved'); assert.equal(approved.decidedById, 'owner');
  const hours = (Date.parse(approved.expiresAt) - before) / 3_600_000;
  assert.ok(hours > 47.9 && hours <= 48.01, `48 h: ${hours}`);
  assert.deepEqual(blocks(), [approved.blockId]);
  assert.ok((await portalEvents('pa', '2026-12-14')).some(event => event.uid === 'blockdate-' + approved.blockId && event.start === '2099-01-02'), 'Airbnb la recibe');
  assert.deepEqual(mails.map(m => m.to), ['seller@test.invalid']);
  as('owner'); assert.equal((await act(first, 'approve')).status, 409, 'ya decidida');
  as('owner'); assert.equal((await act(first, 'reject')).status, 409);
  // Fechas apartadas: nadie más las puede pedir (traslape parcial incluido); la noche de salida sí queda libre.
  as('seller'); assert.equal((await request(body('2099-01-04', '2099-01-06'))).status, 409);
  const after = await newRequest('2099-01-05', '2099-01-06');

  // 4. Vendida: solo quien la pidió; se vuelve reserva atribuida con su % congelado y desglose; el apartado se borra.
  as('seller2'); assert.equal((await act(first, 'sold')).status, 409, 'vendedor ajeno');
  mails.length = 0;
  as('seller'); assert.equal((await act(first, 'sold')).status, 200);
  const sold = one('SELECT status, "bookingId" FROM "SellerRequest" WHERE id = ?', first);
  assert.equal(sold.status, 'sold');
  const booking = one('SELECT * FROM "Booking" WHERE id = ?', sold.bookingId);
  assert.deepEqual({ propertyId: booking.propertyId, startDate: booking.startDate, endDate: booking.endDate, source: booking.source, guestName: booking.guestName,
    referredByPartnerId: booking.referredByPartnerId, commissionPercent: booking.commissionPercent },
  { propertyId: 'pa', startDate: '2099-01-02', endDate: '2099-01-05', source: 'manual', guestName: 'Ana Cliente', referredByPartnerId: 'v-a', commissionPercent: '10.00' });
  assert.ok(booking.rentAmount && booking.taxes, 'desglose inicial');
  assert.ok(!blocks().includes(approved.blockId), 'el apartado se borra');
  assert.deepEqual(mails.map(m => m.to).sort(), ['a@test.invalid', 'owner@test.invalid']);
  as('seller'); assert.equal((await act(first, 'sold')).status, 409, 'no se vende dos veces');
  assert.equal(memory.prepare('SELECT count(*) AS n FROM "Booking" WHERE "referredByPartnerId" = ?').get('v-a').n, 1);

  // 5. Vence: aprobada por quien administra la casa; a las 48 h se suelta sola y ya no se puede vender.
  as('a'); const byManager = await act(after, 'approve'); assert.equal(byManager.status, 200);
  const managerLinks = await byManager.json();
  assert.equal(managerLinks.ownerNotice, null, 'la administradora no se avisa a sí misma'); assert.equal(managerLinks.airbnbCalendar, 'https://www.airbnb.mx/multicalendar/555');
  const held = one('SELECT "blockId", "expiresAt" FROM "SellerRequest" WHERE id = ?', after);
  const late = new Date(Date.parse(held.expiresAt) + 60_000);
  assert.equal(await lib.releaseExpiredHolds(new Date(Date.parse(held.expiresAt) - 60_000)), 0, 'antes de tiempo no vence');
  await assert.rejects(lib.sellSellerRequest('seller', after, late), error => error.message === 'conflict');
  assert.equal(status(after), 'approved', 'el intento tardío no la reclama');
  assert.equal(await lib.releaseExpiredHolds(late), 1);
  assert.equal(status(after), 'expired');
  assert.ok(!blocks().includes(held.blockId));

  // 6. Liberar: pendiente o apartada; borra el apartado. Otro vendedor no puede.
  const third = await newRequest('2099-02-01', '2099-02-03');
  as('admin'); assert.equal((await act(third, 'approve')).status, 200);
  as('seller2'); assert.equal((await act(third, 'release')).status, 404);
  as('seller'); assert.equal((await act(third, 'release')).status, 200);
  assert.equal(status(third), 'released');
  assert.deepEqual(blocks(), []);
  as('seller'); assert.equal((await act(third, 'release')).status, 404, 'ya terminó');

  // 7. Rechazar: no aparta; después no se puede aprobar.
  const fourth = await newRequest('2099-03-01', '2099-03-03');
  mails.length = 0;
  as('owner'); assert.equal((await act(fourth, 'reject')).status, 200);
  assert.equal(status(fourth), 'rejected'); assert.deepEqual(blocks(), []);
  assert.deepEqual(mails.map(m => m.to), ['seller@test.invalid']);
  as('owner'); assert.equal((await act(fourth, 'approve')).status, 409);

  // 8. Al aprobar se revalida: si el vendedor ya no vale (sin permiso, otra persona propietaria) no se aparta nada.
  const fifth = await newRequest('2099-04-01', '2099-04-03');
  memory.exec('UPDATE "Partner" SET "canRequestDates" = 0 WHERE id = \'v-a\'');
  as('owner'); assert.equal((await act(fifth, 'approve')).status, 409);
  memory.exec('UPDATE "Partner" SET "canRequestDates" = 1 WHERE id = \'v-a\'');
  assert.equal(status(fifth), 'pending'); assert.deepEqual(blocks(), []);
  // Si alguien bloquea esas fechas antes de aprobar, gana el bloqueo.
  run('INSERT INTO "BlockDate" (id,"propertyId","startDate","endDate","createdBy") VALUES (?,?,?,?,?)', 'manual', 'pa', '2099-04-02', '2099-04-05', 'a');
  as('owner'); assert.equal((await act(fifth, 'approve')).status, 409);
  assert.equal(status(fifth), 'pending');
  run('DELETE FROM "BlockDate" WHERE id = ?', 'manual');

  // 8b. Revisión de seguridad y dinero.
  // A1: si entra una reserva encima (Airbnb vendió antes de leer el .ics), «vendida» no crea una segunda.
  const clash = await newRequest('2099-08-01', '2099-08-04');
  as('owner'); assert.equal((await act(clash, 'approve')).status, 200);
  run('INSERT INTO "Booking" (id,"propertyId","startDate","endDate",source) VALUES (?,?,?,?,?)', 'air', 'pa', '2099-08-03', '2099-08-05', 'airbnb');
  as('seller'); assert.equal((await act(clash, 'sold')).status, 409, 'reserva encima');
  assert.equal(status(clash), 'approved');
  run('DELETE FROM "Booking" WHERE id = ?', 'air');
  // M2: si el vendedor dejó de valer después de aprobar, no vende.
  memory.exec('UPDATE "Partner" SET active = 0 WHERE id = \'v-a\'');
  as('seller'); assert.equal((await act(clash, 'sold')).status, 409, 'vendedor desactivado');
  memory.exec('UPDATE "Partner" SET active = 1 WHERE id = \'v-a\'');
  // M3: el % queda congelado al aprobar; subirlo antes de vender no cambia la comisión.
  memory.exec('UPDATE "Partner" SET "commissionPercent" = \'25.00\' WHERE id = \'v-a\'');
  as('seller'); assert.equal((await act(clash, 'sold')).status, 200);
  memory.exec('UPDATE "Partner" SET "commissionPercent" = \'10.00\' WHERE id = \'v-a\'');
  const frozen = one('SELECT b."commissionPercent" AS percent FROM "SellerRequest" r JOIN "Booking" b ON b.id = r."bookingId" WHERE r.id = ?', clash);
  assert.equal(frozen.percent, '10.00');
  // M1: un apartado que quedó colgado de una solicitud ya no apartada se limpia solo.
  const cut = await newRequest('2099-08-10', '2099-08-12');
  as('owner'); assert.equal((await act(cut, 'approve')).status, 200);
  const cutBlock = one('SELECT "blockId" FROM "SellerRequest" WHERE id = ?', cut).blockId;
  run('UPDATE "SellerRequest" SET status = ? WHERE id = ?', 'released', cut); // como si el delete se hubiera cortado
  assert.ok(blocks().includes(cutBlock));
  await lib.releaseExpiredHolds();
  assert.ok(!blocks().includes(cutBlock), 'apartado huérfano borrado');
  // B1: nadie aprueba su propia solicitud (cuenta del vendedor que pasó a ser propietaria de la casa).
  const self = await newRequest('2099-08-20', '2099-08-22');
  memory.exec('UPDATE "User" SET role = \'OWNER\' WHERE id = \'seller\''); memory.exec('UPDATE "Property" SET "landlordId" = \'seller\' WHERE id = \'pa\'');
  as('seller'); assert.equal((await act(self, 'approve')).status, 404, 'autoaprobación');
  memory.exec('UPDATE "User" SET role = \'CLIENT\' WHERE id = \'seller\''); memory.exec('UPDATE "Property" SET "landlordId" = \'owner\' WHERE id = \'pa\'');
  // M4: liberar una pendiente no manda correo.
  mails.length = 0;
  as('seller'); assert.equal((await act(self, 'release')).status, 200);
  assert.deepEqual(mails, []);

  // 9. Tope de pendientes por vendedor.
  for (let i = 0; i < lib.MAX_PENDING - 1; i++) await newRequest(`2099-05-${String(i * 2 + 1).padStart(2, '0')}`, `2099-05-${String(i * 2 + 2).padStart(2, '0')}`);
  as('seller'); assert.equal((await request(body('2099-06-01', '2099-06-02'))).status, 409, 'tope');
  // M4: tope en 24 h aunque se liberen las pendientes (pedir → liberar en bucle no llena de correos).
  for (const row of memory.prepare('SELECT id FROM "SellerRequest" WHERE "requestedById" = ? AND status = ?').all('seller', 'pending')) {
    if (row.id !== fifth) { as('seller'); assert.equal((await act(row.id, 'release')).status, 200); }
  }
  let made = 0;
  for (let i = 1; i <= lib.MAX_DAILY; i++) {
    as('seller'); const response = await request(body(`2099-10-${String(i).padStart(2, '0')}`, `2099-10-${String(i + 1).padStart(2, '0')}`));
    if (response.status === 409) break;
    assert.equal(response.status, 200); made++;
    const id = (await response.json()).id; as('seller'); await act(id, 'release');
  }
  assert.equal(memory.prepare('SELECT count(*) AS n FROM "SellerRequest" WHERE "requestedById" = ?').get('seller').n, lib.MAX_DAILY, `tope diario (${made} más)`);

  // 10. Listas: el vendedor ve las suyas; el propietario y el administrador ven pendientes y apartadas de sus casas.
  assert.equal((await lib.sellerRequestList('seller', 'es')).find(row => row.id === first).status, 'sold');
  assert.equal((await lib.sellerRequestList('seller2', 'es')).length, 0);
  const pendingIds = rows => rows.map(row => row.id);
  assert.ok(pendingIds(await lib.deciderRequestList({ id: 'owner', role: 'OWNER' }, 'es')).includes(fifth));
  assert.ok(pendingIds(await lib.deciderRequestList({ id: 'a', role: 'COLLABORATOR' }, 'es')).includes(fifth));
  assert.deepEqual(await lib.deciderRequestList({ id: 'owner2', role: 'OWNER' }, 'es'), []);
  assert.deepEqual(await lib.deciderRequestList({ id: 'b', role: 'COLLABORATOR' }, 'es'), []);
  assert.ok(!pendingIds(await lib.deciderRequestList({ id: 'owner', role: 'OWNER' }, 'es')).includes(first), 'las terminadas no salen');

  // 11. Pantallas es/en/fr: formulario y lista del vendedor; Mis casas y bandeja con Aprobar.
  run('UPDATE "Message" SET "createdAt" = ? WHERE "createdAt" IS NULL', '2026-12-01 10:00:00'); // la bandeja los ordena por fecha
  for (const locale of ['es', 'en', 'fr']) {
    setLocale(locale);
    const m = require(`../apps/web/messages/${locale}.json`).sellerRequests;
    const stay = { start: '2099-07-01', end: '2099-07-03' };
    const houses = await load('apps/web/src/lib/seller-houses.ts').sellerHouses('seller', locale, stay);
    const section = render(locale, await SellerHouses({ houses, locale, stay, requests: await lib.sellerRequestList('seller', locale) }));
    assert.ok(section.includes(m.ask) && section.includes(m.clientName) && section.includes(m.mine) && section.includes(m.status.sold), `vendedor ${locale}`);
    as('owner'); const page = render(locale, await HousesPage({ params: Promise.resolve({ locale }) }));
    assert.ok(page.includes(m.incoming) && page.includes(m.approve) && page.includes('Ana Cliente'), `Mis casas ${locale}`);
    as('a'); const inbox = render(locale, await InboxPage({ params: Promise.resolve({ locale }) }));
    assert.ok(inbox.includes(m.incoming) && inbox.includes(m.approve), `bandeja ${locale}`);
  }

  // 12. SQL aditivo, con las reglas de la tabla.
  const ddl = fs.readFileSync('scripts/sql/seller-requests.sql', 'utf8');
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS "SellerRequest"/);
  assert.match(ddl, /"status" IN \('pending', 'approved', 'rejected', 'sold', 'released', 'expired'\)/);
  assert.match(ddl, /"endDate" > "startDate"/);
  // El id de la reserva se guarda antes de crearla (A2): con FK, Postgres rechazaría «vendida» (visto en Respaldo).
  assert.doesNotMatch(ddl, /"bookingId" text REFERENCES/);
  assert.doesNotMatch(ddl.replace(/^--.*$/gm, ''), /^\s*(DROP|DELETE|UPDATE|TRUNCATE|ALTER)\b/im, 'sin sentencias destructivas');
  console.log('test-seller-requests: ok');
}
main().catch(error => { console.error(error); process.exit(1); });
