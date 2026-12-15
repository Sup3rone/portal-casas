-- T-6169 (cobro por casa): la CLABE es de cada casa y solo la captura su colaborador (Property.ownerId), en la
-- pestaña «Tarifas y calendario». Va DESPUÉS de scripts/sql/spei-payments.sql. Se puede correr dos veces.
BEGIN;

-- Guarda: los cobros abiertos con una CLABE del esquema anterior (sin casa) quedarían sin nadie que los vea en el panel.
-- Si hay alguno, la migración se detiene: primero ciérralos (aprobar o rechazar) con la versión anterior.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'BankAccount' AND column_name = 'propertyId') THEN
    IF EXISTS (SELECT 1 FROM "PaymentOrder" o JOIN "BankAccount" a ON a."id" = o."bankAccountId"
               WHERE a."propertyId" IS NULL AND o."status" <> 'pagado') THEN
      RAISE EXCEPTION 'Hay cobros abiertos con una CLABE sin casa: ciérralos antes de esta migración.';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM "PaymentOrder" WHERE "status" <> 'pagado') THEN
    RAISE EXCEPTION 'Hay cobros abiertos con CLABEs del esquema anterior: ciérralos antes de esta migración.';
  END IF;
END $$;

ALTER TABLE "BankAccount" ADD COLUMN IF NOT EXISTS "propertyId" text REFERENCES "Property"("id") ON DELETE CASCADE;
ALTER TABLE "BankAccount" ADD COLUMN IF NOT EXISTS "createdById" text REFERENCES "User"("id") ON DELETE SET NULL;
-- La misma CLABE puede ir en varias casas del mismo colaborador.
ALTER TABLE "BankAccount" DROP CONSTRAINT IF EXISTS "BankAccount_clabe_key";
ALTER TABLE "BankAccount" DROP CONSTRAINT IF EXISTS "BankAccount_clabe_unique";
-- Las CLABEs del esquema anterior (sin casa) dejan de ofrecerse; los cobros que ya las usan las conservan.
UPDATE "BankAccount" SET "active" = false WHERE "propertyId" IS NULL AND "active";
-- Una sola cuenta vigente por casa.
CREATE UNIQUE INDEX IF NOT EXISTS "BankAccount_property_active_unique" ON "BankAccount" ("propertyId") WHERE "active";

COMMIT;

-- Verificación (esperado: 8 columnas; el índice; 0 filas en la última):
--   SELECT count(*) FROM information_schema.columns WHERE table_name = 'BankAccount';
--   SELECT indexdef FROM pg_indexes WHERE indexname = 'BankAccount_property_active_unique';
--   SELECT conname FROM pg_constraint WHERE conrelid = '"BankAccount"'::regclass AND contype = 'u';

-- Reversa (solo si no hay cuentas por casa en uso):
--   BEGIN;
--   DROP INDEX IF EXISTS "BankAccount_property_active_unique";
--   ALTER TABLE "BankAccount" DROP COLUMN IF EXISTS "createdById", DROP COLUMN IF EXISTS "propertyId";
--   ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_clabe_key" UNIQUE ("clabe");
--   COMMIT;
