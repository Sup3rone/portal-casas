-- T-6164 (roles, fase 2b): el vendedor pide fechas; el propietario o el administrador aprueba; aprobada = apartado 48 h.
-- Diseño y flujo: https://claude.ai/artifact/DW4Gqb1XMjLYq53nPTtHsX
-- Aplicar MANUALMENTE: primero en Respaldo, verificar, y después en main ANTES de desplegar el código
-- (Mi cuenta, Mis casas, la bandeja y el .ics de Airbnb leen "SellerRequest": sin la tabla, fallan).
-- No fue ejecutado por el agente. Aditivo y seguro de repetir: no modifica filas existentes.
-- Requiere seller-properties.sql (T-6160) y blockdate-hold.sql (T-5209) ya aplicados.

BEGIN;
CREATE TABLE IF NOT EXISTS "SellerRequest" (
  "id" text PRIMARY KEY,
  "partnerId" text NOT NULL REFERENCES "Partner"("id") ON DELETE CASCADE,
  "propertyId" text NOT NULL REFERENCES "Property"("id") ON DELETE CASCADE,
  "requestedById" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "startDate" date NOT NULL,
  "endDate" date NOT NULL,
  "guests" integer NOT NULL,
  "clientName" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "decidedById" text REFERENCES "User"("id") ON DELETE SET NULL,
  "decidedAt" timestamptz,
  "expiresAt" timestamptz,
  -- El BlockDate del apartado (sin FK: se borra al vencer, liberar o vender).
  "blockId" text,
  -- % de comisión del vendedor congelado al aprobar.
  "commissionPercent" numeric(5,2),
  -- La reserva creada al vender. Sin FK: su id se guarda antes de crearla (así una respuesta perdida no vende dos veces).
  "bookingId" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "SellerRequest_range_check" CHECK ("endDate" > "startDate"),
  CONSTRAINT "SellerRequest_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'sold', 'released', 'expired'))
);
CREATE INDEX IF NOT EXISTS "SellerRequest_property_status_idx" ON "SellerRequest" ("propertyId", "status");
CREATE INDEX IF NOT EXISTS "SellerRequest_requestedBy_idx" ON "SellerRequest" ("requestedById");
COMMIT;

-- Verificación (solo lectura):
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'SellerRequest' ORDER BY ordinal_position;  -- 16 filas
-- SELECT conname FROM pg_constraint WHERE conname LIKE 'SellerRequest_%';  -- range_check, status_check, pkey y 4 fkey (sin bookingId)

-- Rollback (desplegar ANTES el código anterior; borra las solicitudes, no los apartados ni las reservas):
-- DROP TABLE IF EXISTS "SellerRequest";
