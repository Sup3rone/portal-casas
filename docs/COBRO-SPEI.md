# Cobro por SPEI con validación del CEP de Banxico (T-6169)

El ADMIN crea un cobro y le manda al cliente un enlace secreto. El cliente transfiere, sube su comprobante con la
clave de rastreo y el portal confirma el pago con el **CEP de Banxico**. Todo con planes gratuitos.

## Flujo

1. **Panel → Cobros → Nuevo cobro**: monto, descripción y la CLABE donde se paga. Se crea con folio (`AL` + 8
   caracteres) y estado `pendiente_pago`. El enlace (`/es/pago/<token>`) se muestra **una sola vez**: en la base solo
   queda la huella sha-256 del token. Si se pierde, «Generar enlace nuevo» en el detalle (el anterior deja de servir).
2. **El cliente** ve monto, banco, titular, CLABE y concepto (= folio), cada uno con «Copiar», y sube su comprobante
   (PDF, JPG o PNG, máx. **4 MB**: la función de Vercel no acepta cuerpos de más de ~4.5 MB), la clave de rastreo, su
   banco y la fecha. Estado → `verificando`.
3. **Verificación** (`lib/cep.ts` + `lib/spei-payments.ts`): se consulta a Banxico con fecha, clave, banco emisor,
   banco receptor (sale de la CLABE), cuenta y monto.
   - CEP encontrado, la cuenta destino es la del cobro (y una de nuestras CLABEs) y el monto es exacto → `pagado`; el
     XML y el PDF del CEP se guardan en Blob privado; correo a los ADMIN.
   - CEP aún no existe → sigue `verificando`. Reintentos: 1, 2, 5 y luego cada 10 min, hasta **24 h** → `revision_manual`.
   - El CEP no cuadra (cuenta o monto) o Banxico falla **3 veces seguidas** → `revision_manual`; correo a los ADMIN.
4. **El ADMIN** en el detalle del cobro ve el comprobante, el CEP y la bitácora, y puede **aprobar** (→ `pagado`) o
   **rechazar** (→ vuelve a `pendiente_pago`, el comprobante se descarta y su clave queda libre; el cliente ve el motivo).
   Tope: 5 comprobantes por cobro; 10 subidas cada 15 min por IP.

## Lo que Banxico NO dice

- Banxico solo responde «encontrado» o «no encontrado» con **todos** los datos. Un monto o una cuenta distintos se ven
  igual que un pago que todavía no aparece: terminan en revisión manual a las 24 h.
- Las transferencias **del mismo banco** (BBVA → BBVA) no pasan por SPEI y no tienen CEP: siempre revisión manual. La
  pantalla de pago lo avisa.
- El portal del CEP no tiene API oficial: es el mismo formulario que usa una persona (port de `cuenca-mx/cep-python`).
  Si Banxico lo cambia o pone captcha, las consultas fallan y los cobros pasan a revisión manual: nunca se da por
  pagado algo sin CEP.

## Despliegue

1. **SQL**: aplicar `scripts/sql/spei-payments.sql` en Respaldo, verificar, y en main **antes** de desplegar.
2. **Variables** (Vercel → Settings → Environment Variables):
   - `BLOB_PRIVATE_READ_WRITE_TOKEN`: ya existe (adjuntos de gastos). Sin ella no se reciben comprobantes.
   - `SPEI_CRON_SECRET`: clave aleatoria de 16+ caracteres (p. ej. `openssl rand -hex 24`).
   - `PUBLIC_SITE_URL`: ya existe; arma el enlace del correo.
3. **Cron cada 10 min** (gratis): en <https://cron-job.org>, un trabajo `GET https://<dominio>/api/cron/spei` cada
   10 minutos con la cabecera `Authorization: Bearer <SPEI_CRON_SECRET>`. Sin él, la verificación igual corre cada vez
   que el cliente tiene abierta la pantalla de estado y una vez al día con el cron de Vercel.
   No se usó GitHub Actions: cada 10 min son ~4,300 corridas al mes y en repos privados el plan gratis trae 2,000
   minutos.
4. **CLABEs**: Panel → Cobros → Mis CLABEs. El banco sale solo de la CLABE (se valida el dígito de control).

## Pruebas

`node scripts/test-spei-payments.cjs` (Banxico y Blob simulados): monto distinto, cuenta ajena, clave repetida, CEP no
encontrado y luego encontrado, 24 h, Banxico caído y límite de consultas, rechazar y volver a subir, aprobar, enlace
nuevo, tope de comprobantes, límite por IP, archivos solo para ADMIN y el cron con su secreto.
