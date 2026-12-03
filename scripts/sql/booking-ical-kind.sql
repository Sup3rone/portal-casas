-- T-5677 (Airbnb F2): tipo de evento iCal (reserva / bloqueo / limpieza deducida) y código de confirmación en "Booking".
-- Aplicar MANUALMENTE: primero en la base de ensayo, verificar, y después en producción ANTES de desplegar el
-- código (el sync escribe estas columnas: sin ellas, sincronizar falla). No fue ejecutado por el agente.
-- Aditivo: dos columnas NULL y un CHECK; no modifica filas. Las filas iCal existentes quedan sin clasificar
-- (NULL = se tratan como hoy) hasta el siguiente sync, que las rellena por UID.
BEGIN;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "icalKind" text;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "confirmationCode" text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Booking_icalKind_check') THEN
    ALTER TABLE "Booking" ADD CONSTRAINT "Booking_icalKind_check" CHECK ("icalKind" IS NULL OR "icalKind" IN ('reservation', 'block', 'cleaning'));
  END IF;
END $$;
COMMIT;

-- Verificación (solo lectura):
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'Booking' AND column_name IN ('icalKind', 'confirmationCode');
-- SELECT conname FROM pg_constraint WHERE conname = 'Booking_icalKind_check';
-- Tras el primer sync: SELECT "icalKind", count(*) FROM "Booking" WHERE "icalFeedId" IS NOT NULL GROUP BY 1;

-- Rollback (desplegar ANTES el código anterior; borra solo lo que añade este archivo):
-- BEGIN;
-- ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_icalKind_check";
-- ALTER TABLE "Booking" DROP COLUMN IF EXISTS "confirmationCode";
-- ALTER TABLE "Booking" DROP COLUMN IF EXISTS "icalKind";
-- COMMIT;
