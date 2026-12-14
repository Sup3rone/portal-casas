import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { managedProperty } from '@/lib/panel-server';
import { createCalendarBlock } from '@/lib/occupation-calendar';
import { panelError } from '@/lib/panel-response';
import { airbnbOwnerNotice } from '@/lib/airbnb-owner-notice';
import { rateLimitLocale } from '@/lib/rate-limit';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const manager = await requirePropertyManager();
    const { id } = await context.params;
    await managedProperty(id, manager);
    const range = await createCalendarBlock(id, await request.json(), manager);
    revalidatePath('/[locale]/panel', 'layout');
    revalidatePath('/[locale]/casas/[slug]', 'page');
    revalidatePath('/[locale]/admin/calendario', 'page');
    // El bloqueo ya quedó: un fallo al armar el aviso no lo deshace.
    const ownerNotice = await airbnbOwnerNotice(id, manager.id, range.startDate, range.endDate, rateLimitLocale(request.headers)).catch(() => null);
    return NextResponse.json({ success: true, ownerNotice }, { status: 201 });
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'validation', code: 'INVALID_JSON' }, { status: 400 });
    return panelError(error);
  }
}
