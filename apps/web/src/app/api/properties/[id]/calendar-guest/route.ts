// Sync Airbnb, fase C: PATCH /api/properties/[id]/calendar-guest — «Anotar quién rentó» desde la tarjeta del
// calendario. Body `{ bookingId | blockId, name }` (name vacío lo quita). ADMIN o colaborador que gestiona la casa.
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { setCalendarGuestName } from '@/lib/occupation-calendar';
import { panelError } from '@/lib/panel-response';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Context) {
  try {
    const manager = await requirePropertyManager();
    const result = await setCalendarGuestName((await params).id, await req.json().catch(() => null), manager);
    revalidatePath('/[locale]/panel', 'layout');
    revalidatePath('/[locale]/admin/calendario', 'page');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return panelError(error); }
}
