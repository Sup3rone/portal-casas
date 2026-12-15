# Cobro por SPEI con validación del CEP de Banxico (T-6169)

Cada **colaborador** cobra **sus propias casas** (las que tiene como `Property.ownerId`): captura la CLABE de cada casa,
crea los cobros y le manda al cliente un enlace secreto. El ADMIN administra el sitio y no ve ni toca el dinero de casas
ajenas (si una casa es suya, él es su colaborador). El cliente transfiere, sube su comprobante con la
clave de rastreo y el portal confirma el pago con el **CEP de Banxico**. Todo con planes gratuitos.

## Flujo

0. **La casa → «Tarifas y calendario» → Cuenta para cobros por SPEI**: CLABE y titular (el banco sale de la CLABE y se
   valida el dígito de control). Solo la ve y la cambia el colaborador de la casa. Cambiarla desactiva la anterior: los
   cobros ya creados conservan su cuenta. «Quitar cuenta» = la casa ya no puede crear cobros.
1. **Panel → Cobros → Nuevo cobro**: la casa, el monto y la descripción; se paga a la cuenta vigente de esa casa. Se crea con folio (`AL` + 8
   caracteres) y estado `pendiente_pago`. Las casas sin cuenta aparecen abajo con su enlace para capturarla. El enlace (`/es/pago/<token>`) se muestra **una sola vez**: en la base solo
   queda la huella sha-256 del token. Si se pierde, «Generar enlace nuevo» en el detalle (el anterior deja de servir).
2. **El cliente** ve monto, banco, titular, CLABE y concepto (= folio), cada uno con «Copiar», y sube su comprobante
   (PDF, JPG o PNG, máx. **4 MB**: la función de Vercel no acepta cuerpos de más de ~4.5 MB), la clave de rastreo, su
   banco y la fecha. Estado → `verificando`.
3. **Verificación** (`lib/cep.ts` + `lib/spei-payments.ts`): se consulta a Banxico con fecha, clave, banco emisor,
   banco receptor (sale de la CLABE), cuenta y monto.
   - CEP encontrado, la cuenta destino es la CLABE de ese cobro y el monto es exacto → `pagado`; el
     XML y el PDF del CEP se guardan en Blob privado; correo al colaborador de la casa.
   - CEP aún no existe → sigue `verificando`. Reintentos: 1, 2, 5 y luego cada 10 min, hasta **24 h** → `revision_manual`.
   - El CEP no cuadra (cuenta o monto) o Banxico falla **3 veces seguidas** → `revision_manual`; correo al colaborador.
4. **El colaborador** en el detalle del cobro ve el comprobante, el CEP y la bitácora, y puede **aprobar** (→ `pagado`) o
   **rechazar** (→ vuelve a `pendiente_pago`, el comprobante se descarta y su clave queda libre; el cliente ve el motivo).
   Tope: 5 comprobantes por cobro; 10 subidas cada 15 min por IP.

## Reasignar una casa a otro colaborador

El dueño de los cobros es el `ownerId` **actual** de la casa. Si alguna vez se cambia por SQL, antes hay que **quitar la
cuenta de la casa** (`UPDATE "BankAccount" SET "active" = false WHERE "propertyId" = '<casa>' AND "active"`) y cerrar
sus cobros abiertos: si no, el colaborador nuevo vería los cobros del anterior y podría cobrar a su CLABE. La app no tiene
hoy ninguna pantalla que cambie el `ownerId`. El aviso por correo solo le llega al colaborador si sigue siendo ADMIN o
COLLABORATOR.

## Lo que Banxico NO dice

- Banxico solo responde «encontrado» o «no encontrado» con **todos** los datos. Un monto o una cuenta distintos se ven
  igual que un pago que todavía no aparece: terminan en revisión manual a las 24 h.
- Las transferencias **del mismo banco** (BBVA → BBVA) no pasan por SPEI y no tienen CEP: siempre revisión manual. La
  pantalla de pago lo avisa.
- El portal del CEP no tiene API oficial: es el mismo formulario que usa una persona (port de `cuenca-mx/cep-python`).
  Si Banxico lo cambia o pone captcha, las consultas fallan y los cobros pasan a revisión manual: nunca se da por
  pagado algo sin CEP.

## Despliegue

1. **SQL**, en Respaldo, verificar, y en main **antes** de desplegar, en este orden:
   1. `scripts/sql/spei-payments.sql` (las 4 tablas);
   2. `scripts/sql/spei-cobro-por-casa.sql` (la cuenta pasa a ser de cada casa; desactiva las CLABEs sin casa).
2. **Variables** (Vercel → Settings → Environment Variables):
   - `BLOB_PRIVATE_READ_WRITE_TOKEN`: ya existe (adjuntos de gastos). Sin ella no se reciben comprobantes.
   - `SPEI_CRON_SECRET`: clave aleatoria de 16+ caracteres (p. ej. `openssl rand -hex 24`).
   - `PUBLIC_SITE_URL`: ya existe; arma el enlace del correo.
3. **Cron cada 10 min** (gratis): en <https://cron-job.org>, un trabajo `GET https://<dominio>/api/cron/spei` cada
   10 minutos con la cabecera `Authorization: Bearer <SPEI_CRON_SECRET>`. Sin él, la verificación igual corre cada vez
   que el cliente tiene abierta la pantalla de estado y una vez al día con el cron de Vercel.
   No se usó GitHub Actions: cada 10 min son ~4,300 corridas al mes y en repos privados el plan gratis trae 2,000
   minutos.
4. **CLABEs**: cada colaborador, en cada casa → «Tarifas y calendario».

## Pruebas

`node scripts/test-spei-payments.cjs` (Banxico y Blob simulados): monto distinto, cuenta ajena, clave repetida, CEP no
encontrado y luego encontrado, 24 h, Banxico caído y límite de consultas, rechazar y volver a subir, aprobar, enlace
nuevo, tope de comprobantes, límite por IP, el cron con su secreto, y que cada colaborador solo ve, cobra y decide sus
casas (el ADMIN y otros colaboradores reciben 404), cambiar o quitar la cuenta y el correo al colaborador.
