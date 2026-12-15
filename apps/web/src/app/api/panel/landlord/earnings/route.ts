// T-6169: descarga en Excel o PDF de las ganancias del mes del propietario (Dueño): solo sus casas; el ADMIN, todas.
import { NextRequest, NextResponse } from 'next/server';
import { isMonth } from '@/lib/monthly-report';
import { requireLandlord } from '@/lib/property-access';
import { landlordEarningsFilename, landlordEarningsPdf, landlordEarningsXlsx, loadLandlordEarnings } from '@/lib/landlord-earnings-service';
import { PDF_MIME } from '@/lib/pdf';
import { reportFormat } from '@/lib/report-format';
import { XLSX_MIME } from '@/lib/xlsx';
import { panelError } from '@/lib/panel-response';

export async function GET(req: NextRequest) {
  try {
    const landlord = await requireLandlord();
    const params = new URL(req.url).searchParams;
    const month = params.get('month');
    const locale = ['es', 'en', 'fr'].includes(params.get('locale') ?? '') ? params.get('locale')! : 'es';
    const format = reportFormat(params.get('format'));
    if (!isMonth(month) || month < '2000-01' || !format) return NextResponse.json({ error: 'validation' }, { status: 400 });
    const { current, airbnbFailed } = await loadLandlordEarnings(landlord, month, locale);
    const pdf = format === 'pdf';
    const file = pdf ? await landlordEarningsPdf(current, locale, airbnbFailed) : await landlordEarningsXlsx(current, locale, airbnbFailed);
    return new NextResponse(Buffer.from(file), { headers: {
      'Content-Type': pdf ? PDF_MIME : XLSX_MIME,
      'Content-Disposition': `attachment; filename="${landlordEarningsFilename(month, pdf ? 'pdf' : 'xlsx')}"`, 'Cache-Control': 'no-store',
    } });
  } catch (error) { return panelError(error); }
}
