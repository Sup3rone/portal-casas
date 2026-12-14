-- T-6128 fase 1: rol OWNER (propietario), propietario por casa y vendedor (referidor que puede pedir fechas).
-- Diseño: https://claude.ai/artifact/CR7vk5veGBQtmHyF2w1hkt (opción A, aprobada 13-dic-2026).
-- Aplicar MANUALMENTE: primero en Respaldo, verificar, y después en main ANTES de desplegar el código
-- (el panel lee "Property"."landlordId" y "Partner"."canRequestDates": sin ellas, Mis propiedades y Referidores fallan).
-- No fue ejecutado por el agente. Aditivo y seguro de repetir: no modifica filas existentes.

-- 1) Valor nuevo del tipo de rol. Va FUERA de BEGIN/COMMIT: el valor nuevo no puede usarse en la misma transacción
--    que lo crea (mismo criterio que user-role-designer.sql). No cambia el rol de nadie.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'OWNER';

BEGIN;
-- 2) Propietario de cada casa. "ownerId" sigue siendo el ADMINISTRADOR de rentas (todo el panel filtra por él).
--    Al borrar la cuenta del propietario, la casa queda sin propietario (no se borra ni cambia de administrador).
ALTER TABLE "Property" ADD COLUMN IF NOT EXISTS "landlordId" text REFERENCES "User"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "Property_landlordId_idx" ON "Property" ("landlordId");

-- 3) Vendedor: un referidor (Partner) con permiso de pedir fechas. Todos empiezan sin permiso.
ALTER TABLE "Partner" ADD COLUMN IF NOT EXISTS "canRequestDates" boolean NOT NULL DEFAULT false;

-- 4) Bitácora de Usuarios: acción nueva al asignar casas a un propietario. Se BORRA y se vuelve a crear
--    (nunca «si no existe»: editar un SQL ya aplicado no cambia la base; lección de T-6127).
ALTER TABLE "AdminUserAudit" DROP CONSTRAINT IF EXISTS "AdminUserAudit_action_check";
ALTER TABLE "AdminUserAudit" ADD CONSTRAINT "AdminUserAudit_action_check"
  CHECK ("action" IN ('ROLE_CHANGE', 'PASSWORD_RESET', 'PUBLICATION_PERMISSION', 'REFERRAL_PERMISSION', 'LANDLORD_PROPERTIES'));
COMMIT;

-- Verificación (solo lectura):
-- SELECT unnest(enum_range(NULL::"UserRole"));                                   -- incluye OWNER
-- SELECT column_name FROM information_schema.columns
--   WHERE (table_name, column_name) IN (('Property', 'landlordId'), ('Partner', 'canRequestDates'));   -- 2 filas
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'AdminUserAudit_action_check';  -- incluye LANDLORD_PROPERTIES
-- SELECT count(*) FROM "Property" WHERE "landlordId" IS NOT NULL;                  -- 0 hasta asignar desde Usuarios

-- Rollback (desplegar ANTES el código anterior). El valor OWNER del tipo no se puede quitar en PostgreSQL:
-- primero pasar a CLIENT a quien lo tenga; sin el código nuevo, nadie puede asignarlo.
-- BEGIN;
-- UPDATE "User" SET "role" = 'CLIENT' WHERE "role"::text = 'OWNER';
-- (La regla de la bitácora se deja como está: aceptar una acción de más no estorba y conserva el historial.)
-- ALTER TABLE "Partner" DROP COLUMN IF EXISTS "canRequestDates";
-- DROP INDEX IF EXISTS "Property_landlordId_idx";
-- ALTER TABLE "Property" DROP COLUMN IF EXISTS "landlordId";
-- COMMIT;
