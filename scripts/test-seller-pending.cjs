// T-6168 (roles, pendientes tras la fase 2b): casas no publicadas fuera del vendedor, aviso de Airbnb al aprobar,
// entrada de la app para el Dueño y el vendedor, y el aviso correcto al revertir a cliente a un Dueño.
// SQL real en SQLite en memoria (sin Neon).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, setSession } = require('./test-property-access.cjs');

const run = (sql, ...args) => memory.prepare(sql).run(...args);
const one = (sql, ...args) => memory.prepare(sql).get(...args);
const user = (id, role) => run('INSERT INTO "User" (id,email,role,name) VALUES (?,?,?,?)', id, id + '@test.invalid', role, id);
user('owner', 'OWNER'); user('seller', 'CLIENT'); user('nobody', 'CLIENT');
for (const id of ['pa', 'hidden']) run('UPDATE "Property" SET "landlordId" = ?, "baseWeekdayPrice" = 1000, "baseWeekendPrice" = 1500 WHERE id = ?', 'owner', id);
run('INSERT INTO "Partner" (id,name,"commissionPercent",active,"ownerId","userId","canRequestDates") VALUES (?,?,?,?,?,?,?)', 'v-a', 'Vendedor', '10.00', 1, 'a', 'seller', 1);
for (const id of ['pa', 'hidden']) run('INSERT INTO "PartnerProperty" ("partnerId","propertyId","assignedById") VALUES (?,?,?)', 'v-a', id, 'owner');
run('UPDATE IcalFeed SET url = ? WHERE id = ?', 'https://www.airbnb.mx/calendar/ical/987.ics?s=TOKENSECRETO', 'fa');
run('UPDATE Property SET whatsapp = ? WHERE id = ?', '5213312345678', 'pa');

const { sellerHouses } = load('apps/web/src/lib/seller-houses.ts');
const ask = load('apps/web/src/app/api/seller-requests/route.ts');
const step = load('apps/web/src/app/api/seller-requests/[id]/route.ts');
const app = load('apps/web/src/app/[locale]/app/route.ts');
globalThis.__testMailer = () => {};
const as = id => setSession(id ? { user: { id, role: 'ADMIN' } } : null);
const post = (url, body) => new Request('http://localhost' + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const request = (propertyId, start, end) => ask.POST(post('/api/seller-requests', { propertyId, start, end, guests: 2, clientName: 'Ana' }));
const act = (id, action) => step.POST(post('/api/seller-requests/' + id, { action }), { params: Promise.resolve({ id }) });
const landing = async (id, cookie = '') => { as(id); const r = await app.GET(new Request('http://localhost/es/app', { headers: { cookie } }), { params: Promise.resolve({ locale: 'es' }) }); return new URL(r.headers.get('location')).pathname + new URL(r.headers.get('location')).hash; };

async function main() {
  // 1. Casa no publicada: asignada, pero el vendedor no la ve, no la pide, y no se aprueba ni se vende hasta publicarla.
  assert.deepEqual((await sellerHouses('seller', 'es')).map(h => h.id), ['pa'], 'solo la publicada');
  as('seller'); assert.equal((await request('hidden', '2099-03-01', '2099-03-04')).status, 404, 'no pide la no publicada');
  run('UPDATE "Property" SET published = 1 WHERE id = ?', 'hidden');
  assert.deepEqual((await sellerHouses('seller', 'es')).map(h => h.id).sort(), ['hidden', 'pa'], 'al publicarla aparece');
  as('seller'); const pending = await request('hidden', '2099-03-01', '2099-03-04');
  assert.equal(pending.status, 200);
  const hiddenId = (await pending.json()).id;
  run('UPDATE "Property" SET published = 0 WHERE id = ?', 'hidden');
  as('owner'); assert.equal((await act(hiddenId, 'approve')).status, 409, 'despublicada: no se aparta');
  assert.equal(one('SELECT status FROM "SellerRequest" WHERE id = ?', hiddenId).status, 'pending');
  assert.equal(one('SELECT count(*) AS n FROM "BlockDate" WHERE "propertyId" = ?', 'hidden').n, 0);

  // 2. (Aviso de Airbnb: versión del #76, que ya está en main.) Aprobar con Airbnb conectado: enlace al calendario y, como aprueba el Dueño (no la administradora), el WhatsApp.
  as('seller'); const r = await request('pa', '2099-04-01', '2099-04-04'); const id = (await r.json()).id;
  as('owner'); const approved = await act(id, 'approve');
  assert.equal(approved.status, 200);
  const payload = await approved.json();
  assert.equal(payload.status, 'approved');
  assert.equal(payload.airbnbCalendar, 'https://www.airbnb.mx/multicalendar/987');
  assert.ok(payload.ownerNotice.startsWith('https://wa.me/5213312345678?text='), payload.ownerNotice);
  assert.ok(decodeURIComponent(payload.ownerNotice).includes('multicalendar/987'));
  assert.ok(!JSON.stringify(payload).includes('TOKENSECRETO'), 'el token del iCal no viaja');
  assert.ok(!('propertyId' in payload) && !('start' in payload), 'solo el aviso viaja');
  // Aprueba la administradora: ve el calendario, sin WhatsApp a sí misma. Sin Airbnb: sin aviso.
  as('seller'); const r2 = await request('pa', '2099-05-01', '2099-05-04'); const id2 = (await r2.json()).id;
  as('a'); const byManager = await (await act(id2, 'approve')).json();
  assert.equal(byManager.airbnbCalendar, 'https://www.airbnb.mx/multicalendar/987'); assert.equal(byManager.ownerNotice, null);
  run('UPDATE IcalFeed SET url = ? WHERE id = ?', 'https://calendar.google.com/x.ics', 'fa');
  as('seller'); const r3 = await request('pa', '2099-06-01', '2099-06-04'); const id3 = (await r3.json()).id;
  as('owner'); const noAirbnb = await (await act(id3, 'approve')).json(); assert.equal(noAirbnb.airbnbCalendar, null); assert.equal(noAirbnb.ownerNotice, null);
  // Rechazar no trae aviso.
  as('seller'); const r4 = await request('pa', '2099-07-01', '2099-07-04'); const id4 = (await r4.json()).id;
  as('owner'); assert.deepEqual(await (await act(id4, 'reject')).json(), { status: 'rejected' });

  // 3. Entrada de la app: Dueño → Mis casas; vendedor → sus casas en Mi cuenta; administración igual que antes.
  assert.equal(await landing('owner'), '/es/panel/mis-casas');
  assert.equal(await landing('seller'), '/es/mi-cuenta#casas-para-vender');
  assert.equal(await landing('nobody'), '/es');
  assert.equal(await landing(null), '/es');
  assert.equal(await landing('a'), '/es/panel/vender');
  assert.equal(await landing('a', 'alia_mode=user'), '/es');
  run('UPDATE "Partner" SET "canRequestDates" = 0 WHERE id = ?', 'v-a');
  assert.equal(await landing('seller'), '/es', 'sin permiso de pedir fechas, a la portada');

  // 4. Revertir a cliente a un Dueño: el aviso dice que sus casas se quedan sin dueño (no «conservan el dueño»).
  const actions = fs.readFileSync('apps/web/src/components/panel/UserActions.tsx', 'utf8');
  assert.match(actions, /role === 'OWNER' \? 'confirmOwnerDemote'/);
  for (const locale of ['es', 'en', 'fr']) {
    const messages = require(`../apps/web/messages/${locale}.json`);
    assert.ok(messages.adminUsers.confirmOwnerDemote, locale);
    for (const key of ['airbnbDelay', 'airbnbOpen', 'airbnbNotifyOwner']) assert.ok(messages.sellerRequests[key], `${locale} ${key}`);
  }
  console.log('OK test-seller-pending');
}

main().catch(error => { console.error(error); process.exit(1); });
