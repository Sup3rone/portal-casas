// Sync Airbnb, fase A: GET /api/calendar/<token>.ics — el calendario del portal para que Airbnb lo importe.
// Público pero con token de 192 bits (como el .ics que da Airbnb). Sin datos del huésped (ver lib/calendar-export.ts).
// Un fallo de base responde 503, nunca un calendario vacío: Airbnb liberaría las fechas bloqueadas.
import { exportedCalendar, exportTokenFromFile } from '@/lib/calendar-export';

type Context = { params: Promise<{ file: string }> };
const base = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' };

export async function GET(_req: Request, { params }: Context) {
  const token = exportTokenFromFile((await params).file);
  if (!token) return new Response('Not found', { status: 404, headers: base });
  let body: string | null;
  try { body = await exportedCalendar(token); }
  catch (error) {
    console.error('calendar-export: no se pudo leer el calendario', error instanceof Error ? error.name : 'error');
    return new Response('Unavailable', { status: 503, headers: { ...base, 'Retry-After': '600' } });
  }
  if (body === null) return new Response('Not found', { status: 404, headers: base });
  return new Response(body, { headers: { ...base, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="calendario.ics"' } });
}
