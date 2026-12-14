-- T-5677 (Airbnb F2): tipo de evento iCal (reserva / bloqueo / limpieza deducida) y código de confirmación en "Booking".
-- Aplicar MANUALMENTE: primero en la base de ensayo, verificar, y después en producción ANTES de desplegar el
-- código (el sync escribe estas columnas: sin ellas, sincronizar falla). No fue ejecutado por el agente.
-- Aditivo: dos columnas NULL y un CHECK; no modifica filas. Las filas iCal existentes quedan sin clasificar
-- (NULL = se tratan como hoy) hasta el siguiente sync, que las rellena por UID.
--
-- T-6127: la PRIMERA versión de este archivo creó el CHECK sin 'cleaning'. Luego se le agregó 'cleaning' aquí mismo,
-- pero el bloque era «si no existe, créalo»: en una base que ya lo tenía, volver a correrlo NO lo cambiaba, y el sync
-- falló en producción del 3 al 13-dic-2026 (Booking_icalKind_check rechazaba 'cleaning'). Ahora el CHECK se borra y se
-- vuelve a crear siempre: correr este archivo deja la base al día. Seguro de repetir (no modifica filas; solo falla si
-- alguna fila tuviera un tipo fuera de la lista, y el código nunca escribe otro).
-- Lección: editar un SQL ya aplicado no cambia la base; para cambiar un CHECK hay que borrarlo y crearlo.
BEGIN;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "icalKind" text;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "confirmationCode" text;
ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_icalKind_check";
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_icalKind_check" CHECK ("icalKind" IS NULL OR "icalKind" IN ('reservation', 'block', 'cleaning'));
COMMIT;

-- Verificación (solo lectura): dos columnas, y la definición del CHECK debe incluir 'cleaning'.
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'Booking' AND column_name IN ('icalKind', 'confirmationCode');
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'Booking_icalKind_check';
-- Tras el primer sync: SELECT "icalKind", count(*) FROM "Booking" WHERE "icalFeedId" IS NOT NULL GROUP BY 1;

-- Rollback (desplegar ANTES el código anterior; borra solo lo que añade este archivo):
-- BEGIN;
-- ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_icalKind_check";
-- ALTER TABLE "Booking" DROP COLUMN IF EXISTS "confirmationCode";
-- ALTER TABLE "Booking" DROP COLUMN IF EXISTS "icalKind";
-- COMMIT;
