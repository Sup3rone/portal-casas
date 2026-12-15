// T-6169 (cobro por casa): la CLABE de una casa. Solo su colaborador (Property.ownerId); a cualquier otro, 404.
// PUT { clabe, holder } la guarda (la anterior queda desactivada); DELETE la quita (la casa deja de poder cobrar).
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { removePropertyAccount, setPropertyAccount } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';

type Context = { params: Promise<{ propertyId: string }> };
function refresh(propertyId: string) {
  revalidatePath(`/[locale]/panel/propiedades/${propertyId}`, 'page');
  revalidatePath('/[locale]/panel/cobros', 'page');
}

export async function PUT(request: Request, context: Context) {
  try {
    const actor = await requirePropertyManager(), { propertyId } = await context.params;
    const account = await setPropertyAccount(actor, propertyId, await request.json().catch(() => null));
    refresh(propertyId);
    return NextResponse.json(account, { headers: noStore });
  } catch (error) { return paymentError(error); }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const actor = await requirePropertyManager(), { propertyId } = await context.params;
    await removePropertyAccount(actor, propertyId);
    refresh(propertyId);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) { return paymentError(error); }
}
