// T-6169: reintentos de la verificación SPEI. Vercel Hobby solo permite un cron al día, así que un cron EXTERNO gratis
// (cron-job.org) llama esta ruta cada 10 min con SPEI_CRON_SECRET, que solo abre esta ruta (también acepta CRON_SECRET).
// Simulación manual:
//   curl -H "Authorization: Bearer $SPEI_CRON_SECRET" http://localhost:3000/api/cron/spei
import { NextRequest, NextResponse } from 'next/server';
import { speiCronAuthorized } from '@/lib/cron-auth';
import { verifyPendingPayments } from '@/lib/spei-payments';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!speiCronAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await verifyPendingPayments(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Cron SPEI: la verificación falló.', error);
    return NextResponse.json({ error: 'error' }, { status: 500 });
  }
}
