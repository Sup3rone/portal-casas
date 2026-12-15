// T-6169: activar o desactivar una CLABE (solo ADMIN). Desactivada = no se ofrece en cobros nuevos.
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/property-access';
import { PanelValidationError } from '@/lib/panel-validation';
import { setAccountActive } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const body = await request.json().catch(() => null) as { active?: unknown } | null;
    if (typeof body?.active !== 'boolean') throw new PanelValidationError('validation');
    await setAccountActive((await context.params).id, body.active);
    revalidatePath('/[locale]/panel/cobros', 'page');
    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (error) { return paymentError(error); }
}
