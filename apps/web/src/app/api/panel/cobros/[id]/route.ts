// T-6169: decidir un cobro (solo el colaborador de la casa; si no, 404). Cuerpo: { action: 'approve' | 'reject' | 'relink', note? }.
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { PanelValidationError } from '@/lib/panel-validation';
import { approveOrder, rejectOrder, relinkOrder } from '@/lib/spei-payments';
import { noStore, paymentError } from '@/lib/spei-response';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requirePropertyManager();
    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { action?: unknown; note?: unknown } | null;
    const action = body?.action;
    const result = action === 'approve' ? await approveOrder(admin, id)
      : action === 'reject' ? await rejectOrder(admin, id, body?.note)
      : action === 'relink' ? await relinkOrder(admin, id) : null;
    if (!result) throw new PanelValidationError('validation');
    revalidatePath('/[locale]/panel/cobros', 'layout');
    return NextResponse.json(result, { headers: noStore });
  } catch (error) { return paymentError(error); }
}
