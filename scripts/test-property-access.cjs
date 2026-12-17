// Pruebas sin red: ejecutan handlers y el SQL real de Drizzle en SQLite en memoria.
// No prueban DDL/PLpgSQL de la migración, que debe ensayarse en PostgreSQL local.
const { createRequire } = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '..');
const req = createRequire(path.join(root, 'apps/web/package.json'));
const ts = req('typescript');
// T-4829: fuera del build, next/image usa su configuración por defecto (sin hosts remotos). Se replica aquí la
// de next.config.ts para que el SSR de los tests optimice las fotos de Blob como en producción
// (test-image-src.cjs comprueba que next.config.ts siga declarando lo mismo).
Object.assign(req('next/dist/shared/lib/image-config').imageConfigDefault, {
  remotePatterns: [{ protocol: 'https', hostname: '*.public.blob.vercel-storage.com', pathname: '/**', search: '' }],
  qualities: [75],
});
const { drizzle } = req('drizzle-orm/neon-http');
const { getTableConfig } = req('drizzle-orm/pg-core');
const memory = new DatabaseSync(':memory:');
let session = null;
let portal;
let testLocale = 'es';
const cache = new Map();
const revalidated = [];
const readFeeds = [];
const queryLog = [];
const moduleMocks = new Map();
function mockModule(name, value) { moduleMocks.set(name, value); }
// T-5674: el sync descarga el .ics con fetch (tope de tamaño, END:VCALENDAR) y lo parsea con node-ical.sync.parseICS.
// Los tests siguen declarando calendarios con mockModule('node-ical', { fromURL }): las peticiones que piden
// text/calendar se responden con ese fromURL. Si devuelve texto, se sirve tal cual (y lo parsea node-ical real);
// si devuelve un objeto ya parseado, viaja con una ficha y parseICS lo devuelve. { __finalUrl, text } simula redirección.
const parsedFeeds = new Map();
let feedToken = 0;
const defaultFromURL = async url => {
  readFeeds.push(url);
  return { vcalendar: { type: 'VCALENDAR' }, test: { type: 'VEVENT', start: new Date('2027-02-01'), end: new Date('2027-02-03'), uid: 'test' } };
};
const nativeFetch = global.fetch;
global.fetch = async (input, init) => {
  if (!new Headers(init?.headers).get('accept')?.includes('text/calendar')) return nativeFetch(input, init);
  const value = await (moduleMocks.get('node-ical')?.fromURL ?? defaultFromURL)(String(input));
  if (value && typeof value === 'object' && '__finalUrl' in value) {
    return Object.defineProperty(new Response(value.text), 'url', { value: value.__finalUrl });
  }
  if (typeof value === 'string') return new Response(value);
  const token = `t${++feedToken}`;
  parsedFeeds.set(token, value);
  return new Response(`BEGIN:VCALENDAR\r\nX-PORTAL-TEST:${token}\r\nEND:VCALENDAR\r\n`);
};
function icalModule() {
  return { ...(moduleMocks.get('node-ical') ?? {}), sync: { parseICS: text => {
    const token = /X-PORTAL-TEST:(\S+)/.exec(text)?.[1];
    return token ? parsedFeeds.get(token) : req('node-ical').sync.parseICS(text);
  } } };
}
function load(file, source) {
  file = path.resolve(root, file);
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const code = ts.transpileModule(source ?? fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  function localRequire(name) {
    if (name === 'node-ical') return icalModule();
    if (moduleMocks.has(name)) return moduleMocks.get(name);
    if (name.endsWith('.module.css')) return new Proxy({}, { get: (_, key) => key === '__esModule' ? false : String(key) });
    if (name === 'server-only') return {};
    if (name === '@portal/db') return portal;
    if (name === '@/lib/auth' || (name === './auth' && file.endsWith('property-access.ts'))) {
      return { auth: async () => session };
    }
    // T-4772: un test puede capturar correos con globalThis.__testMailer (los módulos cargados al inicio quedan en caché).
    if (name === '@/lib/mailer') return { sendEmail: async message => globalThis.__testMailer?.(message) };
    if (name === 'next/cache') return { revalidatePath: (...args) => revalidated.push(args) };
    if (name === 'next/navigation') return {
      redirect: url => { throw new Error('redirect: ' + url); },
      useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
      notFound: () => { const error = new Error('notFound'); error.status = 404; throw error; },
    };
    if (name === '@/i18n/navigation') return {
      usePathname: () => '/',
      Link: ({ href, children, ...props }) => req('react').createElement('a', { ...props, href: `/${testLocale}${href}` }, children),
      useRouter: () => ({ push() {}, refresh() {} }),
    };
    if (name === 'next-intl/server') return {
      getLocale: async () => testLocale,
      getTranslations: async options => {
        const locale = options?.locale ?? testLocale;
        const messages = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/messages/' + locale + '.json'), 'utf8'));
        return req('next-intl').createTranslator({ locale, messages, namespace: typeof options === 'string' ? options : options?.namespace, onError(error) { throw error; } });
      },
    };
    if (name.startsWith('@/') || name.startsWith('.')) {
      const target = name.startsWith('@/') ? path.join(root, 'apps/web/src', name.slice(2)) : path.resolve(path.dirname(file), name);
      return load(target + (fs.existsSync(target + '.ts') ? '.ts' : '.tsx'));
    }
    return req(name);
  }
  new Function('require', 'exports', code)(localRequire, module.exports);
  return module.exports;
}
const schema = load('packages/db/src/schema.ts');
for (const name of ['users', 'properties', 'messages', 'bookings', 'seasonRates', 'icalFeeds', 'media', 'propertySections', 'blockDates', 'siteContent', 'partners', 'referralLinks', 'reportDeliveries', 'autoTranslations',
  // T-5248: gastos y mantenimientos (el reporte mensual y la página de reporte también los leen).
  'expenseTypes', 'recurringExpenses', 'expenseEntries', 'maintenances', 'expenseAttachments',
  // T-5742: ingresos de Airbnb (el reporte mensual también los lee).
  'airbnbImports', 'airbnbListingMaps', 'airbnbTransactions',
  // Sync Airbnb, fase A: enlace del calendario del portal.
  'calendarExports',
  // T-6160: casas que el propietario asigna a cada vendedor.
  'partnerProperties',
  // T-6164: solicitudes de fechas del vendedor.
  'sellerRequests']) {
  const config = getTableConfig(schema[name]);
  memory.exec(`CREATE TABLE "${config.name}" (${config.columns.map(column => {
    const numeric = /integer|boolean|double/.test(column.getSQLType());
    const defaultValue = ['canPublishProperties', 'canCreateReferralLinks', 'canRequestDates'].includes(column.name) ? ' DEFAULT 0' : '';
    return `"${column.name}" ${numeric ? 'REAL' : 'TEXT'}${defaultValue}${column.primary ? ' PRIMARY KEY' : ''}`;
  }).join(', ')}${config.primaryKeys.map(key => `, PRIMARY KEY (${key.columns.map(column => `"${column.name}"`).join(', ')})`).join('')})`);
}
// T-4680: índice único parcial del sync iCal (SQLite admite ON CONFLICT sobre índices parciales).
memory.exec('CREATE UNIQUE INDEX "Booking_icalFeed_uid_unique" ON "Booking" ("icalFeedId", "icalUid") WHERE "icalFeedId" IS NOT NULL');
// T-4736: UNIQUE del código de referido.
memory.exec('CREATE UNIQUE INDEX "ReferralLink_code_unique" ON "ReferralLink" ("code")');
memory.exec('CREATE UNIQUE INDEX "Booking_referralMessageId_unique" ON "Booking" ("referralMessageId") WHERE "referralMessageId" IS NOT NULL');
memory.exec('CREATE UNIQUE INDEX "AirbnbImport_owner_hash_unique" ON "AirbnbImport" ("ownerId", "contentHash")');
memory.exec('CREATE UNIQUE INDEX "AirbnbListingMap_owner_listing_unique" ON "AirbnbListingMap" ("ownerId", "listingName")');
memory.exec('CREATE UNIQUE INDEX "AirbnbTransaction_owner_rowKey_unique" ON "AirbnbTransaction" ("ownerId", "rowKey")');
memory.exec('CREATE UNIQUE INDEX "CalendarExport_token_unique" ON "CalendarExport" ("token")');
const client = { query: async (query, values, options) => {
  queryLog.push(query);
  const bindings = [];
  // SQLite no admite DEFAULT en VALUES. Resolver defaults de Media añadidos al schema.
  const compatible = query.replace(/insert into "Media" \(([^)]+)\) values \(([^)]+)\)/i, (match, columns, entries) => {
    const names = columns.split(',').map(name => name.trim().replaceAll('"', ''));
    const fields = entries.split(',').map((entry, index) => entry.trim() === 'default'
      ? names[index] === 'isCover' ? 'false' : names[index] === 'coverOrder' ? 'null' : entry
      : entry);
    return `insert into "Media" (${columns}) values (${fields.join(',')})`;
  });
  // T-6164: el insert de drizzle manda `default` en las columnas omitidas; las tablas de SQLite no tienen defaults
  // (salvo los permisos en 0), así que `default` equivale a null aquí.
  const withDefaults = /^\s*insert into/i.test(compatible) ? compatible.replace(/\bdefault\b(?=\s*[,)])/gi, 'null') : compatible;
  const translated = withDefaults.replace(/::(?:text|date)/g, '').replace(/\$(\d+)/g, (_, n) => {
    const value = values[Number(n) - 1];
    bindings.push(typeof value === 'boolean' ? Number(value) : value);
    return '?';
  });
  const statement = memory.prepare(translated);
  if (options?.arrayMode) statement.setReturnArrays(true);
  return { rows: statement.all(...bindings) };
},
// T-6269: db.batch (neon-http) manda las consultas ya armadas a client.transaction; aquí corren en orden sobre SQLite.
transaction: async queries => { const results = []; for (const query of queries) results.push(await query); return results; } };
portal = { ...schema, db: drizzle(client, { schema }) };
const insert = (table, row) => memory.prepare(`INSERT INTO "${table}" (${Object.keys(row).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
for (const [id, role] of [['admin', 'ADMIN'], ['a', 'COLLABORATOR'], ['b', 'COLLABORATOR'], ['client', 'CLIENT'], ['viewer', 'VIEWER']]) insert('User', { id, role, email: id + '@test.invalid', name: id });
for (const [id, ownerId, published] of [['pa', 'a', 1], ['pb', 'b', 1], ['hidden', 'a', 0]]) {
  insert('Property', { id, ownerId, published, slug: id, titleEs: id, titleEn: id, titleFr: id, maxGuests: 8, rentalType: 'nocturna' });
}
for (const [id, propertyId, userId] of [['ma', 'pa', 'client'], ['mb', 'pb', 'viewer']]) insert('Message', { id, propertyId, userId, read: 0 });
for (const [id, propertyId] of [['ra', 'pa'], ['rb', 'pb']]) insert('SeasonRate', { id, propertyId });
for (const [id, propertyId] of [['fa', 'pa'], ['fb', 'pb']]) insert('IcalFeed', { id, propertyId, url: id, source: 'airbnb' });
const as = id => { session = id ? { user: { id, role: 'ADMIN' } } : null; }; // JWT falsificado/obsoleto.
const json = (body, method = 'POST') => new Request('http://localhost/test', { method, headers: { 'Content-Type': 'application/json', Cookie: 'admin_session=legacy' }, body: JSON.stringify(body) });
const access = load('apps/web/src/lib/property-access.ts');
const inventory = load('apps/web/src/app/api/properties/route.ts');
const property = load('apps/web/src/app/api/properties/[id]/route.ts');
const mark = load('apps/web/src/app/api/messages/read/route.ts');
const remove = load('apps/web/src/app/api/messages/delete/route.ts');
const booking = load('apps/web/src/app/api/bookings/create/route.ts');
const sync = load('apps/web/src/app/api/ical/sync/route.ts');
const rates = load('apps/web/src/app/[locale]/admin/tarifas/actions.ts');
const inquiry = load('apps/web/src/app/api/messages/route.ts');
async function main() {
  for (const id of [null, 'client', 'viewer', 'deleted-user']) {
    as(id);
    const status = id ? 403 : 401;
    assert.equal((await inventory.GET()).status, status);
    assert.equal((await property.PATCH(json({ titleEs: 'No' }, 'PATCH'), { params: Promise.resolve({ id: 'pa' }) })).status, status);
    assert.equal((await mark.POST(json({ id: 'ma' }))).status, status);
    assert.equal((await booking.POST(json({ propertyId: 'pa', startDate: '2027-01-01', endDate: '2027-01-03' }))).status, status);
    await assert.rejects(() => rates.deleteTarifa(new FormData()), e => e.status === status);
  }
  as('a');
  assert.deepEqual((await (await inventory.GET()).json()).properties.map(p => p.id).sort(), ['hidden', 'pa']);
  assert.equal((await property.PATCH(json({ titleEs: 'Own' }, 'PATCH'), { params: Promise.resolve({ id: 'pa' }) })).status, 200);
  assert.equal((await property.PATCH(json({ published: false }, 'PATCH'), { params: Promise.resolve({ id: 'pa' }) })).status, 403);
  memory.prepare('UPDATE "User" SET "canPublishProperties" = 1 WHERE id = ?').run('a');
  assert.equal((await property.PATCH(json({ published: false }, 'PATCH'), { params: Promise.resolve({ id: 'pa' }) })).status, 200);
  assert.equal((await property.PATCH(json({ published: true }, 'PATCH'), { params: Promise.resolve({ id: 'pa' }) })).status, 200);
  assert.equal((await property.PATCH(json({ published: false }, 'PATCH'), { params: Promise.resolve({ id: 'pb' }) })).status, 404);
  assert.equal((await property.PATCH(json({ titleEs: 'Foreign' }, 'PATCH'), { params: Promise.resolve({ id: 'pb' }) })).status, 404);
  assert.equal((await property.PATCH(json({ ownerId: 'a' }, 'PATCH'), { params: Promise.resolve({ id: 'pb' }) })).status, 404);
  assert.equal((await property.PATCH(json({ ownerId: 'b' }, 'PATCH'), { params: Promise.resolve({ id: 'pa' }) })).status, 400);
  assert.equal(memory.prepare('SELECT "titleEs" FROM "Property" WHERE id = ?').get('pb').titleEs, 'pb');
  assert.equal((await mark.POST(json({ id: 'ma' }))).status, 200);
  assert.equal((await mark.POST(json({ id: 'mb' }))).status, 404);
  assert.equal((await remove.POST(json({ id: 'mb' }))).status, 404);
  const addRate = id => { const form = new FormData(); for (const [key, value] of Object.entries({ propertyId: id, name: 'Test', startDate: '2027-01-01', endDate: '2027-01-03', weekdayPrice: '100', weekendPrice: '200' })) form.set(key, value); return rates.addTarifa(form); };
  await addRate('pa');
  await assert.rejects(() => addRate('pb'), e => e.status === 404);
  const foreignRate = new FormData(); foreignRate.set('id', 'rb');
  await assert.rejects(() => rates.deleteTarifa(foreignRate), e => e.status === 404);
  assert.equal((await booking.POST(json({ propertyId: 'pb', startDate: '2027-01-01', endDate: '2027-01-03' }))).status, 404);
  assert.equal((await booking.POST(json({ propertyId: 'pa', startDate: '2027-01-01', endDate: '2027-01-03', guestUserId: 'viewer' }))).status, 404);
  assert.equal((await booking.POST(json({ propertyId: 'pa', startDate: '2027-01-01', endDate: '2027-01-03', guestUserId: 'client' }))).status, 200);
  assert.equal((await sync.POST()).status, 200);
  assert.deepEqual(readFeeds, ['fa']);
  assert.equal(memory.prepare('SELECT count(*) AS count FROM "Booking" WHERE "propertyId" = ?').get('pb').count, 0);
  const manager = await access.requirePropertyManager();
  memory.prepare('UPDATE "User" SET role = ? WHERE id = ?').run('CLIENT', 'a');
  const lostAccess = await portal.db.update(schema.properties).set({ titleEs: 'Demoted' }).where(access.managedProperties(manager)).returning();
  assert.equal(lostAccess.length, 0);
  await assert.rejects(() => access.requirePropertyManager(), e => e.status === 403);
  memory.prepare('UPDATE "User" SET role = ? WHERE id = ?').run('COLLABORATOR', 'a');
  as('admin');
  assert.equal((await (await inventory.GET()).json()).properties.length, 3);
  assert.equal((await property.PATCH(json({ titleEs: 'Admin' }, 'PATCH'), { params: Promise.resolve({ id: 'pb' }) })).status, 200);
  assert.equal((await mark.POST(json({ id: 'mb' }))).status, 200);
  assert.equal((await remove.POST(json({ id: 'mb' }))).status, 200);
  as(null);
  for (const [id, status] of [['pa', 201], ['hidden', 404], ['missing', 404]]) {
    const form = new FormData(); for (const [key, value] of Object.entries({ propertyId: id, name: 'Guest', email: 'guest@test.invalid', startDate: '2027-05-01', endDate: '2027-05-03', guests: '1', body: 'Test' })) form.set(key, value);
    assert.equal((await inquiry.POST(new Request('http://localhost/test', { method: 'POST', body: form }))).status, status);
  }
  assert.ok(revalidated.length);
  memory.close();
  console.log('OK: acceso por rol/dueño, APIs directas, acciones, revocación y consulta pública. Sin red ni BD real.');
}
module.exports = { load, portal, req, memory, queryLog, mockModule, setSession: value => { session = value; }, setLocale: value => { testLocale = value; } };
if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
