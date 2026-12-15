import 'server-only';
// T-6169: cobro por transferencia SPEI con validación del CEP de Banxico.
// Cobro por casa: cada colaborador (Property.ownerId) captura la CLABE de SUS casas y crea, ve y decide SUS cobros; el
// ADMIN administra el sitio y no toca el dinero de otros (si una casa es suya, es su colaborador). Ver `requireOwnProperty`.
// Flujo: el colaborador crea el cobro de una casa (folio, monto en centavos; se paga a la CLABE vigente de la casa) y copia el enlace secreto
// /pago/<token>. El cliente transfiere, sube su comprobante con la clave de rastreo → «verificando». Se consulta a Banxico
// cuando toca (al consultar la pantalla de estado y con el cron externo); con CEP que cuadra (cuenta propia y monto exacto)
// → «pagado»; si en 24 h no aparece, si no cuadra o si Banxico falla seguido → «revision_manual». El colaborador aprueba o
// rechaza (rechazar devuelve el cobro a «pendiente_pago» para un comprobante corregido). Cada cambio deja su evento.
// Transiciones condicionales (where status = …): dos consultas a la vez nunca pagan dos veces ni pisan una decisión.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { put, get, del } from '@vercel/blob';
import { bankAccounts, db, paymentEvents, paymentOrders, paymentProofs, paymentStatuses, properties, users } from '@portal/db';
import { sendEmail } from '@/lib/mailer';
import { escapeHtml } from './booking-emails';
import { localizedUrl } from './seo';
import { inquiryToday } from './inquiry-validation';
import { consultCep, type CepOutcome } from './cep';
import { SPEI_BANKS, clabeBankCode, clabeBankName, validClabe } from './spei-banks';
import { AccessError, type PropertyManager } from './property-access';
import {
  MAX_BANXICO_ERRORS, MAX_UPLOADS, PaymentError, VERIFY_WINDOW_MS, formatCents, maxPaymentFileBytes, parseAmount,
  paymentFileExtension, retryDelayMs, sniffPaymentFile, trackingKey,
} from './spei-rules';

export type PaymentStatus = typeof paymentStatuses[number];
const blobToken = () => process.env.BLOB_PRIVATE_READ_WRITE_TOKEN || '';
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const FOLIO_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newFolio() { return 'AL' + [...randomBytes(8)].map(byte => FOLIO_CHARS[byte % FOLIO_CHARS.length]).join(''); }
function newToken() { return randomBytes(24).toString('base64url'); }
export function paymentPath(token: string) { return `/pago/${token}`; }
const errorCode = (error: unknown) => { const value = error as { code?: unknown; cause?: { code?: unknown } } | null; return String(value?.code ?? value?.cause?.code ?? ''); };
/** Primer día (México) en que puede haberse hecho la transferencia de un cobro: el día anterior a crearlo. */
const notBefore = (createdAt: Date | string) => inquiryToday(new Date(new Date(createdAt).getTime() - 86_400_000));

async function logEvent(orderId: string, fromStatus: string | null, toStatus: string, actorId: string | null, note: string | null, now: Date) {
  await db.insert(paymentEvents).values({ id: randomUUID(), orderId, fromStatus, toStatus, actorId, note, createdAt: now });
}

/** Cambia el estado solo si sigue en `from`. Devuelve si ganó. */
/** Con `proofId`, además ese comprobante tiene que seguir vigente: una consulta vieja a Banxico (de un comprobante que el
 *  colaborador rechazó mientras tanto) no decide sobre el comprobante nuevo. */
async function transition(orderId: string, from: PaymentStatus[], to: PaymentStatus, actorId: string | null, note: string | null, now: Date, extra: Partial<typeof paymentOrders.$inferInsert> = {}, proofId?: string) {
  const [current] = await db.select({ status: paymentOrders.status }).from(paymentOrders).where(eq(paymentOrders.id, orderId)).limit(1);
  if (!current || !from.includes(current.status)) return false;
  const proofStands = proofId ? sql`exists (select 1 from "PaymentProof" where "id" = ${proofId} and "orderId" = ${orderId} and "discardedAt" is null)` : undefined;
  const changed = await db.update(paymentOrders).set({ status: to, ...extra })
    .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.status, current.status), proofStands)).returning({ id: paymentOrders.id });
  if (!changed.length) return false;
  await logEvent(orderId, current.status, to, actorId, note, now);
  return true;
}

// ───────────── Permisos: solo el colaborador de la casa ─────────────
type Actor = Pick<PropertyManager, 'id'>;
/** Las casas de las que este usuario es el colaborador. Más estricto que `managedProperties`: el ADMIN no entra a las ajenas. */
const ownPropertyIds = (actor: Actor) => db.select({ id: properties.id }).from(properties).where(eq(properties.ownerId, actor.id));
const ownsAccount = (actor: Actor) => inArray(bankAccounts.propertyId, ownPropertyIds(actor));
async function requireOwnProperty(actor: Actor, propertyId: unknown) {
  const [property] = typeof propertyId === 'string' && propertyId
    ? await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, propertyId), eq(properties.ownerId, actor.id))).limit(1) : [];
  if (!property) throw new AccessError(404);
  return property.id;
}
/** El cobro existe y es de una casa de este colaborador; si no, 404 (no se revela si existe). */
async function requireOwnOrder(actor: Actor, orderId: string) {
  const [row] = await db.select({ id: paymentOrders.id }).from(paymentOrders).innerJoin(bankAccounts, eq(bankAccounts.id, paymentOrders.bankAccountId))
    .where(and(eq(paymentOrders.id, orderId), ownsAccount(actor))).limit(1);
  if (!row) throw new AccessError(404);
}

// ───────────── Cuenta (CLABE) de cada casa ─────────────
export async function propertyAccount(actor: Actor, propertyId: string) {
  const id = await requireOwnProperty(actor, propertyId);
  const [account] = await db.select({ bankName: bankAccounts.bankName, holder: bankAccounts.holder, clabe: bankAccounts.clabe }).from(bankAccounts)
    .where(and(eq(bankAccounts.propertyId, id), eq(bankAccounts.active, true))).limit(1);
  return account ?? null;
}
/** Guardar = la cuenta vigente se desactiva y se crea la nueva (los cobros ya hechos conservan la suya). */
export async function setPropertyAccount(actor: Actor, propertyId: string, input: unknown, now = new Date()) {
  const id = await requireOwnProperty(actor, propertyId);
  const body = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const clabe = typeof body.clabe === 'string' ? body.clabe.replace(/\s/g, '') : '';
  const holder = typeof body.holder === 'string' ? body.holder.trim() : '';
  if (!validClabe(clabe)) throw new PaymentError('INVALID_CLABE');
  if (!holder || holder.length > 120) throw new PaymentError('INVALID_PAYMENT_DATA');
  const [current] = await db.select({ id: bankAccounts.id, holder: bankAccounts.holder, clabe: bankAccounts.clabe }).from(bankAccounts)
    .where(and(eq(bankAccounts.propertyId, id), eq(bankAccounts.active, true))).limit(1);
  if (current && current.clabe === clabe && current.holder === holder) return { bankName: clabeBankName(clabe)!, holder, clabe };
  if (current) await db.update(bankAccounts).set({ active: false }).where(and(eq(bankAccounts.id, current.id), eq(bankAccounts.active, true)));
  try {
    await db.insert(bankAccounts).values({ id: randomUUID(), bankName: clabeBankName(clabe)!, holder, clabe, propertyId: id, createdById: actor.id, active: true, createdAt: now });
  } catch (error) {
    // 23505 = otra captura de la misma casa ganó al mismo tiempo (índice único): esa queda. Cualquier otro fallo: se
    // devuelve la cuenta anterior (sin pisar una que ya esté activa) para que la casa no se quede sin cuenta.
    if (errorCode(error) === '23505') throw new PaymentError('DUPLICATE_CLABE');
    if (current) await db.update(bankAccounts).set({ active: true }).where(and(eq(bankAccounts.id, current.id),
      sql`not exists (select 1 from "BankAccount" where "propertyId" = ${id} and "active")`)).catch(() => undefined);
    throw error;
  }
  return { bankName: clabeBankName(clabe)!, holder, clabe };
}
/** Quitar la cuenta: la casa deja de poder cobrar (los cobros abiertos siguen con su cuenta). */
export async function removePropertyAccount(actor: Actor, propertyId: string) {
  const id = await requireOwnProperty(actor, propertyId);
  await db.update(bankAccounts).set({ active: false }).where(and(eq(bankAccounts.propertyId, id), eq(bankAccounts.active, true)));
}
/** Para «Nuevo cobro»: las casas del colaborador, con su cuenta vigente si la tienen. */
export async function chargeableProperties(actor: Actor) {
  return db.select({ id: properties.id, title: properties.titleEs, slug: properties.slug, bankName: bankAccounts.bankName, clabe: bankAccounts.clabe })
    .from(properties).leftJoin(bankAccounts, and(eq(bankAccounts.propertyId, properties.id), eq(bankAccounts.active, true)))
    .where(eq(properties.ownerId, actor.id)).orderBy(asc(properties.titleEs));
}

// ───────────── Cobros (colaborador de la casa) ─────────────
export async function createOrder(admin: PropertyManager, input: unknown, now = new Date()) {
  const body = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const amountCents = parseAmount(body.amount);
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (!description || description.length > 200) throw new PaymentError('INVALID_PAYMENT_DATA');
  const propertyId = await requireOwnProperty(admin, body.propertyId);
  const [account] = await db.select({ id: bankAccounts.id }).from(bankAccounts)
    .where(and(eq(bankAccounts.propertyId, propertyId), eq(bankAccounts.active, true))).limit(1);
  if (!account) throw new PaymentError('NO_ACCOUNT');
  const id = randomUUID(), token = newToken(), folio = newFolio();
  await db.insert(paymentOrders).values({
    id, folio, tokenHash: hashToken(token), amountCents, description, status: 'pendiente_pago', bankAccountId: account.id,
    bookingId: null, uploads: 0, createdById: admin.id, createdAt: now, paidAt: null,
  });
  await logEvent(id, null, 'pendiente_pago', admin.id, null, now);
  return { id, folio, token, path: paymentPath(token) };
}

/** Nuevo enlace: el anterior deja de servir (el token no se guarda, así que no se puede volver a mostrar). */
export async function relinkOrder(admin: PropertyManager, orderId: string, now = new Date()) {
  await requireOwnOrder(admin, orderId);
  const token = newToken();
  const rows = await db.update(paymentOrders).set({ tokenHash: hashToken(token) }).where(eq(paymentOrders.id, orderId)).returning({ status: paymentOrders.status });
  if (!rows.length) throw new AccessError(404);
  await logEvent(orderId, rows[0].status, rows[0].status, admin.id, 'nuevo enlace', now);
  return { token, path: paymentPath(token) };
}

export async function listOrders(actor: Actor, status: string) {
  const filter = (paymentStatuses as readonly string[]).includes(status) ? eq(paymentOrders.status, status as PaymentStatus) : undefined;
  return db.select({ id: paymentOrders.id, folio: paymentOrders.folio, amountCents: paymentOrders.amountCents, description: paymentOrders.description,
    status: paymentOrders.status, createdAt: paymentOrders.createdAt, paidAt: paymentOrders.paidAt, property: properties.titleEs })
    .from(paymentOrders).innerJoin(bankAccounts, eq(bankAccounts.id, paymentOrders.bankAccountId))
    .leftJoin(properties, eq(properties.id, bankAccounts.propertyId))
    .where(and(ownsAccount(actor), filter)).orderBy(desc(paymentOrders.createdAt)).limit(200);
}

/** Detalle para el panel: solo el colaborador de la casa (si no, null → 404). */
export async function orderDetail(actor: Actor, orderId: string) {
  try { await requireOwnOrder(actor, orderId); } catch { return null; }
  return loadOrder(orderId);
}
async function loadOrder(orderId: string) {
  const [order] = await db.select({ order: paymentOrders, account: bankAccounts, property: { id: properties.id, title: properties.titleEs, ownerId: properties.ownerId } })
    .from(paymentOrders).innerJoin(bankAccounts, eq(bankAccounts.id, paymentOrders.bankAccountId))
    .leftJoin(properties, eq(properties.id, bankAccounts.propertyId)).where(eq(paymentOrders.id, orderId)).limit(1);
  if (!order) return null;
  const proofs = await db.select().from(paymentProofs).where(eq(paymentProofs.orderId, orderId)).orderBy(desc(paymentProofs.createdAt));
  const events = await db.select({ event: paymentEvents, actor: users.name }).from(paymentEvents).leftJoin(users, eq(users.id, paymentEvents.actorId))
    .where(eq(paymentEvents.orderId, orderId)).orderBy(asc(paymentEvents.createdAt));
  return { ...order, proofs, events };
}

/** Aprobar a mano (revisión manual, o mientras se verifica si el colaborador ya vio el depósito en su banco). */
export async function approveOrder(admin: PropertyManager, orderId: string, now = new Date()) {
  await requireOwnOrder(admin, orderId);
  if (!await transition(orderId, ['revision_manual', 'verificando'], 'pagado', admin.id, 'aprobado a mano', now, { paidAt: now })) throw new PaymentError('PAYMENT_NOT_OPEN');
  return { status: 'pagado' as const };
}
/** Rechazar: el comprobante se descarta (libera su clave) y el cliente puede subir otro con el mismo enlace. */
export async function rejectOrder(admin: PropertyManager, orderId: string, note: unknown, now = new Date()) {
  await requireOwnOrder(admin, orderId);
  const reason = typeof note === 'string' ? note.trim().slice(0, 300) : '';
  // Los comprobantes que se rechazan son los que había ANTES: uno subido justo después del cambio de estado no se toca.
  const current = (await db.select({ id: paymentProofs.id }).from(paymentProofs)
    .where(and(eq(paymentProofs.orderId, orderId), isNull(paymentProofs.discardedAt)))).map(proof => proof.id);
  if (!await transition(orderId, ['revision_manual', 'verificando'], 'pendiente_pago', admin.id, reason || 'comprobante rechazado', now)) throw new PaymentError('PAYMENT_NOT_OPEN');
  if (current.length) await db.update(paymentProofs).set({ discardedAt: now }).where(inArray(paymentProofs.id, current));
  return { status: 'pendiente_pago' as const };
}

/** Archivo para el panel: comprobante del cliente o CEP (PDF/XML). Devuelve el flujo; nunca la URL del almacén. */
export async function readPaymentFile(actor: Actor, orderId: string, proofId: string, which: 'proof' | 'cep-pdf' | 'cep-xml') {
  await requireOwnOrder(actor, orderId);
  const [proof] = await db.select().from(paymentProofs).where(and(eq(paymentProofs.id, proofId), eq(paymentProofs.orderId, orderId))).limit(1);
  const pathname = which === 'proof' ? proof?.pathname : which === 'cep-pdf' ? proof?.cepPdfPath : proof?.cepXmlPath;
  if (!proof || !pathname) throw new AccessError(404);
  const token = blobToken();
  if (!token) throw new PaymentError('ATTACHMENTS_DISABLED');
  const blob = await get(pathname, { access: 'private', token, useCache: false });
  if (!blob) throw new AccessError(404);
  const contentType = which === 'proof' ? proof.contentType : which === 'cep-pdf' ? 'application/pdf' : 'application/xml';
  return { stream: blob.stream, contentType, fileName: `${which}-${proof.trackingKey}.${which === 'proof' ? paymentFileExtension[proof.contentType as keyof typeof paymentFileExtension] ?? 'bin' : which === 'cep-pdf' ? 'pdf' : 'xml'}` };
}

// ───────────── Cliente (enlace secreto) ─────────────
async function orderByToken(token: string) {
  if (typeof token !== 'string' || !/^[\w-]{20,64}$/.test(token)) return null;
  const [row] = await db.select({ order: paymentOrders, account: bankAccounts }).from(paymentOrders)
    .innerJoin(bankAccounts, eq(bankAccounts.id, paymentOrders.bankAccountId)).where(eq(paymentOrders.tokenHash, hashToken(token))).limit(1);
  return row ?? null;
}

/** Lo que ve el cliente. Sin ids internos ni datos de otros pedidos. */
export async function publicOrder(token: string, now = new Date()) {
  let row = await orderByToken(token);
  if (!row) return null;
  if (row.order.status === 'verificando') {
    await verifyOrder(row.order.id, now).catch(error => console.error('Cobro SPEI: verificación falló.', error));
    row = await orderByToken(token);
    if (!row) return null;
  }
  // El último paso de «verificando» o «revisión manual» a «pendiente_pago» = un rechazo (un enlace nuevo no cuenta).
  const [lastEvent] = await db.select({ toStatus: paymentEvents.toStatus, note: paymentEvents.note }).from(paymentEvents)
    .where(and(eq(paymentEvents.orderId, row.order.id), inArray(paymentEvents.fromStatus, ['verificando', 'revision_manual'])))
    .orderBy(desc(paymentEvents.createdAt)).limit(1);
  return {
    folio: row.order.folio, amountCents: row.order.amountCents, description: row.order.description, status: row.order.status,
    bank: row.account.bankName, holder: row.account.holder, clabe: row.account.clabe,
    uploadsLeft: Math.max(0, MAX_UPLOADS - row.order.uploads),
    // Rechazado: el cobro volvió a «pendiente_pago» con el motivo del colaborador.
    rejected: row.order.status === 'pendiente_pago' && row.order.uploads > 0 && lastEvent?.toStatus === 'pendiente_pago' ? lastEvent.note : null,
  };
}

export async function uploadProof(token: string, form: FormData | null, now = new Date()) {
  const row = await orderByToken(token);
  if (!row) throw new AccessError(404);
  if (!form) throw new PaymentError('INVALID_PAYMENT_DATA');
  const file = form.get('file');
  const key = trackingKey(form.get('trackingKey'));
  const senderBank = String(form.get('senderBank') ?? '');
  const transferDate = String(form.get('transferDate') ?? '');
  const today = inquiryToday(now);
  // No antes del cobro (un día de margen): una transferencia vieja a la misma CLABE y por el mismo monto no paga un cobro nuevo.
  const oldest = [inquiryToday(new Date(now.getTime() - 60 * 86_400_000)), notBefore(row.order.createdAt)].sort().at(-1)!;
  if (!(file instanceof File) || !key || !SPEI_BANKS[senderBank] || !/^\d{4}-\d{2}-\d{2}$/.test(transferDate)
    || Number.isNaN(Date.parse(transferDate + 'T00:00:00Z')) || transferDate > today || transferDate < oldest) throw new PaymentError('INVALID_PAYMENT_DATA');
  if (file.size <= 0 || file.size > maxPaymentFileBytes) throw new PaymentError('INVALID_PAYMENT_FILE_SIZE');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = sniffPaymentFile(bytes);
  if (!contentType) throw new PaymentError('INVALID_PAYMENT_FILE');
  const blob = blobToken();
  if (!blob) throw new PaymentError('ATTACHMENTS_DISABLED');
  if (row.order.status !== 'pendiente_pago') throw new PaymentError('PAYMENT_NOT_OPEN');
  if (row.order.uploads >= MAX_UPLOADS) throw new PaymentError('TOO_MANY_UPLOADS');
  // La clave ya usada (en este u otro cobro) se rechaza antes de reclamar el cobro.
  const [used] = await db.select({ id: paymentProofs.id }).from(paymentProofs)
    .where(and(eq(paymentProofs.trackingKey, key), eq(paymentProofs.senderBank, senderBank), eq(paymentProofs.transferDate, transferDate), isNull(paymentProofs.discardedAt))).limit(1);
  if (used) throw new PaymentError('DUPLICATE_TRACKING_KEY');
  // Reclamar: solo una subida gana; cuenta para el tope aunque después falle.
  const claimed = await db.update(paymentOrders).set({ status: 'verificando', uploads: sql`${paymentOrders.uploads} + 1` })
    .where(and(eq(paymentOrders.id, row.order.id), eq(paymentOrders.status, 'pendiente_pago'), sql`${paymentOrders.uploads} < ${MAX_UPLOADS}`))
    .returning({ id: paymentOrders.id });
  if (!claimed.length) throw new PaymentError('PAYMENT_NOT_OPEN');
  const id = randomUUID(), pathname = `payments/${row.order.id}/${id}.${paymentFileExtension[contentType]}`;
  try {
    await put(pathname, Buffer.from(bytes), { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: false, token: blob });
    await db.insert(paymentProofs).values({
      id, orderId: row.order.id, pathname, contentType, trackingKey: key, senderBank, transferDate, attempts: 0, lastAttemptAt: null,
      cepResult: null, cepPdfPath: null, cepXmlPath: null, discardedAt: null, createdAt: now,
    });
  } catch (error) {
    await db.update(paymentOrders).set({ status: 'pendiente_pago' }).where(and(eq(paymentOrders.id, row.order.id), eq(paymentOrders.status, 'verificando')));
    await del(pathname, { token: blob }).catch(() => {});
    const code = error && typeof error === 'object' && 'cause' in error && error.cause && typeof error.cause === 'object' && 'code' in error.cause ? String(error.cause.code) : '';
    if (code === '23505' || /unique/i.test(error instanceof Error ? error.message : '')) throw new PaymentError('DUPLICATE_TRACKING_KEY');
    throw error;
  }
  await logEvent(row.order.id, 'pendiente_pago', 'verificando', null, `comprobante ${key}`, now);
  return { status: 'verificando' as const };
}

// ───────────── Verificación con Banxico ─────────────
type CepRecord = { kind: CepOutcome['kind']; at: string; errors: number; message?: string; reason?: string; transfer?: unknown };

/** Una pasada sobre el comprobante vigente de un cobro en «verificando». Solo consulta si ya toca. */
export async function verifyOrder(orderId: string, now = new Date()) {
  const [row] = await db.select({ order: paymentOrders, account: bankAccounts, proof: paymentProofs }).from(paymentOrders)
    .innerJoin(bankAccounts, eq(bankAccounts.id, paymentOrders.bankAccountId))
    .innerJoin(paymentProofs, and(eq(paymentProofs.orderId, paymentOrders.id), isNull(paymentProofs.discardedAt)))
    .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.status, 'verificando'))).orderBy(desc(paymentProofs.createdAt)).limit(1);
  if (!row) return await orphanCheck(orderId, now);
  const { order, account, proof } = row;
  const previous = (proof.cepResult ?? null) as CepRecord | null;
  if (now.getTime() - new Date(proof.createdAt).getTime() > VERIFY_WINDOW_MS) {
    await toManual(order.id, 'el CEP no apareció en 24 h', now, proof.id);
    return 'manual';
  }
  if (proof.lastAttemptAt && now.getTime() - new Date(proof.lastAttemptAt).getTime() < retryDelayMs(proof.attempts)) return 'waiting';
  // Reclamar el intento: si dos consultas llegan juntas, solo una pregunta a Banxico.
  const claimed = await db.update(paymentProofs).set({ attempts: proof.attempts + 1, lastAttemptAt: now })
    .where(and(eq(paymentProofs.id, proof.id), eq(paymentProofs.attempts, proof.attempts))).returning({ id: paymentProofs.id });
  if (!claimed.length) return 'busy';
  const receiverBank = clabeBankCode(account.clabe);
  const outcome: CepOutcome = receiverBank
    ? await consultCep({ date: proof.transferDate, trackingKey: proof.trackingKey, senderBank: proof.senderBank, receiverBank, account: account.clabe, amountCents: order.amountCents })
    : { kind: 'error', message: 'CLABE sin banco' };
  const at = now.toISOString();
  if (outcome.kind === 'found') {
    const { transfer } = outcome;
    const reason = transfer.beneficiary.account !== account.clabe ? 'la cuenta destino del CEP no es la del cobro'
      : transfer.amountCents !== order.amountCents ? `el monto del CEP (${formatCents(transfer.amountCents)}) no es el del cobro`
      : transfer.trackingKey && transfer.trackingKey.toUpperCase() !== proof.trackingKey ? 'la clave de rastreo del CEP no coincide'
      : transfer.operationDate && transfer.operationDate < notBefore(order.createdAt) ? 'la transferencia es anterior al cobro' : null;
    const stored = await storeCep(order.id, proof.id, outcome);
    await db.update(paymentProofs).set({ cepResult: { kind: 'found', at, errors: 0, reason: reason ?? undefined, transfer } satisfies CepRecord, ...stored })
      .where(eq(paymentProofs.id, proof.id));
    if (reason) await toManual(order.id, reason, now, proof.id);
    else if (await transition(order.id, ['verificando'], 'pagado', null, 'CEP de Banxico válido', now, { paidAt: now }, proof.id)) await notify(order.id, 'pagado');
    return reason ? 'manual' : 'paid';
  }
  const errors = outcome.kind === 'error' || outcome.kind === 'limit' ? (previous?.errors ?? 0) + 1 : 0;
  await db.update(paymentProofs).set({ cepResult: { kind: outcome.kind, at, errors, message: outcome.kind === 'error' ? outcome.message : undefined } satisfies CepRecord })
    .where(eq(paymentProofs.id, proof.id));
  if (errors >= MAX_BANXICO_ERRORS) { await toManual(order.id, 'Banxico no respondió bien varias veces', now, proof.id); return 'manual'; }
  return outcome.kind;
}

async function storeCep(orderId: string, proofId: string, outcome: Extract<CepOutcome, { kind: 'found' }>) {
  const token = blobToken();
  if (!token) return {};
  const base = `payments/${orderId}/cep-${proofId}`;
  try {
    await put(`${base}.xml`, outcome.xml, { access: 'private', contentType: 'application/xml', addRandomSuffix: false, allowOverwrite: true, token });
    if (outcome.pdf) await put(`${base}.pdf`, Buffer.from(outcome.pdf), { access: 'private', contentType: 'application/pdf', addRandomSuffix: false, allowOverwrite: true, token });
    return { cepXmlPath: `${base}.xml`, cepPdfPath: outcome.pdf ? `${base}.pdf` : null };
  } catch (error) {
    console.error('Cobro SPEI: no se guardó el CEP (el pago sigue validado por el XML leído).', error);
    return {};
  }
}

async function toManual(orderId: string, reason: string, now: Date, proofId?: string) {
  if (await transition(orderId, ['verificando'], 'revision_manual', null, reason, now, {}, proofId)) await notify(orderId, 'revision_manual', reason);
}

/**
 * «verificando» sin comprobante vigente: la subida se cortó a medias (la función de Vercel venció entre reclamar el cobro
 * y guardar el comprobante). Tras 15 min, a revisión manual para que no quede atorado sin aviso.
 */
async function orphanCheck(orderId: string, now: Date) {
  const [orphan] = await db.select({ id: paymentOrders.id }).from(paymentOrders)
    .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.status, 'verificando'),
      sql`not exists (select 1 from "PaymentProof" where "orderId" = ${paymentOrders.id} and "discardedAt" is null)`)).limit(1);
  if (!orphan) return 'skipped';
  const [last] = await db.select({ createdAt: paymentEvents.createdAt }).from(paymentEvents).where(eq(paymentEvents.orderId, orderId)).orderBy(desc(paymentEvents.createdAt)).limit(1);
  if (last && now.getTime() - new Date(last.createdAt).getTime() < 15 * 60_000) return 'waiting';
  await toManual(orderId, 'quedó verificando sin comprobante', now);
  return 'manual';
}

/** Para el cron: los cobros en «verificando» que ya toca revisar, uno por uno (Banxico limita las consultas). */
export async function verifyPendingPayments(now = new Date(), limit = 50, budgetMs = 40_000) {
  // Primero los que llevan más tiempo sin consultarse (los nunca consultados antes que todos); corta por tiempo para no
  // pasar el maxDuration de 60 s (cada consulta a Banxico puede tardar hasta 20 s).
  const rows = await db.select({ id: paymentOrders.id }).from(paymentOrders)
    .leftJoin(paymentProofs, and(eq(paymentProofs.orderId, paymentOrders.id), isNull(paymentProofs.discardedAt)))
    .where(eq(paymentOrders.status, 'verificando'))
    .orderBy(sql`${paymentProofs.lastAttemptAt} asc nulls first`, asc(paymentOrders.createdAt)).limit(limit);
  const results: Record<string, number> = {}, started = Date.now();
  for (const row of rows) {
    if (Date.now() - started > budgetMs) { results.deferred = (results.deferred ?? 0) + 1; continue; }
    const result = await verifyOrder(row.id, now).catch(error => { console.error('Cobro SPEI: verificación falló.', error); return 'failed'; });
    results[result] = (results[result] ?? 0) + 1;
  }
  return { checked: rows.length, ...results };
}

// ───────────── Aviso por correo al colaborador de la casa ─────────────
async function notify(orderId: string, status: 'pagado' | 'revision_manual', reason?: string) {
  try {
    const detail = await loadOrder(orderId);
    if (!detail?.property?.ownerId) return;
    const [owner] = await db.select({ email: users.email }).from(users)
      .where(and(eq(users.id, detail.property.ownerId), inArray(users.role, ['ADMIN', 'COLLABORATOR']))).limit(1);
    const to = owner?.email ? [owner.email] : [];
    if (!to.length) return;
    const proof = detail.proofs.find(item => !item.discardedAt) ?? detail.proofs[0];
    const amount = formatCents(detail.order.amountCents);
    const title = status === 'pagado' ? 'Pago confirmado con Banxico' : 'Cobro en revisión manual';
    const rows: [string, string][] = [
      ['Folio', detail.order.folio], ['Casa', detail.property?.title ?? '—'], ['Monto', amount], ['Concepto', detail.order.description],
      ['Cuenta', `${detail.account.bankName} · ${detail.account.clabe}`], ['Clave de rastreo', proof?.trackingKey ?? '—'],
      ['Estado', status === 'pagado' ? 'Pagado' : 'Revisión manual'], ...(reason ? [['Motivo', reason] as [string, string]] : []),
    ];
    await sendEmail({
      kind: 'other', to, subject: `${title}: ${detail.order.folio} · ${amount}`,
      html: `<h1>${escapeHtml(title)}</h1><table>${rows.map(([label, value]) => `<tr><td><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>
        <p><a href="${escapeHtml(localizedUrl('es', `/panel/cobros/${orderId}`))}">Ver el cobro, el comprobante y el CEP</a></p>`,
    });
  } catch (error) { console.error('Cobro SPEI: el aviso por correo falló.', error); }
}
