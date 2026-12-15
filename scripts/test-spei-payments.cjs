// T-6169: cobro por SPEI con validación del CEP de Banxico. SQL real en SQLite en memoria; Banxico y Vercel Blob simulados.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, mockModule, setSession, setLocale } = require('./test-property-access.cjs');
const { getTableConfig } = req('drizzle-orm/pg-core');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');

// Tablas nuevas (mismo criterio que el arnés: sin defaults, todo se inserta explícito).
const schema = load('packages/db/src/schema.ts');
for (const name of ['bankAccounts', 'paymentOrders', 'paymentProofs', 'paymentEvents']) {
  const config = getTableConfig(schema[name]);
  memory.exec(`CREATE TABLE "${config.name}" (${config.columns.map(column => `"${column.name}" ${/integer|boolean/.test(column.getSQLType()) ? 'REAL' : 'TEXT'}${column.primary ? ' PRIMARY KEY' : ''}${column.isUnique ? ' UNIQUE' : ''}`).join(', ')})`);
}
memory.exec('CREATE UNIQUE INDEX "PaymentProof_trackingKey_unique" ON "PaymentProof" ("trackingKey", "senderBank", "transferDate") WHERE "discardedAt" IS NULL');
memory.exec('CREATE UNIQUE INDEX "BankAccount_property_active_unique" ON "BankAccount" ("propertyId") WHERE "active"');

// Vercel Blob privado simulado.
const blobs = new Map();
mockModule('@vercel/blob', {
  put: async (pathname, body, options) => { assert.equal(options.access, 'private'); blobs.set(pathname, { body: Buffer.from(body), type: options.contentType }); return { pathname }; },
  get: async pathname => blobs.has(pathname) ? { stream: new Blob([blobs.get(pathname).body]).stream() } : null,
  del: async pathname => { blobs.delete(pathname); },
});
process.env.BLOB_PRIVATE_READ_WRITE_TOKEN = 'test-token';
process.env.PUBLIC_SITE_URL = 'https://alia.test';

// Banxico simulado: `banxico.next` decide la respuesta de valida.do; se guarda cada formulario recibido.
const banxico = { next: 'not_found', forms: [], cep: null, calls: 0 };
const cepXml = ({ account, amount, key, date = TODAY }) => `<?xml version="1.0" encoding="UTF-8"?>
<SPEI_Tercero FechaOperacion="${date}" Hora="10:53:36" ClaveSPEI="40012" sello="x" claveRastreo="${key}">
  <Beneficiario BancoReceptor="BBVA MEXICO" Nombre="Titular &amp; Cía" TipoCuenta="40" Cuenta="${account}" RFC="X" Concepto="ALFOLIO" IVA="0.00" MontoPago="${amount}"/>
  <Ordenante BancoEmisor="BANORTE" Nombre="Cliente" TipoCuenta="40" Cuenta="072180000000000000" RFC="Y"/>
</SPEI_Tercero>`;
const harnessFetch = global.fetch;
global.fetch = async (input, init) => {
  const url = String(input);
  if (!url.startsWith('https://www.banxico.org.mx/cep/')) return harnessFetch(input, init);
  banxico.calls++;
  if (url.endsWith('/valida.do')) {
    banxico.forms.push(Object.fromEntries(new URLSearchParams(String(init.body))));
    if (banxico.next === 'down') return new Response('error', { status: 503 });
    if (banxico.during) { const during = banxico.during; banxico.during = null; await during(); }
    const body = { not_found: '<p>[BE] No se encontró ningún pago con la información proporcionada. Verifique.</p>',
      limit: 'Lo sentimos, pero ha excedido el n&uacute;mero m&aacute;ximo de consultas en este portal', found: '<div>Ok</div>' }[banxico.next];
    return new Response(Buffer.from(body, 'latin1'), { headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'JSESSIONID=abc; Path=/cep' } });
  }
  assert.equal(new Headers(init?.headers).get('cookie'), 'JSESSIONID=abc', 'la descarga usa la sesión de valida.do');
  if (url.endsWith('formato=XML')) return new Response(cepXml(banxico.cep), { headers: { 'Content-Type': 'application/xml' } });
  return new Response(Buffer.from('%PDF-1.4 cep'), { headers: { 'Content-Type': 'application/pdf' } });
};

const { inquiryToday } = load('apps/web/src/lib/inquiry-validation.ts');
const TODAY = inquiryToday(), [TY, TM, TD] = TODAY.split('-');
const mails = [];
globalThis.__testMailer = message => { mails.push(message); };
const lib = load('apps/web/src/lib/spei-payments.ts');
const { validClabe, clabeBankCode } = load('apps/web/src/lib/spei-banks.ts');
const { parseCepXml, pesosToCents } = load('apps/web/src/lib/cep.ts');
const rules = load('apps/web/src/lib/spei-rules.ts');
const createRoute = load('apps/web/src/app/api/panel/cobros/route.ts');
const decideRoute = load('apps/web/src/app/api/panel/cobros/[id]/route.ts');
const fileRoute = load('apps/web/src/app/api/panel/cobros/[id]/archivo/route.ts');
const houseRoute = load('apps/web/src/app/api/panel/cobros/casa/[propertyId]/route.ts');
const statusRoute = load('apps/web/src/app/api/pago/[token]/route.ts');
const uploadRoute = load('apps/web/src/app/api/pago/[token]/comprobante/route.ts');
const cronRoute = load('apps/web/src/app/api/cron/spei/route.ts');
const PaymentView = load('apps/web/src/components/payment/PaymentView.tsx').default;

const as = id => setSession(id ? { user: { id, role: 'ADMIN' } } : null); // JWT falsificado: manda el rol en BD.
const json = (url, body, method = 'POST') => new Request('http://localhost' + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const one = (sql, ...args) => memory.prepare(sql).get(...args);
const order = id => one('SELECT * FROM "PaymentOrder" WHERE id = ?', id);
const withCheck = digits => { const w = [3, 7, 1]; const sum = [...digits].reduce((t, d, i) => t + (Number(d) * w[i % 3]) % 10, 0); return digits + (10 - sum % 10) % 10; };
const CLABE = withCheck('01218000123456789'), OTHER = withCheck('07218000987654321');
const PDF = new Uint8Array(Buffer.from('%PDF-1.4 comprobante'));
const proofForm = (fields = {}, bytes = PDF, type = 'application/pdf') => {
  const form = new FormData();
  form.set('file', new File([bytes], 'comprobante.pdf', { type }));
  for (const [key, value] of Object.entries({ trackingKey: 'mbanb20261210', senderBank: '40072', transferDate: TODAY, ...fields })) form.set(key, value);
  return form;
};
let ipCounter = 0;
const upload = (token, form, ip = `10.0.1.${++ipCounter}`) => uploadRoute.POST(new Request('http://localhost/api/pago/x/comprobante', { method: 'POST', body: form, headers: { 'x-forwarded-for': ip } }), { params: Promise.resolve({ token }) });
const at = (iso) => new Date(iso);
async function newOrder(amount = '1500') {
  as('a'); const response = await createRoute.POST(json('/api/panel/cobros', { amount, description: 'Renta Depa', propertyId: 'pa' }));
  assert.equal(response.status, 201); return response.json();
}
const putAccount = (who, propertyId, body) => { as(who); return houseRoute.PUT(json('/x', body, 'PUT'), { params: Promise.resolve({ propertyId }) }); };
const dropAccount = (who, propertyId) => { as(who); return houseRoute.DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params: Promise.resolve({ propertyId }) }); };

async function main() {
  // 0. Reglas puras.
  assert.ok(validClabe(CLABE) && !validClabe(CLABE.slice(0, 17) + ((Number(CLABE[17]) + 1) % 10)) && !validClabe('99918000123456789' + '0'));
  assert.equal(clabeBankCode(CLABE), '40012');
  assert.equal(rules.parseAmount('1,234.5'), 123450); assert.throws(() => rules.parseAmount('0')); assert.throws(() => rules.parseAmount('1.234'));
  assert.equal(pesosToCents('3414.95'), 341495); assert.equal(pesosToCents('100'), 10000); assert.equal(pesosToCents('1e3'), null);
  assert.equal(parseCepXml(cepXml({ account: CLABE, amount: '1500.00', key: 'K1' })).beneficiary.name, 'Titular & Cía');
  assert.equal(rules.sniffPaymentFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(rules.sniffPaymentFile(new Uint8Array(Buffer.from('<html>'))), null);

  // 1. Cuenta de la casa: solo su colaborador (Property.ownerId). El ADMIN administra el sitio: casas ajenas = 404.
  as(null); assert.equal((await houseRoute.PUT(json('/x', { clabe: CLABE, holder: 'x' }, 'PUT'), { params: Promise.resolve({ propertyId: 'pa' }) })).status, 401);
  assert.equal((await putAccount('client', 'pa', { clabe: CLABE, holder: 'x' })).status, 403);
  assert.equal((await putAccount('admin', 'pa', { clabe: CLABE, holder: 'x' })).status, 404, 'el ADMIN no pone la cuenta de una casa ajena');
  assert.equal((await putAccount('b', 'pa', { clabe: CLABE, holder: 'x' })).status, 404, 'otro colaborador tampoco');
  assert.equal((await putAccount('a', 'pa', { clabe: CLABE.slice(0, 17) + ((Number(CLABE[17]) + 1) % 10), holder: 'Alia' })).status, 400, 'dígito de control');
  assert.equal((await putAccount('a', 'pa', { clabe: CLABE, holder: '' })).status, 400);
  assert.equal((await putAccount('a', 'pa', { clabe: CLABE, holder: 'Alia SA' })).status, 200);
  assert.equal((await putAccount('a', 'pa', { clabe: CLABE, holder: 'Alia SA' })).status, 200, 'guardar igual no crea otra');
  assert.equal(one('SELECT count(*) AS n FROM "BankAccount" WHERE "propertyId" = ?', 'pa').n, 1);
  const paAccount = one('SELECT * FROM "BankAccount" WHERE "propertyId" = ? AND active = 1', 'pa');
  assert.equal(paAccount.bankName, 'BBVA Mexico'); assert.equal(paAccount.createdById, 'a');
  assert.equal((await putAccount('a', 'hidden', { clabe: CLABE, holder: 'Alia SA' })).status, 200, 'la misma CLABE en otra casa del colaborador');
  assert.deepEqual(await lib.propertyAccount({ id: 'a' }, 'pa'), { bankName: 'BBVA Mexico', holder: 'Alia SA', clabe: CLABE });
  await assert.rejects(lib.propertyAccount({ id: 'admin' }, 'pa'), /no encontrado/i);
  assert.deepEqual((await lib.chargeableProperties({ id: 'a' })).map(house => [house.id, house.clabe]).sort(), [['hidden', CLABE], ['pa', CLABE]]);
  assert.deepEqual(await lib.chargeableProperties({ id: 'admin' }), [], 'el ADMIN sin casas no tiene qué cobrar');
  // Cobros: solo de casas propias con cuenta.
  as(null); assert.equal((await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'pa' }))).status, 401);
  as('client'); assert.equal((await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'pa' }))).status, 403);
  as('admin'); assert.equal((await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'pa' }))).status, 404, 'el ADMIN no cobra casas ajenas');
  as('b'); assert.equal((await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'pa' }))).status, 404);
  assert.equal((await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'pb' }))).status, 400, 'casa propia sin cuenta: NO_ACCOUNT');
  as('a');
  for (const bad of [{ amount: 'abc', description: 'x', propertyId: 'pa' }, { amount: '10', description: '', propertyId: 'pa' }]) {
    assert.equal((await createRoute.POST(json('/x', bad))).status, 400, JSON.stringify(bad));
  }
  assert.equal((await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'nope' }))).status, 404);
  const first = await newOrder('1500');
  assert.match(first.folio, /^AL[A-Z2-9]{8}$/); assert.ok(first.path.startsWith('/pago/'));
  const stored = order(first.id);
  assert.equal(stored.amountCents, 150000); assert.equal(stored.status, 'pendiente_pago');
  assert.notEqual(stored.tokenHash, first.token, 'el token no se guarda'); assert.equal(stored.tokenHash, lib.hashToken(first.token));

  // 2. El cliente: enlace equivocado = 404; con el bueno ve los datos sin ids internos.
  assert.equal((await statusRoute.GET(new Request('http://localhost/x'), { params: Promise.resolve({ token: 'x'.repeat(32) }) })).status, 404);
  const view = await lib.publicOrder(first.token);
  assert.deepEqual(Object.keys(view).sort(), ['amountCents', 'bank', 'clabe', 'description', 'folio', 'holder', 'rejected', 'status', 'uploadsLeft']);
  assert.equal(view.clabe, CLABE); assert.equal(view.uploadsLeft, 5);
  for (const locale of ['es', 'en', 'fr']) {
    setLocale(locale);
    const html = renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale, messages: require(`../apps/web/messages/${locale}.json`), timeZone: 'America/Mexico_City' },
      React.createElement(PaymentView, { token: first.token, order: { ...view, amount: rules.formatCents(view.amountCents, locale) }, banks: [{ code: '40072', name: 'Banorte' }], today: '2026-12-14' })));
    assert.ok(html.includes(view.folio) && html.includes(CLABE.slice(0, 3)), locale);
    assert.ok(!html.includes('{') || !/\{[a-z]+\}/.test(html), `${locale}: textos sin variables sueltas`);
  }
  setLocale('es');

  // 3. Subir comprobante: validación del servidor.
  const now = at('2026-12-14T18:00:00Z');
  const big = new Uint8Array(4_000_001); big.set(PDF);
  for (const [form, code] of [
    [proofForm({}, new Uint8Array(Buffer.from('<html>hola</html>')), 'application/pdf'), 'INVALID_PAYMENT_FILE'],
    [proofForm({}, big), 'INVALID_PAYMENT_FILE_SIZE'],
    [proofForm({ trackingKey: 'con espacios!' }), 'INVALID_PAYMENT_DATA'],
    [proofForm({ senderBank: '99999' }), 'INVALID_PAYMENT_DATA'],
    [proofForm({ transferDate: '2099-01-01' }), 'INVALID_PAYMENT_DATA'],
    [proofForm({ transferDate: '2026-02-30' }), 'INVALID_PAYMENT_DATA'],
  ]) {
    const response = await upload(first.token, form);
    assert.equal((await response.json()).code, code);
  }
  assert.equal(order(first.id).status, 'pendiente_pago'); assert.equal(order(first.id).uploads, 0);
  const ok = await upload(first.token, proofForm());
  assert.equal(ok.status, 200);
  const proof = one('SELECT * FROM "PaymentProof" WHERE "orderId" = ?', first.id);
  assert.equal(proof.trackingKey, 'MBANB20261210'); assert.match(proof.pathname, new RegExp(`^payments/${first.id}/[0-9a-f-]{36}\\.pdf$`));
  assert.ok(blobs.has(proof.pathname)); assert.equal(order(first.id).status, 'verificando');
  assert.equal((await (await upload(first.token, proofForm({ trackingKey: 'OTRA1' }))).json()).code, 'PAYMENT_NOT_OPEN', 'ya se está verificando');

  // 4. Clave de rastreo repetida en otro cobro → 409 y el otro cobro sigue esperando.
  const second = await newOrder('800.50');
  const dup = await upload(second.token, proofForm());
  assert.equal(dup.status, 409); assert.equal((await dup.json()).code, 'DUPLICATE_TRACKING_KEY');
  assert.equal(order(second.id).status, 'pendiente_pago');

  // 5. Verificación: el CEP aún no existe → sigue verificando; no se vuelve a preguntar antes de tiempo.
  banxico.next = 'not_found';
  assert.equal(await lib.verifyOrder(first.id, now), 'not_found');
  const form = banxico.forms.at(-1);
  assert.deepEqual({ fecha: form.fecha, criterio: form.criterio, emisor: form.emisor, receptor: form.receptor, cuenta: form.cuenta, monto: form.monto, tipoCriterio: form.tipoCriterio },
    { fecha: `${TD}-${TM}-${TY}`, criterio: 'MBANB20261210', emisor: '40072', receptor: '40012', cuenta: CLABE, monto: '1500.00', tipoCriterio: 'T' });
  const calls = banxico.calls;
  assert.equal(await lib.verifyOrder(first.id, at('2026-12-14T18:00:30Z')), 'waiting'); assert.equal(banxico.calls, calls, 'sin consulta de más');
  assert.equal(order(first.id).status, 'verificando');

  // 6. Aparece el CEP con todo correcto → pagado, CEP guardado y correo al ADMIN.
  banxico.next = 'found'; banxico.cep = { account: CLABE, amount: '1500.00', key: 'MBANB20261210' }; mails.length = 0;
  assert.equal(await lib.verifyOrder(first.id, at('2026-12-14T18:02:00Z')), 'paid');
  const paid = order(first.id), paidProof = one('SELECT * FROM "PaymentProof" WHERE id = ?', proof.id);
  assert.equal(paid.status, 'pagado'); assert.ok(paid.paidAt);
  assert.ok(blobs.has(paidProof.cepXmlPath) && blobs.has(paidProof.cepPdfPath));
  assert.equal(JSON.parse(paidProof.cepResult).transfer.amountCents, 150000);
  assert.deepEqual(mails.map(m => m.to), [['a@test.invalid']], 'el aviso va al colaborador de la casa, no a los ADMIN');
  assert.ok(mails[0].subject.includes(first.folio) && mails[0].html.includes('https://alia.test/es/panel/cobros/' + first.id) && mails[0].html.includes('MBANB20261210'));
  assert.equal(await lib.verifyOrder(first.id, at('2026-12-14T19:00:00Z')), 'skipped', 'pagado no se vuelve a consultar');

  // 7. Monto distinto en el CEP → revisión manual (no se da por pagado).
  const third = await newOrder('2000'); await upload(third.token, proofForm({ trackingKey: 'K3' }));
  banxico.cep = { account: CLABE, amount: '200.00', key: 'K3' }; mails.length = 0;
  assert.equal(await lib.verifyOrder(third.id, now), 'manual');
  assert.equal(order(third.id).status, 'revision_manual'); assert.ok(mails[0].html.includes('monto'), 'el correo dice el motivo');
  // 8. Cuenta ajena en el CEP → revisión manual.
  const fourth = await newOrder('2000'); await upload(fourth.token, proofForm({ trackingKey: 'K4' }));
  banxico.cep = { account: OTHER, amount: '2000.00', key: 'K4' };
  assert.equal(await lib.verifyOrder(fourth.id, now), 'manual'); assert.equal(order(fourth.id).status, 'revision_manual');

  // 9. El CEP nunca aparece → a las 24 h, revisión manual.
  const fifth = await newOrder('300'); await upload(fifth.token, proofForm({ trackingKey: 'K5' }));
  banxico.next = 'not_found';
  assert.equal(await lib.verifyOrder(fifth.id, now), 'not_found');
  const created5 = Date.parse(one('SELECT "createdAt" FROM "PaymentProof" WHERE "trackingKey" = ?', 'K5').createdAt);
  assert.equal(await lib.verifyOrder(fifth.id, new Date(created5 + 23 * 3_600_000)), 'not_found', 'a las 23 h sigue esperando');
  assert.equal(await lib.verifyOrder(fifth.id, new Date(created5 + 24 * 3_600_000 + 60_000)), 'manual');
  assert.equal(order(fifth.id).status, 'revision_manual');

  // 10. Banxico falla (caído o límite de consultas) 3 veces seguidas → revisión manual.
  const sixth = await newOrder('300'); await upload(sixth.token, proofForm({ trackingKey: 'K6' }));
  banxico.next = 'down'; assert.equal(await lib.verifyOrder(sixth.id, now), 'error');
  banxico.next = 'limit'; assert.equal(await lib.verifyOrder(sixth.id, at('2026-12-14T18:01:00Z')), 'limit');
  assert.equal(order(sixth.id).status, 'verificando');
  banxico.next = 'down'; assert.equal(await lib.verifyOrder(sixth.id, at('2026-12-14T18:03:00Z')), 'manual');

  // 11. El ADMIN: rechazar devuelve el cobro a pendiente con el motivo y libera la clave; aprobar lo da por pagado.
  const decide = (id, body, who = 'a') => { as(who); return decideRoute.POST(json('/x', body), { params: Promise.resolve({ id }) }); };
  assert.equal((await decide(third.id, { action: 'approve' }, 'admin')).status, 404, 'el ADMIN no decide cobros ajenos');
  assert.equal((await decide(third.id, { action: 'approve' }, 'b')).status, 404);
  assert.equal((await decide(third.id, { action: 'relink' }, 'admin')).status, 404);
  assert.equal((await decide(third.id, { action: 'reject', note: 'x' }, 'b')).status, 404, 'otro colaborador no rechaza');
  assert.equal(order(third.id).status, 'revision_manual', 'nada cambió');
  assert.equal((await decide(third.id, { action: 'approve' }, 'client')).status, 403);
  assert.equal((await decide(third.id, { action: 'nada' })).status, 400);
  assert.equal((await decide(third.id, { action: 'reject', note: 'el monto no coincide' })).status, 200);
  assert.equal(order(third.id).status, 'pendiente_pago');
  assert.equal((await lib.publicOrder(third.token)).rejected, 'el monto no coincide');
  assert.equal((await upload(third.token, proofForm({ trackingKey: 'K3' }))).status, 200, 'la clave del comprobante rechazado se puede volver a usar');
  assert.equal((await decide(fourth.id, { action: 'approve' })).status, 200);
  assert.equal(order(fourth.id).status, 'pagado');
  assert.equal((await decide(fourth.id, { action: 'reject' })).status, 409, 'ya pagado');
  // Enlace nuevo: el anterior deja de servir.
  const relinked = await (await decide(second.id, { action: 'relink' })).json();
  assert.equal(await lib.publicOrder(second.token), null); assert.ok(await lib.publicOrder(relinked.token));

  // 12. Tope de comprobantes por cobro.
  memory.prepare('UPDATE "PaymentOrder" SET uploads = 5 WHERE id = ?').run(second.id);
  assert.equal((await (await upload(relinked.token, proofForm({ trackingKey: 'K12' }), '10.0.0.2')).json()).code, 'TOO_MANY_UPLOADS');

  // 13. Archivos en el panel: solo ADMIN, servidos por el portal (nunca la URL del almacén).
  const file = (who, f) => { as(who); return fileRoute.GET(new Request(`http://localhost/x?proof=${proof.id}&f=${f}`), { params: Promise.resolve({ id: first.id }) }); };
  assert.equal((await file('admin', 'proof')).status, 404, 'el ADMIN no ve comprobantes ajenos');
  assert.equal((await file('b', 'proof')).status, 404); assert.equal((await file('client', 'proof')).status, 403);
  const served = await file('a', 'proof');
  assert.equal(served.status, 200); assert.equal(served.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await served.arrayBuffer()).toString(), '%PDF-1.4 comprobante');
  assert.equal((await file('a', 'cep-pdf')).status, 200);
  assert.equal((await file('a', 'otro')).status, 400);
  // Lista y detalle: cada quien lo de sus casas.
  assert.ok((await lib.listOrders({ id: 'a' }, '')).length > 0);
  assert.deepEqual(await lib.listOrders({ id: 'admin' }, ''), []); assert.deepEqual(await lib.listOrders({ id: 'b' }, ''), []);
  assert.equal(await lib.orderDetail({ id: 'admin' }, first.id), null); assert.equal((await lib.orderDetail({ id: 'a' }, first.id)).property.id, 'pa');

  // 14. Cron externo: sin secreto 401; con SPEI_CRON_SECRET verifica los pendientes.
  process.env.SPEI_CRON_SECRET = 's'.repeat(24);
  const cron = header => cronRoute.GET(new Request('http://localhost/api/cron/spei', { headers: header ? { authorization: header } : {} }));
  assert.equal((await cron()).status, 401); assert.equal((await cron('Bearer otro')).status, 401);
  banxico.next = 'found'; banxico.cep = { account: CLABE, amount: '2000.00', key: 'K3' };
  const summary = await (await cron('Bearer ' + 's'.repeat(24))).json();
  assert.equal(summary.checked, 1); assert.equal(order(third.id).status, 'pagado');

  // 15. Límite de subidas por IP.
  let limited = false;
  for (let i = 0; i < 12 && !limited; i++) limited = (await upload('y'.repeat(32), proofForm(), '10.9.9.9')).status === 429;
  assert.ok(limited, 'subir comprobante tiene límite por IP');

  // 17. Revisión de seguridad y dinero.
  // A. Consulta vieja: mientras Banxico responde, el ADMIN rechaza y el cliente sube otro comprobante. El CEP viejo (que
  //    cuadra) NO paga el cobro: decide el comprobante vigente.
  const r1 = await newOrder('700'); await upload(r1.token, proofForm({ trackingKey: 'OLD1' }));
  banxico.next = 'found'; banxico.cep = { account: CLABE, amount: '700.00', key: 'OLD1' };
  banxico.during = async () => {
    assert.equal((await decide(r1.id, { action: 'reject', note: 'otra' })).status, 200);
    assert.equal((await upload(r1.token, proofForm({ trackingKey: 'NEW1' }))).status, 200);
  };
  await lib.verifyOrder(r1.id, new Date());
  assert.equal(order(r1.id).status, 'verificando', 'el CEP del comprobante rechazado no decide');
  assert.equal(one('SELECT count(*) AS n FROM "PaymentProof" WHERE "orderId" = ? AND "discardedAt" IS NULL', r1.id).n, 1, 'el comprobante nuevo sigue vigente');
  // B. Transferencia anterior al cobro: no se acepta al subir, y si el CEP trae una fecha vieja, revisión manual.
  const r2 = await newOrder('900');
  const before = inquiryToday(new Date(Date.now() - 3 * 86_400_000));
  assert.equal((await (await upload(r2.token, proofForm({ trackingKey: 'OLD2', transferDate: before }))).json()).code, 'INVALID_PAYMENT_DATA');
  await upload(r2.token, proofForm({ trackingKey: 'OLD2' }));
  banxico.cep = { account: CLABE, amount: '900.00', key: 'OLD2', date: before };
  assert.equal(await lib.verifyOrder(r2.id, new Date()), 'manual'); assert.equal(order(r2.id).status, 'revision_manual');
  // C. «verificando» sin comprobante (subida cortada a medias): a los 15 min, revisión manual.
  const r3 = await newOrder('100');
  memory.prepare('UPDATE "PaymentOrder" SET status = ? WHERE id = ?').run('verificando', r3.id);
  assert.equal(await lib.verifyOrder(r3.id, new Date()), 'waiting');
  assert.equal(await lib.verifyOrder(r3.id, new Date(Date.now() + 16 * 60_000)), 'manual');
  // D. Un enlace nuevo no se muestra como motivo de rechazo.
  const r4 = await newOrder('100'); await upload(r4.token, proofForm({ trackingKey: 'R4' }));
  await decide(r4.id, { action: 'reject', note: 'ilegible' });
  const r4link = await (await decide(r4.id, { action: 'relink' })).json();
  assert.equal((await lib.publicOrder(r4link.token)).rejected, 'ilegible');
  // E. La misma clave en otro banco emisor es otra transferencia.
  const r5 = await newOrder('100');
  assert.equal((await upload(r5.token, proofForm({ trackingKey: 'MBANB20261210', senderBank: '40014' }))).status, 200);

  // 18. Cambiar la cuenta: la anterior se desactiva y los cobros ya creados conservan la suya; quitarla impide cobrar.
  const before18 = await newOrder('300');
  assert.equal((await putAccount('a', 'pa', { clabe: OTHER, holder: 'Alia Banorte' })).status, 200);
  assert.equal(one('SELECT count(*) AS n FROM "BankAccount" WHERE "propertyId" = ? AND active = 1', 'pa').n, 1);
  assert.equal((await lib.publicOrder(before18.token)).clabe, CLABE, 'el cobro abierto sigue con su cuenta');
  const after18 = await newOrder('300'); assert.equal((await lib.publicOrder(after18.token)).clabe, OTHER);
  assert.equal((await dropAccount('admin', 'pa')).status, 404);
  assert.equal((await dropAccount('a', 'pa')).status, 200);
  as('a'); assert.equal((await (await createRoute.POST(json('/x', { amount: '10', description: 'x', propertyId: 'pa' }))).json()).code, 'NO_ACCOUNT');
  assert.equal((await lib.publicOrder(after18.token)).clabe, OTHER, 'quitarla no rompe el cobro abierto');
  // El aviso solo a un colaborador vigente: si perdió el rol, no se le manda la CLABE.
  assert.equal((await putAccount('a', 'pa', { clabe: CLABE, holder: 'Alia SA' })).status, 200);
  const r6 = await newOrder('100'); await upload(r6.token, proofForm({ trackingKey: 'R6' }));
  memory.prepare('UPDATE "User" SET role = ? WHERE id = ?').run('CLIENT', 'a'); mails.length = 0;
  banxico.next = 'found'; banxico.cep = { account: CLABE, amount: '100.00', key: 'R6' };
  assert.equal(await lib.verifyOrder(r6.id, new Date()), 'paid'); assert.equal(mails.length, 0, 'sin correo a quien ya no es colaborador');
  memory.prepare('UPDATE "User" SET role = ? WHERE id = ?').run('COLLABORATOR', 'a');

  // 16. SQL: aditivo, con el índice único parcial.
  const ddl = fs.readFileSync('scripts/sql/spei-payments.sql', 'utf8');
  assert.ok(!/^\s*(drop|delete|update|truncate|alter)\b/im.test(ddl), 'sin sentencias destructivas');
  assert.match(ddl, /UNIQUE INDEX IF NOT EXISTS "PaymentProof_trackingKey_unique" ON "PaymentProof" \("trackingKey", "senderBank", "transferDate"\) WHERE "discardedAt" IS NULL/);
  const perHouse = fs.readFileSync('scripts/sql/spei-cobro-por-casa.sql', 'utf8'), body = perHouse.slice(0, perHouse.indexOf('COMMIT;'));
  assert.ok(!/^\s*(drop table|delete|truncate)\b/im.test(body), 'cobro por casa: sin borrar datos');
  assert.match(body, /ADD COLUMN IF NOT EXISTS "propertyId" text REFERENCES "Property"\("id"\) ON DELETE CASCADE/);
  assert.match(body, /DROP CONSTRAINT IF EXISTS "BankAccount_clabe_key"/);
  assert.match(body, /RAISE EXCEPTION 'Hay cobros abiertos con una CLABE sin casa/, 'guarda: no deja cobros abiertos sin dueño');
  assert.match(body, /CREATE UNIQUE INDEX IF NOT EXISTS "BankAccount_property_active_unique" ON "BankAccount" \("propertyId"\) WHERE "active"/);
  console.log('OK test-spei-payments');
}

main().catch(error => { console.error(error); process.exit(1); });
