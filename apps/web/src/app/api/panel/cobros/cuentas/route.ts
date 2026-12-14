// T-6169: dar de alta una CLABE (solo ADMIN).
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/property-access';
import { createAccount } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';

export async function POST(request: Request) {
  try {
    await requireAdmin();
    const result = await createAccount(await request.json().catch(() => null));
    revalidatePath('/[locale]/panel/cobros', 'page');
    return NextResponse.json(result, { status: 201, headers: noStore });
  } catch (error) { return paymentError(error); }
}
