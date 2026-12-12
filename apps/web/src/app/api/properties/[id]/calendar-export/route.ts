// Sync Airbnb, fase A: enlace del calendario del portal para Airbnb — ver (GET), crear o cambiar (POST) y
// desactivar (DELETE). ADMIN o colaborador que gestiona la casa, igual que los calendarios externos.
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePropertyManager } from '@/lib/property-access';
import { calendarExportStatus, disableCalendarExport, enableCalendarExport } from '@/lib/calendar-export';
import { panelError } from '@/lib/panel-response';

const headers = { 'Cache-Control': 'no-store' };
type Context = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Context) {
  try { return NextResponse.json(await calendarExportStatus((await params).id, await requirePropertyManager()), { headers }); }
  catch (error) { return panelError(error); }
}

export async function POST(_req: NextRequest, { params }: Context) {
  try {
    const status = await enableCalendarExport((await params).id, await requirePropertyManager());
    revalidatePath('/[locale]/panel/propiedades/[id]', 'page');
    return NextResponse.json(status, { headers });
  } catch (error) { return panelError(error); }
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  try {
    const status = await disableCalendarExport((await params).id, await requirePropertyManager());
    revalidatePath('/[locale]/panel/propiedades/[id]', 'page');
    return NextResponse.json(status, { headers });
  } catch (error) { return panelError(error); }
}
