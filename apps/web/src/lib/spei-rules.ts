// T-6169: reglas puras del cobro SPEI (sin BD ni red; también las usa la pantalla). El servidor vuelve a validar todo.
export const paymentFileTypes = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type PaymentFileType = typeof paymentFileTypes[number];
/** 4 MB y no 5: la función de Vercel no acepta cuerpos de más de ~4.5 MB. */
export const maxPaymentFileBytes = 4_000_000;
export const paymentFileAccept = paymentFileTypes.join(',');
export const MAX_UPLOADS = 5;
/** Plazo para que el CEP aparezca; después pasa a revisión manual. */
export const VERIFY_WINDOW_MS = 24 * 3_600_000;
/** Fallas seguidas de Banxico (caído, límite de consultas, formato raro) antes de pasar a revisión manual. */
export const MAX_BANXICO_ERRORS = 3;
/** Espera antes de cada intento: el CEP suele tardar minutos en existir. */
export function retryDelayMs(attempts: number) { return [0, 60_000, 120_000, 300_000][attempts] ?? 600_000; }

export class PaymentError extends Error {
  constructor(public code: 'INVALID_PAYMENT_FILE' | 'INVALID_PAYMENT_FILE_SIZE' | 'INVALID_PAYMENT_DATA' | 'DUPLICATE_TRACKING_KEY'
    | 'PAYMENT_NOT_OPEN' | 'TOO_MANY_UPLOADS' | 'ATTACHMENTS_DISABLED' | 'INVALID_AMOUNT' | 'INVALID_CLABE' | 'NO_ACCOUNT' | 'DUPLICATE_CLABE') { super(code); }
}

/** "1,234.50" o "1234.5" → 123450 centavos. Máximo 10 millones de pesos. */
export function parseAmount(value: unknown) {
  const clean = typeof value === 'string' ? value.replace(/[\s,$]/g, '') : typeof value === 'number' ? String(value) : '';
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(clean)) throw new PaymentError('INVALID_AMOUNT');
  const [whole, fraction = ''] = clean.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents <= 0 || cents > 1_000_000_000) throw new PaymentError('INVALID_AMOUNT');
  return cents;
}
export function formatCents(cents: number, locale = 'es') {
  return new Intl.NumberFormat(locale === 'es' ? 'es-MX' : locale, { style: 'currency', currency: 'MXN' }).format(cents / 100);
}

/** Clave de rastreo SPEI: hasta 30 caracteres alfanuméricos (se guarda en mayúsculas). */
export function trackingKey(value: unknown) {
  const key = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z0-9]{1,30}$/.test(key) ? key : null;
}

/** El tipo real del archivo por sus primeros bytes (no se confía en el que declara el navegador). */
export function sniffPaymentFile(bytes: Uint8Array): PaymentFileType | null {
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => bytes[i] === byte)) return 'image/png';
  return null;
}
export const paymentFileExtension: Record<PaymentFileType, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
