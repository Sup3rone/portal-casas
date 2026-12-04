// T-5742: el dueño asigna a qué casa suya corresponde un anuncio de Airbnb.
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { setListingProperty } from '@/lib/airbnb-income-service';
import { panelError } from '@/lib/panel-response';

export async function PATCH(req: NextRequest) {
  try {
    const result = await setListingProperty(await req.json().catch(() => null));
    revalidatePath('/[locale]/panel/ingresos', 'page');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return panelError(error); }
}
