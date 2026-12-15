// T-6128 fase 1: rol OWNER (propietario), propietario por casa ("Property"."landlordId") y vendedor
// ("Partner"."canRequestDates"). El propietario ve SUS casas y nada más: no gestiona casas, reservas, referidores
// ni usuarios. SQL real en memoria y SSR; sin Neon. Las sentencias con UPDATE dentro de WITH (que SQLite no ejecuta)
// se revisan por su texto, como en test-designer-role; el SQL real se ensaya en Respaldo.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, portal, memory, req, setSession, setLocale } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');
const { PgDialect } = req('drizzle-orm/pg-core');
const { NextRequest } = req('next/server');

const user = memory.prepare('INSERT INTO "User" (id,email,role,name) VALUES (?,?,?,?)');
user.run('owner', 'owner@test.invalid', 'OWNER', 'Gabriel');
user.run('owner2', 'owner2@test.invalid', 'OWNER', 'Otro');
user.run('designer', 'designer@test.invalid', 'DESIGNER', 'designer');
for (const [id, landlordId] of [['pa', 'owner'], ['hidden', 'owner'], ['pb', 'owner2']]) memory.prepare('UPDATE "Property" SET "landlordId" = ? WHERE id = ?').run(landlordId, id);
memory.prepare('INSERT INTO "Partner" (id,name,"commissionPercent",active,"ownerId","canRequestDates") VALUES (?,?,?,?,?,?)').run('partner-a', 'Vendedor A', '10.00', 1, 'a', 0);

const access = load('apps/web/src/lib/property-access.ts');
const panelServer = load('apps/web/src/lib/panel-server.ts');
const { landlordHouses } = load('apps/web/src/lib/landlord.ts');
const inventory = load('apps/web/src/app/api/properties/route.ts');
const property = load('apps/web/src/app/api/properties/[id]/route.ts');
const booking = load('apps/web/src/app/api/bookings/create/route.ts');
const partnersApi = load('apps/web/src/app/api/panel/partners/route.ts');
const partnerApi = load('apps/web/src/app/api/panel/partners/[id]/route.ts');
const usersApi = load('apps/web/src/app/api/panel/users/route.ts');
const userApi = load('apps/web/src/app/api/panel/users/[id]/route.ts');
const HousesPage = load('apps/web/src/app/[locale]/panel/mis-casas/page.tsx').default;
const PanelHome = load('apps/web/src/app/[locale]/panel/page.tsx').default;
const Layout = load('apps/web/src/app/[locale]/panel/layout.tsx').default;
const UserPage = load('apps/web/src/app/[locale]/panel/usuarios/[id]/page.tsx').default;
const { adminRouteAllowed } = load('apps/web/src/lib/admin-route-access.ts');

const json = (url, method, body) => new Request(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const as = id => setSession(id ? { user: { id, role: 'ADMIN' } } : null); // JWT falsificado: manda el rol en BD.
const render = (locale, node) => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale, messages: require(`../apps/web/messages/${locale}.json`), timeZone: 'America/Mexico_City' }, node));
const redirectsTo = url => error => error.message === 'redirect: ' + url;
const slugs = rows => rows.map(row => row.slug);

async function main() {
  // 1. Guardia del propietario: OWNER y ADMIN entran; colaborador, diseñador y cliente no.
  for (const [id, ok] of [['owner', true], ['admin', true], ['a', false], ['designer', false], ['client', false]]) {
    as(id);
    if (ok) assert.equal((await access.requireLandlord()).id, id);
    else await assert.rejects(() => access.requireLandlord(), e => e.status === 403, id);
  }
  as(null); await assert.rejects(() => access.requireLandlord(), e => e.status === 401);

  // 2. Cada propietario ve solo sus casas (con quién las administra); el ADMIN, todas.
  const gabriel = { id: 'owner', role: 'OWNER' };
  assert.deepEqual(slugs(await landlordHouses(gabriel)), ['hidden', 'pa']);
  assert.deepEqual(slugs(await landlordHouses({ id: 'owner2', role: 'OWNER' })), ['pb']);
  assert.deepEqual(slugs(await landlordHouses({ id: 'admin', role: 'ADMIN' })), ['hidden', 'pa', 'pb']);
  assert.equal((await landlordHouses(gabriel)).find(row => row.slug === 'pa').managerName, 'a');
  // El rol se revalida en la consulta: si ya no es OWNER, no ve nada aunque conserve "landlordId".
  memory.prepare('UPDATE "User" SET role = ? WHERE id = ?').run('CLIENT', 'owner');
  assert.deepEqual(await landlordHouses(gabriel), []);
  memory.prepare('UPDATE "User" SET role = ? WHERE id = ?').run('OWNER', 'owner');

  // 3. El propietario no gestiona nada: casas, reservas, referidores ni usuarios.
  as('owner');
  await assert.rejects(() => access.requirePropertyManager(), e => e.status === 403);
  assert.equal((await inventory.GET()).status, 403);
  assert.equal((await property.PATCH(json('http://localhost/x', 'PATCH', { titleEs: 'No' }), { params: Promise.resolve({ id: 'pa' }) })).status, 403);
  assert.equal((await booking.POST(json('http://localhost/x', 'POST', { propertyId: 'pa', startDate: '2027-01-01', endDate: '2027-01-03' }))).status, 403);
  assert.equal((await partnersApi.GET()).status, 403);
  assert.equal((await partnerApi.PATCH(json('http://localhost/x', 'PATCH', { canRequestDates: true }), { params: Promise.resolve({ id: 'partner-a' }) })).status, 403);
  assert.equal((await usersApi.GET(new NextRequest('http://localhost/api/panel/users'))).status, 403);
  assert.equal((await userApi.PATCH(json('http://localhost/x', 'PATCH', { action: 'landlord', propertyIds: ['pb'], confirmed: true }), { params: Promise.resolve({ id: 'owner' }) })).status, 403);
  assert.equal(memory.prepare('SELECT "titleEs" FROM "Property" WHERE id = ?').get('pa').titleEs, 'pa');
  for (const path of ['/admin', '/admin/calendario', '/admin/tarifas']) assert.equal(adminRouteAllowed('/es' + path, 'OWNER'), false, path);

  // 4. Cualquier página de gestión lo lleva a «Mis casas»; el menú solo tiene «Mis casas».
  await assert.rejects(() => PanelHome({ params: Promise.resolve({ locale: 'es' }) }), redirectsTo('/es/panel/mis-casas'));
  await assert.rejects(() => panelServer.panelManager('fr'), redirectsTo('/fr/panel/mis-casas'));
  for (const locale of ['es', 'en', 'fr']) {
    setLocale(locale);
    const menu = render(locale, await Layout({ params: Promise.resolve({ locale }), children: 'panel' }));
    const hrefs = [...new Set([...menu.matchAll(/href="([^"]+)"/g)].map(m => m[1]))];
    assert.deepEqual(hrefs, [`/${locale}/panel/mis-casas`], `menú ${locale}: ${hrefs}`);
    const page = render(locale, await HousesPage({ params: Promise.resolve({ locale }) }));
    assert.ok(page.includes('>pa<') && page.includes('>hidden<') && !page.includes('>pb<'), `Mis casas ${locale}`);
  }
  setLocale('es');
  // Un cliente sigue yendo al inicio; un diseñador, a Contenido (sin cambios).
  as('client'); await assert.rejects(() => HousesPage({ params: Promise.resolve({ locale: 'es' }) }), redirectsTo('/es'));
  await assert.rejects(() => panelServer.panelManager('es'), redirectsTo('/es'));
  as('designer'); await assert.rejects(() => panelServer.panelManager('es'), redirectsTo('/es/panel/contenido'));

  // 5. El ADMIN asigna y retira el rol OWNER (como el de diseñador), nunca a un ADMIN.
  as('admin');
  let statements = [];
  const execute = portal.db.execute;
  let reply = { rows: [{ id: 'audit' }] };
  portal.db.execute = async statement => { statements.push(new PgDialect().sqlToQuery(statement)); return reply; };
  const patch = (id, body) => userApi.PATCH(json('http://localhost/x', 'PATCH', { confirmed: true, ...body }), { params: Promise.resolve({ id }) });
  assert.equal((await patch('client', { action: 'role', role: 'OWNER' })).status, 200);
  assert.ok(statements[0].params.includes('OWNER') && statements[0].params.includes('ROLE_CHANGE'));
  assert.ok(statements[0].sql.includes("target.\"role\"::text in ('CLIENT', 'COLLABORATOR', 'DESIGNER', 'OWNER', 'VIEWER')"));
  statements = [];
  assert.equal((await patch('owner', { action: 'role', role: 'CLIENT' })).status, 200);
  // Al dejar de ser OWNER, sus casas quedan sin propietario en el mismo statement (no las recupera solo).
  assert.match(statements[0].sql, /update "Property" p set "landlordId" = null from changed where p\."landlordId" = changed\."id"/);
  statements = [];
  assert.equal((await patch('client', { action: 'role', role: 'COLLABORATOR' })).status, 200);
  assert.ok(!statements[0].sql.includes('"landlordId"'), 'otros cambios de rol no tocan propietarios');
  assert.equal((await patch('owner', { action: 'role', role: 'OWNER' })).status, 400); // mismo rol
  assert.equal((await patch('admin', { action: 'role', role: 'OWNER' })).status, 403);

  // 6. El ADMIN fija las casas de un propietario: un solo statement con bitácora y roles revalidados dentro.
  statements = []; reply = { rows: [{ logged: 1, assigned: 1, released: 1 }] };
  let res = await patch('owner', { action: 'landlord', propertyIds: ['pa', 'pb', 'pa'] });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(await res.json(), { success: true, assigned: 1, released: 1 });
  const [landlordSql] = statements;
  assert.ok(landlordSql.sql.includes("owner.\"role\"::text = 'OWNER'") && landlordSql.sql.includes("actor.\"role\"::text = 'ADMIN'"), 'roles revalidados');
  assert.ok(landlordSql.sql.includes("'LANDLORD_PROPERTIES'") && landlordSql.sql.includes('"AdminUserAudit"'), 'bitácora');
  assert.ok(!landlordSql.sql.includes('"ownerId"'), 'no toca al administrador');
  assert.deepEqual(landlordSql.params.filter(p => p === 'pa' || p === 'pb').sort(), ['pa', 'pa', 'pb', 'pb'], 'ids sin repetir, en «asignar» y «liberar»');
  // Lista vacía: libera todas sus casas (la condición no puede quedar en «not in (null)», que no libera nada).
  statements = [];
  assert.equal((await patch('owner', { action: 'landlord', propertyIds: [] })).status, 200);
  assert.ok(/"landlordId" = allowed\."id" and true/.test(statements[0].sql), statements[0].sql);
  // Validación: solo a un OWNER, solo casas que existen, solo una lista de textos.
  assert.equal((await patch('client', { action: 'landlord', propertyIds: ['pa'] })).status, 400);
  assert.equal((await patch('owner', { action: 'landlord', propertyIds: ['no-existe'] })).status, 400);
  assert.equal((await patch('owner', { action: 'landlord', propertyIds: 'pa' })).status, 400);
  assert.equal((await patch('owner', { action: 'landlord', propertyIds: [7] })).status, 400);
  assert.equal((await patch('owner', { action: 'landlord' , propertyIds: ['pa'], confirmed: false })).status, 400);
  // Si el statement no escribió la bitácora (el rol cambió entre medias), 403.
  reply = { rows: [{ logged: 0, assigned: 0, released: 0 }] };
  assert.equal((await patch('owner', { action: 'landlord', propertyIds: ['pa'] })).status, 403);
  portal.db.execute = execute;

  // La ficha de un propietario muestra las casas para marcar (con la de otro propietario señalada).
  const ficha = render('es', await UserPage({ params: Promise.resolve({ locale: 'es', id: 'owner' }) }));
  assert.ok(ficha.includes('type="checkbox"') && ficha.includes('owner2@test.invalid'), 'casas para marcar');

  // 7. Vendedor: su administrador le da o quita el permiso de pedir fechas; otro administrador no lo ve.
  as('a');
  const partnerPatch = body => partnerApi.PATCH(json('http://localhost/x', 'PATCH', body), { params: Promise.resolve({ id: 'partner-a' }) });
  assert.equal((await partnerPatch({ canRequestDates: true })).status, 200);
  assert.equal(Number(memory.prepare('SELECT "canRequestDates" FROM "Partner" WHERE id = ?').get('partner-a').canRequestDates), 1);
  assert.equal((await partnerPatch({ canRequestDates: 'sí' })).status, 400);
  as('b'); assert.equal((await partnerPatch({ canRequestDates: false })).status, 404);
  as('a'); assert.equal((await partnerPatch({ canRequestDates: false })).status, 200);
  assert.equal(Number(memory.prepare('SELECT "canRequestDates" FROM "Partner" WHERE id = ?').get('partner-a').canRequestDates), 0);

  // 8. Textos en los 3 idiomas y SQL.
  for (const locale of ['es', 'en', 'fr']) {
    const m = require(`../apps/web/messages/${locale}.json`);
    for (const value of [m.nav.panelOwner, m.adminUsers.makeOwner, m.adminUsers.confirmOwner, m.adminUsers.roles.OWNER, m.adminUsers.landlordTitle,
      m.adminUsers.landlordSave, m.adminUsers.confirmLandlordTakeover, m.referrals.vendorGrant, m.referrals.vendorRevoke, m.landlord.title, m.landlord.profitMonth]) assert.ok(value, locale);
  }
  const migration = fs.readFileSync('scripts/sql/owner-landlord.sql', 'utf8'), code = migration.split('\n').filter(line => !line.startsWith('--')).join('\n');
  assert.ok(code.indexOf("ADD VALUE IF NOT EXISTS 'OWNER'") < code.indexOf('BEGIN;'), 'el valor del enum va fuera de la transacción');
  assert.match(code, /ADD COLUMN IF NOT EXISTS "landlordId" text REFERENCES "User"\("id"\) ON DELETE SET NULL/);
  assert.match(code, /ADD COLUMN IF NOT EXISTS "canRequestDates" boolean NOT NULL DEFAULT false/);
  assert.match(code, /DROP CONSTRAINT IF EXISTS "AdminUserAudit_action_check";\s*ALTER TABLE "AdminUserAudit" ADD CONSTRAINT "AdminUserAudit_action_check"[\s\S]*'LANDLORD_PROPERTIES'/);
  assert.match(migration, /Rollback/);

  console.log('OK propietario (OWNER): ve solo sus casas (rol revalidado en SQL), no gestiona nada (403 y redirección a Mis casas), menú solo Mis casas; ADMIN asigna rol y casas (bitácora, lista vacía libera); vendedor = referidor con permiso de pedir fechas; es/en/fr; SQL.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
