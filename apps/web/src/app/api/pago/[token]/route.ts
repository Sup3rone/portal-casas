// T-6169: estado del cobro para la pantalla del cliente (la consulta además dispara la verificación con Banxico si toca).
import { NextResponse } from 'next/server';
import { publicOrder } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const order = await publicOrder((await context.params).token);
    if (!order) return NextResponse.json({ error: 'notFound' }, { status: 404, headers: noStore });
    return NextResponse.json({ status: order.status, uploadsLeft: order.uploadsLeft, rejected: order.rejected }, { headers: noStore });
  } catch (error) { return paymentError(error); }
}
