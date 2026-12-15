// T-6164: un paso sobre una solicitud de fechas. Cuerpo: { action }.
// - 'approve' | 'reject': propietario de la casa, quien la administra o ADMIN (requireRequestDecider + SQL).
// - 'sold' | 'release': solo el vendedor que la pidió (sesión).
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { AccessError } from '@/lib/property-access';
import { PanelValidationError } from '@/lib/panel-validation';
import { decideSellerRequest, releaseSellerRequest, requireRequestDecider, sellSellerRequest } from '@/lib/seller-requests';
import { noStore, requestError, revalidateRequestPages } from '@/lib/seller-request-response';
import { airbnbNoticeLinks } from '@/lib/airbnb-owner-notice';
import { rateLimitLocale } from '@/lib/rate-limit';

type Context = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => null) as { action?: unknown } | null;
    const action = body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 ? body.action : undefined;
    if (typeof id !== 'string' || !id || id.length > 200 || !['approve', 'reject', 'sold', 'release'].includes(action as string)) throw new PanelValidationError('validation');
    let result;
    if (action === 'approve' || action === 'reject') {
      const actor = await requireRequestDecider(), decided = await decideSellerRequest(actor, id, action === 'approve');
      // Aprobada = BlockDate que Airbnb ve en ~3 h: enlace al calendario de Airbnb y, si no aprobó la administradora,
      // el wa.me a la empresa. El apartado ya quedó; un fallo aquí no lo deshace.
      result = decided.status === 'approved'
        ? { status: decided.status, ...await airbnbNoticeLinks(decided.propertyId, actor.id, decided.start, decided.end, rateLimitLocale(req.headers)).catch(() => ({ airbnbCalendar: null, ownerNotice: null })) }
        : decided;
    }
    else {
      const userId = (await auth())?.user?.id;
      if (!userId) throw new AccessError(401);
      result = action === 'sold' ? await sellSellerRequest(userId, id) : await releaseSellerRequest(userId, id);
    }
    revalidateRequestPages();
    return NextResponse.json(result, { headers: noStore });
  } catch (error) { return requestError(error); }
}
