// T-6160 (roles, fase 2a): el propietario asigna casas a vendedores y el vendedor ve disponibilidad y precio completo.
// SQL real en SQLite en memoria (sin Neon): las reglas de quién puede asignar y quién ve qué se revalidan en la consulta.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, setSession, setLocale } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');

const run = (sql, ...args) => memory.prepare(sql).run(...args);
const user = (id, role) => run('INSERT INTO "User" (id,email,role,name) VALUES (?,?,?,?)', id, id + '@test.invalid', role, id);
user('owner', 'OWNER'); user('owner2', 'OWNER'); user('seller', 'CLIENT'); user('seller2', 'CLIENT'); user('sellerB', 'CLIENT');
// pa y hidden: administra «a», propietario «owner». pb: administra «b», propietario «owner2».
for (const [id, landlordId] of [['pa', 'owner'], ['hidden', 'owner'], ['pb', 'owner2']]) run('UPDATE "Property" SET "landlordId" = ? WHERE id = ?', landlordId, id);
run('UPDATE "Property" SET "baseWeekdayPrice" = 1000, "baseWeekendPrice" = 1500, "cleaningPrice" = 500 WHERE id = ?', 'pa');
const partner = (id, ownerId, userId, can = 1, active = 1) =>
  run('INSERT INTO "Partner" (id,name,"commissionPercent",active,"ownerId","userId","canRequestDates") VALUES (?,?,?,?,?,?,?)', id, 'Vendedor ' + id, '10.00', active, ownerId, userId, can);
partner('v-a', 'a', 'seller');          // vendedor del administrador de pa: válido para pa y hidden
partner('v-a2', 'a', 'seller2', 0);     // sin permiso de pedir fechas
partner('v-b', 'b', 'sellerB');         // vendedor de otro administrador: no vale para pa
partner('v-nouser', 'a', null);         // sin cuenta ligada

const { landlordSellerOptions, setSellerProperty, sellerHouses, validStay, perNightOf } = load('apps/web/src/lib/seller-houses.ts');
const api = load('apps/web/src/app/api/panel/landlord/sellers/route.ts');
const HousesPage = load('apps/web/src/app/[locale]/panel/mis-casas/page.tsx').default;
const SellerHouses = load('apps/web/src/components/SellerHouses.tsx').default;

const as = id => setSession(id ? { user: { id, role: 'ADMIN' } } : null); // JWT falsificado: manda el rol en BD.
const put = body => api.PUT(new Request('http://localhost/x', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
const render = (locale, node) => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale, messages: require(`../apps/web/messages/${locale}.json`), timeZone: 'America/Mexico_City' }, node));
const rows = () => memory.prepare('SELECT "partnerId", "propertyId", "assignedById" FROM "PartnerProperty" ORDER BY 1, 2').all().map(r => `${r.partnerId}>${r.propertyId}`);
const slugs = list => list.map(house => house.slug);
const owner = { id: 'owner', role: 'OWNER' };

async function main() {
  // 1. Opciones: solo vendedores activos, con permiso, con cuenta y del administrador de cada casa.
  let options = await landlordSellerOptions(owner);
  assert.deepEqual([...options.keys()].sort(), ['hidden', 'pa']);
  assert.deepEqual(options.get('pa').map(o => o.partnerId), ['v-a']);
  assert.equal(options.get('pa')[0].assigned, false);
  assert.deepEqual([...(await landlordSellerOptions({ id: 'owner2', role: 'OWNER' })).keys()], ['pb']);
  assert.deepEqual((await landlordSellerOptions({ id: 'owner2', role: 'OWNER' })).get('pb').map(o => o.partnerId), ['v-b']);

  // 2. Asignar por la API: el propietario sí; colaborador, cliente y anónimo no; casa ajena o vendedor que no encaja, 404.
  as('owner');
  assert.equal((await put({ partnerId: 'v-a', propertyId: 'pa', assigned: true })).status, 200);
  assert.equal((await put({ partnerId: 'v-a', propertyId: 'pa', assigned: true })).status, 200, 'repetir no falla');
  assert.equal((await put({ partnerId: 'v-b', propertyId: 'pb', assigned: true })).status, 404, 'casa de otro propietario');
  assert.equal((await put({ partnerId: 'v-b', propertyId: 'pa', assigned: true })).status, 404, 'vendedor de otro administrador');
  assert.equal((await put({ partnerId: 'v-a2', propertyId: 'pa', assigned: true })).status, 404, 'sin permiso de pedir fechas');
  assert.equal((await put({ partnerId: 'v-nouser', propertyId: 'pa', assigned: true })).status, 404, 'sin cuenta ligada');
  assert.equal((await put({ partnerId: 'v-a', propertyId: 'no-existe', assigned: true })).status, 404);
  for (const body of [null, {}, { partnerId: 'v-a', propertyId: 'pa' }, { partnerId: 'v-a', propertyId: 'pa', assigned: 'sí' }, { partnerId: 7, propertyId: 'pa', assigned: true }]) {
    assert.equal((await put(body)).status, 400, JSON.stringify(body));
  }
  for (const [id, status] of [['a', 403], ['client', 403], ['seller', 403], [null, 401]]) {
    as(id); assert.equal((await put({ partnerId: 'v-a', propertyId: 'hidden', assigned: true })).status, status, String(id));
  }
  assert.deepEqual(rows(), ['v-a>pa']);
  // Otro propietario no puede quitar una asignación de una casa que no es suya (no borra nada).
  as('owner2'); assert.equal((await put({ partnerId: 'v-a', propertyId: 'pa', assigned: false })).status, 200);
  assert.deepEqual(rows(), ['v-a>pa']);
  assert.equal((await landlordSellerOptions(owner)).get('pa')[0].assigned, true);

  // 3. El vendedor ve solo sus casas asignadas; sin fechas, sin precio.
  let houses = await sellerHouses('seller', 'es');
  assert.deepEqual(slugs(houses), ['pa']);
  assert.equal(houses[0].free, null);
  assert.deepEqual(await sellerHouses('seller2', 'es'), []);
  assert.deepEqual(await sellerHouses('sellerB', 'es'), []);
  assert.deepEqual(await sellerHouses('client', 'es'), []);

  // 4. Con fechas: libre y precio completo = renta + limpieza + IVA 16 %. Vie 2027-01-01 → dom 03: vie 1000 + sáb 1500.
  houses = await sellerHouses('seller', 'es', validStay('2027-01-01', '2027-01-03'));
  // El vendedor solo recibe total completo y por noche = total ÷ noches (decisión del 14-dic-2026: sin desglose ni IVA).
  assert.deepEqual(houses[0], { id: 'pa', slug: 'pa', title: 'pa', maxGuests: 8, free: true, nights: 2, total: '3480.00', perNight: '1740.00' });
  // Por noche redondeado a centavos (mitad hacia arriba), sin flotantes.
  assert.equal(perNightOf('100.00', 3), '33.33');
  assert.equal(perNightOf('45240.00', 3), '15080.00');
  assert.equal(perNightOf('0.05', 2), '0.03');
  assert.equal(perNightOf(null, 3), null);
  assert.equal(perNightOf('10.00', 0), null);
  run('INSERT INTO "BlockDate" (id,"propertyId","startDate","endDate") VALUES (?,?,?,?)', 'blk', 'pa', '2027-01-02', '2027-01-04');
  houses = await sellerHouses('seller', 'es', validStay('2027-01-01', '2027-01-03'));
  assert.equal(houses[0].free, false, 'un bloqueo la ocupa');
  assert.equal((await sellerHouses('seller', 'es', validStay('2026-12-29', '2027-01-02')))[0].free, true, 'la noche de salida no ocupa');
  run('DELETE FROM "BlockDate" WHERE id = ?', 'blk');
  for (const [start, end] of [['2027-01-03', '2027-01-01'], ['2027-01-01', '2027-01-01'], ['x', '2027-01-02'], [undefined, undefined], ['2027-01-01', '2028-06-01'],
    // Revisión de seguridad: fechas imposibles que Date.parse acepta y Postgres rechaza (500 en Mi cuenta).
    ['2026-02-30', '2026-03-02'], ['2027-02-31', '2027-03-02'], ['0000-01-01', '0000-01-03']]) assert.equal(validStay(start, end), null, `${start} ${end}`);

  // Revisión: sin tarifa no hay IVA suelto (como vendor-quote); una casa de renta anual no se muestra al vendedor.
  run('UPDATE "Property" SET "baseWeekendPrice" = NULL WHERE id = ?', 'pa');
  houses = await sellerHouses('seller', 'es', validStay('2027-01-01', '2027-01-03'));
  assert.deepEqual({ total: houses[0].total, perNight: houses[0].perNight }, { total: null, perNight: null });
  run('UPDATE "Property" SET "baseWeekendPrice" = 1500 WHERE id = ?', 'pa');
  run('UPDATE "Property" SET "rentalType" = ? WHERE id = ?', 'anual', 'pa');
  assert.deepEqual(await sellerHouses('seller', 'es'), [], 'renta anual');
  run('UPDATE "Property" SET "rentalType" = ? WHERE id = ?', 'ambas', 'pa');
  assert.deepEqual(slugs(await sellerHouses('seller', 'es')), ['pa']);
  run('UPDATE "Property" SET "rentalType" = ? WHERE id = ?', 'nocturna', 'pa');

  // 5. Revalidación al leer: la asignación se apaga sola si el vendedor pierde el permiso, la cuenta o el administrador
  //    cambia, o si quien la marcó deja de ser el propietario. Vuelve si se restablece.
  const stillSees = async () => slugs(await sellerHouses('seller', 'es')).length === 1;
  for (const [change, undo] of [
    ['UPDATE "Partner" SET "canRequestDates" = 0 WHERE id = \'v-a\'', 'UPDATE "Partner" SET "canRequestDates" = 1 WHERE id = \'v-a\''],
    ['UPDATE "Partner" SET active = 0 WHERE id = \'v-a\'', 'UPDATE "Partner" SET active = 1 WHERE id = \'v-a\''],
    ['UPDATE "Property" SET "ownerId" = \'b\' WHERE id = \'pa\'', 'UPDATE "Property" SET "ownerId" = \'a\' WHERE id = \'pa\''],
    ['UPDATE "Property" SET "landlordId" = \'owner2\' WHERE id = \'pa\'', 'UPDATE "Property" SET "landlordId" = \'owner\' WHERE id = \'pa\''],
    ['UPDATE "User" SET role = \'CLIENT\' WHERE id = \'owner\'', 'UPDATE "User" SET role = \'OWNER\' WHERE id = \'owner\''],
  ]) {
    memory.exec(change); assert.equal(await stillSees(), false, change);
    memory.exec(undo); assert.equal(await stillSees(), true, undo);
  }
  // Si cambia el propietario, el nuevo no ve la asignación del anterior como suya.
  memory.exec('UPDATE "Property" SET "landlordId" = \'owner2\' WHERE id = \'pa\'');
  assert.equal((await landlordSellerOptions({ id: 'owner2', role: 'OWNER' })).get('pa')[0].assigned, false);
  memory.exec('UPDATE "Property" SET "landlordId" = \'owner\' WHERE id = \'pa\'');

  // 6. Quitar: el propietario la quita y el vendedor deja de verla.
  as('owner'); assert.equal((await put({ partnerId: 'v-a', propertyId: 'pa', assigned: false })).status, 200);
  assert.deepEqual(rows(), []);
  assert.deepEqual(await sellerHouses('seller', 'es'), []);

  // 7. ADMIN también puede asignar (ve todas las casas) y su asignación vale.
  as('admin'); assert.equal((await put({ partnerId: 'v-b', propertyId: 'pb', assigned: true })).status, 200);
  assert.deepEqual(slugs(await sellerHouses('sellerB', 'es')), ['pb']);

  // 8. Pantallas en es/en/fr: Mis casas con casillas de vendedores; la sección del vendedor con precio.
  as('owner');
  await setSellerProperty(owner, { partnerId: 'v-a', propertyId: 'pa', assigned: true });
  for (const locale of ['es', 'en', 'fr']) {
    setLocale(locale);
    const m = require(`../apps/web/messages/${locale}.json`);
    const page = render(locale, await HousesPage({ params: Promise.resolve({ locale }) }));
    assert.ok(page.includes('type="checkbox"') && page.includes('Vendedor v-a') && page.includes('checked'), `Mis casas ${locale}`);
    assert.ok(page.includes(m.landlord.sellersTitle), `título ${locale}`);
    const stay = validStay('2027-01-01', '2027-01-03');
    const section = render(locale, await SellerHouses({ houses: await sellerHouses('seller', locale, stay), locale, stay }));
    assert.ok(section.includes(m.seller.free) && section.includes('Total (2 ') && section.includes(m.seller.perNight), `vendedor ${locale}`);
    assert.ok(section.includes('3') && section.includes('480') && section.includes('740'), `importes ${locale}`);
    for (const word of ['IVA', 'VAT', 'TVA', '2,500', '2 500', '2500']) assert.ok(!section.includes(word), `sin desglose ${locale}: ${word}`);
    for (const key of ['title', 'intro', 'start', 'end', 'check', 'pickDates', 'guests', 'free', 'busy', 'perNight', 'total', 'noPrice']) assert.ok(m.seller[key], `${locale} seller.${key}`);
  }
  setLocale('es');

  // 9. SQL de la migración.
  const code = fs.readFileSync('scripts/sql/seller-properties.sql', 'utf8').split('\n').filter(line => !line.startsWith('--')).join('\n');
  assert.match(code, /CREATE TABLE IF NOT EXISTS "PartnerProperty"/);
  assert.match(code, /PRIMARY KEY \("partnerId", "propertyId"\)/);
  for (const column of ['"partnerId" text NOT NULL REFERENCES "Partner"', '"propertyId" text NOT NULL REFERENCES "Property"', '"assignedById" text NOT NULL REFERENCES "User"']) assert.ok(code.includes(column), column);
  console.log('test-seller-houses: ok');
}

main().catch(error => { console.error(error); process.exit(1); });
