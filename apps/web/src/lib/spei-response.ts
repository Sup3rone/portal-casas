import 'server-only';
// T-6169: respuestas de las rutas del cobro SPEI.
import { NextResponse } from 'next/server';
import { PaymentError } from './spei-rules';
import { panelError } from './panel-response';

export const noStore = { 'Cache-Control': 'no-store' };
const status: Record<PaymentError['code'], number> = {
  INVALID_PAYMENT_FILE: 400, INVALID_PAYMENT_FILE_SIZE: 400, INVALID_PAYMENT_DATA: 400, INVALID_AMOUNT: 400, INVALID_CLABE: 400,
  NO_ACCOUNT: 400, DUPLICATE_CLABE: 409, DUPLICATE_TRACKING_KEY: 409, PAYMENT_NOT_OPEN: 409, TOO_MANY_UPLOADS: 429, ATTACHMENTS_DISABLED: 503,
};
export function paymentError(error: unknown) {
  if (error instanceof PaymentError) return NextResponse.json({ error: error.code, code: error.code }, { status: status[error.code], headers: noStore });
  return panelError(error);
}
