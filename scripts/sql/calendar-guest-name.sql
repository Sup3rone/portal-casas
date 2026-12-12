-- Sync Airbnb, fase C (docs/PROPUESTA-AIRBNB-SYNC.md): «Anotar quién rentó» en el calendario del panel.
-- Aplicar MANUALMENTE: primero en Respaldo, verificar, y después en producción ANTES de desplegar el código
-- (las lecturas de Booking y BlockDate piden estas columnas: sin ellas, el calendario y las reservas fallan).
-- No fue ejecutado por el agente. Aditivo: cuatro columnas NULL y dos CHECK; no modifica filas.
BEGIN;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "guestName" text;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "guestNameSource" text;
ALTER TABLE "BlockDate" ADD COLUMN IF NOT EXISTS "guestName" text;
ALTER TABLE "BlockDate" ADD COLUMN IF NOT EXISTS "guestNameSource" text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Booking_guestNameSource_check') THEN
    ALTER TABLE "Booking" ADD CONSTRAINT "Booking_guestNameSource_check" CHECK ("guestNameSource" IS NULL OR "guestNameSource" IN ('manual', 'csv', 'email'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'BlockDate_guestNameSource_check') THEN
    ALTER TABLE "BlockDate" ADD CONSTRAINT "BlockDate_guestNameSource_check" CHECK ("guestNameSource" IS NULL OR "guestNameSource" IN ('manual', 'csv', 'email'));
  END IF;
END $$;
COMMIT;

-- Verificación (solo lectura):
-- SELECT table_name, column_name FROM information_schema.columns WHERE table_name IN ('Booking', 'BlockDate') AND column_name IN ('guestName', 'guestNameSource') ORDER BY 1, 2;
-- SELECT conname FROM pg_constraint WHERE conname IN ('Booking_guestNameSource_check', 'BlockDate_guestNameSource_check');

-- Rollback (desplegar ANTES el código anterior; borra los nombres anotados):
-- BEGIN;
-- ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_guestNameSource_check";
-- ALTER TABLE "BlockDate" DROP CONSTRAINT IF EXISTS "BlockDate_guestNameSource_check";
-- ALTER TABLE "Booking" DROP COLUMN IF EXISTS "guestNameSource";
-- ALTER TABLE "Booking" DROP COLUMN IF EXISTS "guestName";
-- ALTER TABLE "BlockDate" DROP COLUMN IF EXISTS "guestNameSource";
-- ALTER TABLE "BlockDate" DROP COLUMN IF EXISTS "guestName";
-- COMMIT;
