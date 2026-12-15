-- T-6169: cobro por transferencia SPEI con validación del CEP de Banxico.
-- Aplicar MANUALMENTE: primero en Respaldo, verificar, y después en main ANTES de desplegar el código
-- (/panel/cobros y /pago/<enlace> leen estas tablas: sin ellas, esas páginas fallan; el resto del portal no las usa).
-- No fue ejecutado por el agente. Aditivo y seguro de repetir: no modifica filas existentes.

BEGIN;
CREATE TABLE IF NOT EXISTS "BankAccount" (
  "id" text PRIMARY KEY,
  "bankName" text NOT NULL,
  "holder" text NOT NULL,
  "clabe" text NOT NULL UNIQUE,
  "active" boolean NOT NULL DEFAULT true,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "BankAccount_clabe_check" CHECK ("clabe" ~ '^[0-9]{18}$')
);

CREATE TABLE IF NOT EXISTS "PaymentOrder" (
  "id" text PRIMARY KEY,
  "folio" text NOT NULL UNIQUE,
  -- sha-256 del token del enlace; el token mismo nunca se guarda.
  "tokenHash" text NOT NULL UNIQUE,
  "amountCents" integer NOT NULL,
  "description" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pendiente_pago',
  "bankAccountId" text NOT NULL REFERENCES "BankAccount"("id") ON DELETE RESTRICT,
  "bookingId" text REFERENCES "Booking"("id") ON DELETE SET NULL,
  "uploads" integer NOT NULL DEFAULT 0,
  "createdById" text REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "paidAt" timestamptz,
  CONSTRAINT "PaymentOrder_amount_check" CHECK ("amountCents" > 0),
  CONSTRAINT "PaymentOrder_status_check" CHECK ("status" IN ('pendiente_pago', 'verificando', 'pagado', 'revision_manual'))
);
CREATE INDEX IF NOT EXISTS "PaymentOrder_status_idx" ON "PaymentOrder" ("status");

CREATE TABLE IF NOT EXISTS "PaymentProof" (
  "id" text PRIMARY KEY,
  "orderId" text NOT NULL REFERENCES "PaymentOrder"("id") ON DELETE CASCADE,
  "pathname" text NOT NULL,
  "contentType" text NOT NULL,
  "trackingKey" text NOT NULL,
  "senderBank" text NOT NULL,
  "transferDate" date NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "lastAttemptAt" timestamptz,
  "cepResult" jsonb,
  "cepPdfPath" text,
  "cepXmlPath" text,
  "discardedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
-- Una transferencia (clave de rastreo + banco emisor + día: así es única en SPEI) no se usa dos veces, salvo la de un
-- comprobante rechazado por el ADMIN.
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentProof_trackingKey_unique" ON "PaymentProof" ("trackingKey", "senderBank", "transferDate") WHERE "discardedAt" IS NULL;
CREATE INDEX IF NOT EXISTS "PaymentProof_order_idx" ON "PaymentProof" ("orderId");

CREATE TABLE IF NOT EXISTS "PaymentEvent" (
  "id" text PRIMARY KEY,
  "orderId" text NOT NULL REFERENCES "PaymentOrder"("id") ON DELETE CASCADE,
  "fromStatus" text,
  "toStatus" text NOT NULL,
  "actorId" text REFERENCES "User"("id") ON DELETE SET NULL,
  "note" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "PaymentEvent_order_idx" ON "PaymentEvent" ("orderId");
COMMIT;

-- Verificación (solo lectura):
-- SELECT table_name, count(*) FROM information_schema.columns
--   WHERE table_name IN ('BankAccount', 'PaymentOrder', 'PaymentProof', 'PaymentEvent') GROUP BY table_name;
--   -- BankAccount 6, PaymentOrder 12, PaymentProof 14, PaymentEvent 7
-- SELECT indexname FROM pg_indexes WHERE indexname = 'PaymentProof_trackingKey_unique';  -- 1 fila

-- Semilla de prueba (SOLO en Respaldo; CLABE de ejemplo, no real):
-- INSERT INTO "BankAccount" ("id", "bankName", "holder", "clabe") VALUES ('prueba-spei', 'BBVA Mexico', 'Titular de prueba', '012180001234567897');

-- Rollback (desplegar ANTES el código anterior; borra cobros y comprobantes registrados, no los archivos de Blob):
-- DROP TABLE IF EXISTS "PaymentEvent", "PaymentProof", "PaymentOrder", "BankAccount";
