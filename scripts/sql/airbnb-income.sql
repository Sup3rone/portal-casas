-- T-5742 — «Ingresos Airbnb»: importador del CSV de cobros pendientes (solo el dueño, COLLABORATOR).
-- Aplica una persona: 1) rama Neon de ensayo, verificación de abajo; 2) producción, ANTES del deploy.
-- Todo es aditivo (3 tablas nuevas); no toca filas existentes. Del huésped solo el nombre: el teléfono no se guarda.
BEGIN;

CREATE TABLE IF NOT EXISTS "AirbnbImport" (
  "id" text PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "filename" text NOT NULL,
  "contentHash" text NOT NULL,
  "rowCount" integer NOT NULL,
  "total" numeric(12,2) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "AirbnbImport_owner_hash_unique" ON "AirbnbImport" ("ownerId", "contentHash");

CREATE TABLE IF NOT EXISTS "AirbnbListingMap" (
  "id" text PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "listingName" text NOT NULL,
  "propertyId" text REFERENCES "Property"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "AirbnbListingMap_owner_listing_unique" ON "AirbnbListingMap" ("ownerId", "listingName");

CREATE TABLE IF NOT EXISTS "AirbnbTransaction" (
  "id" text PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "importId" text NOT NULL REFERENCES "AirbnbImport"("id") ON DELETE CASCADE,
  "rowKey" text NOT NULL,
  "payoutDate" date NOT NULL,
  "kind" text NOT NULL CONSTRAINT "AirbnbTransaction_kind_check"
    CHECK ("kind" IN ('reservation', 'host_tax', 'vat_withholding', 'isr_withholding', 'other')),
  "typeLabel" text NOT NULL,
  "confirmationCode" text,
  "reservationStatus" text,
  "bookedDate" date,
  "startDate" date,
  "endDate" date,
  "nights" integer,
  "guestName" text,
  "listingName" text,
  "currency" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "serviceFee" numeric(12,2),
  "cleaningFee" numeric(12,2),
  "grossEarnings" numeric(12,2),
  "airbnbTaxes" numeric(12,2),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "AirbnbTransaction_owner_rowKey_unique" ON "AirbnbTransaction" ("ownerId", "rowKey");
CREATE INDEX IF NOT EXISTS "AirbnbTransaction_owner_payout_idx" ON "AirbnbTransaction" ("ownerId", "payoutDate");

COMMIT;

-- Verificación (solo lectura): 3 tablas, 0 filas al aplicar.
-- SELECT table_name FROM information_schema.tables WHERE table_name IN ('AirbnbImport', 'AirbnbListingMap', 'AirbnbTransaction');
-- SELECT (SELECT count(*) FROM "AirbnbImport") AS imports, (SELECT count(*) FROM "AirbnbTransaction") AS rows;

-- Reversa (borra lo importado; el CSV se puede volver a subir):
-- BEGIN;
-- DROP TABLE IF EXISTS "AirbnbTransaction";
-- DROP TABLE IF EXISTS "AirbnbListingMap";
-- DROP TABLE IF EXISTS "AirbnbImport";
-- COMMIT;
