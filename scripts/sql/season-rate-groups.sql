-- T-6269 (V11 de la diseñadora): una tarifa de temporada puede tener varios rangos de fechas.
-- Cada rango sigue siendo una fila de "SeasonRate"; las filas de una misma tarifa comparten "groupId".
-- Las temporadas que ya existen quedan con "groupId" NULL = cada una es su propia tarifa con un rango: no se fusionan
-- por nombre, no cambian precios, fechas, prioridades ni IDs. Ninguna reserva confirmada cambia (sus importes están
-- congelados en "Booking"). Aplicar primero en Respaldo y ANTES de desplegar el código. Se puede correr dos veces.
BEGIN;

ALTER TABLE "SeasonRate" ADD COLUMN IF NOT EXISTS "groupId" text;
CREATE INDEX IF NOT EXISTS "SeasonRate_property_group_idx" ON "SeasonRate" ("propertyId", "groupId");

COMMIT;

-- Verificación (esperado: una fila con text; el índice; groupId NULL en todas las filas previas):
--   SELECT data_type FROM information_schema.columns WHERE table_name = 'SeasonRate' AND column_name = 'groupId';
--   SELECT indexdef FROM pg_indexes WHERE indexname = 'SeasonRate_property_group_idx';
--   SELECT count(*) FILTER (WHERE "groupId" IS NULL) AS sueltas, count(*) AS total FROM "SeasonRate";

-- Choques que ya existen (misma casa, misma prioridad, días en común). La pantalla nueva no deja crear más, pero no
-- toca los que ya están: si sale alguna fila, se resuelven a mano (cambiar prioridad o fechas), nunca en silencio.
--   SELECT a."propertyId", a."name", a."startDate", a."endDate", b."name", b."startDate", b."endDate", a."priority"
--   FROM "SeasonRate" a JOIN "SeasonRate" b ON a."propertyId" = b."propertyId" AND a."id" < b."id"
--     AND coalesce(a."groupId", a."id") <> coalesce(b."groupId", b."id")
--     AND a."priority" = b."priority" AND a."startDate" <= b."endDate" AND b."startDate" <= a."endDate";

-- Reversa (las tarifas con varios rangos quedan como filas sueltas con el mismo nombre; los precios no cambian):
--   BEGIN;
--   DROP INDEX IF EXISTS "SeasonRate_property_group_idx";
--   ALTER TABLE "SeasonRate" DROP COLUMN IF EXISTS "groupId";
--   COMMIT;
