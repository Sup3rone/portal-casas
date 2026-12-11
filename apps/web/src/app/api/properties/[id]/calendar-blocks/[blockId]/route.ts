// Quitar un bloqueo hecho en el calendario (BlockDate). Antes solo se podían quitar los «host-block» de Booking:
// un bloqueo guardado desde el propio calendario no tenía forma de eliminarse.
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { deleteCalendarBlock } from '@/lib/occupation-calendar';
import { panelError } from '@/lib/panel-response';

export async function DELETE(_request: Request, context: { params: Promise<{ id: string; blockId: string }> }) {
  try {
    const manager = await requirePropertyManager();
    const { id, blockId } = await context.params;
    await deleteCalendarBlock(id, blockId, manager);
    revalidatePath('/[locale]/panel', 'layout');
    revalidatePath('/[locale]/casas/[slug]', 'page');
    revalidatePath('/[locale]/admin/calendario', 'page');
    return NextResponse.json({ success: true });
  } catch (error) {
    return panelError(error);
  }
}
