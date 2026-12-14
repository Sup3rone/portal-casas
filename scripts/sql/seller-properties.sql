-- T-6160 (roles, fase 2a): casas de las que un vendedor puede pedir fechas; las marca el propietario.
-- Diseño: https://claude.ai/artifact/CR7vk5veGBQtmHyF2w1hkt
-- Aplicar MANUALMENTE: primero en Respaldo, verificar, y después en main ANTES de desplegar el código
-- (Mis casas y Mi cuenta leen "PartnerProperty": sin la tabla, fallan).
-- No fue ejecutado por el agente. Aditivo y seguro de repetir: no modifica filas existentes.
-- Requiere owner-landlord.sql (T-6128) ya aplicado.

BEGIN;
CREATE TABLE IF NOT EXISTS "PartnerProperty" (
  "partnerId" text NOT NULL REFERENCES "Partner"("id") ON DELETE CASCADE,
  "propertyId" text NOT NULL REFERENCES "Property"("id") ON DELETE CASCADE,
  -- Quién la marcó. La fila solo vale mientras esa persona siga siendo el propietario de la casa (o ADMIN).
  "assignedById" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("partnerId", "propertyId")
);
CREATE INDEX IF NOT EXISTS "PartnerProperty_propertyId_idx" ON "PartnerProperty" ("propertyId");
COMMIT;

-- Verificación (solo lectura):
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'PartnerProperty' ORDER BY ordinal_position;  -- 4 filas
-- SELECT count(*) FROM "PartnerProperty";  -- 0 hasta que un propietario asigne

-- Rollback (desplegar ANTES el código anterior):
-- DROP TABLE IF EXISTS "PartnerProperty";
