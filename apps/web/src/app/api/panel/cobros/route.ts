// T-6169: crear un cobro de una casa propia (su colaborador). Devuelve el enlace secreto una sola vez.
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { createOrder } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';

export async function POST(request: Request) {
  try {
    const admin = await requirePropertyManager();
    const result = await createOrder(admin, await request.json().catch(() => null));
    revalidatePath('/[locale]/panel/cobros', 'page');
    return NextResponse.json(result, { status: 201, headers: noStore });
  } catch (error) { return paymentError(error); }
}
