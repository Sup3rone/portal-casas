-- Sync Airbnb, fase A (docs/PROPUESTA-AIRBNB-SYNC.md): enlace .ics del calendario del portal para que Airbnb lo importe.
-- Aplicar MANUALMENTE: primero en Respaldo, verificar, y después en producción ANTES de desplegar el código
-- (sin la tabla, la ficha de la casa no puede mostrar el enlace y /api/calendar responde 503). No fue ejecutado por el agente.
-- Aditivo: una tabla nueva; no toca filas existentes.
BEGIN;
CREATE TABLE IF NOT EXISTS "CalendarExport" (
  "propertyId" text PRIMARY KEY REFERENCES "Property"("id") ON DELETE CASCADE,
  "token" text NOT NULL,
  "createdBy" text REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "lastFetchedAt" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "CalendarExport_token_unique" ON "CalendarExport" ("token");
COMMIT;

-- Verificación (solo lectura):
-- SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'CalendarExport' ORDER BY ordinal_position;
-- SELECT indexname FROM pg_indexes WHERE tablename = 'CalendarExport';
-- Tras activar el piloto: SELECT "propertyId", "createdAt", "lastFetchedAt" FROM "CalendarExport";  -- sin el token

-- Rollback (desplegar ANTES el código anterior y quitar el calendario importado en Airbnb):
-- BEGIN;
-- DROP TABLE IF EXISTS "CalendarExport";
-- COMMIT;
