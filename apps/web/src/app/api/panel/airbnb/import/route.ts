// T-5742: el dueño sube el CSV de «Cobros pendientes» de Airbnb (multipart, campo «file», máx. 1 MB).
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { importAirbnbCsv } from '@/lib/airbnb-income-service';
import { requireReportOwner } from '@/lib/monthly-report-service';
import { MAX_AIRBNB_CSV_BYTES } from '@/lib/airbnb-income';
import { panelError } from '@/lib/panel-response';
import { PanelValidationError } from '@/lib/panel-validation';

export async function POST(req: NextRequest) {
  try {
    // Sesión primero y tope por content-length: un anónimo no hace que el servidor lea un cuerpo grande.
    const owner = await requireReportOwner();
    if (Number(req.headers.get('content-length') ?? 0) > MAX_AIRBNB_CSV_BYTES + 64 * 1024) throw new PanelValidationError('airbnbCsvTooLarge');
    const form = await req.formData().catch(() => { throw new PanelValidationError('emptyAirbnbCsv'); });
    const result = await importAirbnbCsv(form.get('file'), owner);
    revalidatePath('/[locale]/panel/ingresos', 'page');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return panelError(error); }
}
