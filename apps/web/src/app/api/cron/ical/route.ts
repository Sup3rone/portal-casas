// T-5676: sincroniza SOLO los calendarios iCal. Lo llama GitHub Actions cada 3 h (.github/workflows/ical-sync.yml),
// porque Vercel Hobby solo permite un cron diario y /api/cron/daily además envía avisos de gastos y el reporte
// mensual (llamarlo más seguido repetiría esos correos). Mismo CRON_SECRET que los cron de Vercel.
// Sync Airbnb, fase B: GitHub programado corre 1-3 veces al día (medido el 11-dic), así que un cron externo la llama
// cada 30 min con ICAL_CRON_SECRET, que solo abre esta ruta (ver lib/cron-auth.ts y docs/DIAGNOSTICO-ICAL-SYNC.md).
// Simulación manual:
//   curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/ical
import { NextRequest, NextResponse } from 'next/server';
import { icalCronAuthorized } from '@/lib/cron-auth';
import { syncAllFeeds } from '@/lib/ical-sync-runner';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!icalCronAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const { results, ...summary } = await syncAllFeeds();
    const failed = results.filter(r => r.status === 'failed').map(r => ({ feedId: r.feedId, error: r.error }));
    if (summary.failedFeeds) console.error(`Cron iCal: ${summary.failedFeeds} de ${summary.feeds} calendario(s) sin leer.`);
    // Si NINGÚN calendario se pudo leer, 502: el workflow falla y GitHub avisa por correo.
    const allFailed = summary.feeds > 0 && summary.failedFeeds === summary.feeds;
    return NextResponse.json({ ...summary, failed }, { status: allFailed ? 502 : 200, headers });
  } catch (error) {
    console.error('Cron iCal: la sincronización falló.', error);
    return NextResponse.json({ error: 'error' }, { status: 500, headers });
  }
}
