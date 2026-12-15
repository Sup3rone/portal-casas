// T-6169: el cliente sube su comprobante (multipart: file, trackingKey, senderBank, transferDate).
import { NextResponse } from 'next/server';
import { uploadProof } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';
import { consumeRateLimit, rateLimitLocale, rateLimitResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const wait = consumeRateLimit('payment', request.headers);
  if (wait) return rateLimitResponse(wait, rateLimitLocale(request.headers));
  try {
    const form = await request.formData().catch(() => null);
    return NextResponse.json(await uploadProof((await context.params).token, form), { headers: noStore });
  } catch (error) { return paymentError(error); }
}
