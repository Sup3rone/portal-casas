// T-6169: ver el comprobante o el CEP (solo el colaborador de la casa; si no, 404). ?proof=<id>&f=proof|cep-pdf|cep-xml. Se sirve el archivo, nunca su URL.
import { requirePropertyManager } from '@/lib/property-access';
import { readPaymentFile } from '@/lib/spei-payments';
import { contentDisposition } from '@/lib/expense-attachment-rules';
import { paymentError } from '@/lib/spei-response';
import { PanelValidationError } from '@/lib/panel-validation';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePropertyManager();
    const url = new URL(request.url), which = url.searchParams.get('f');
    if (which !== 'proof' && which !== 'cep-pdf' && which !== 'cep-xml') throw new PanelValidationError('validation');
    const file = await readPaymentFile(actor, (await context.params).id, url.searchParams.get('proof') ?? '', which);
    return new Response(file.stream, { headers: {
      'Content-Type': file.contentType, 'Content-Disposition': contentDisposition(file.fileName),
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    } });
  } catch (error) { return paymentError(error); }
}
