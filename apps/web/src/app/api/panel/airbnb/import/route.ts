// T-5742: el dueño sube el CSV de «Cobros pendientes» de Airbnb (multipart, campo «file», máx. 1 MB).
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { importAirbnbCsv } from '@/lib/airbnb-income-service';
import { panelError } from '@/lib/panel-response';
import { PanelValidationError } from '@/lib/panel-validation';

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData().catch(() => { throw new PanelValidationError('emptyAirbnbCsv'); });
    const result = await importAirbnbCsv(form.get('file'));
    revalidatePath('/[locale]/panel/ingresos', 'page');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return panelError(error); }
}
