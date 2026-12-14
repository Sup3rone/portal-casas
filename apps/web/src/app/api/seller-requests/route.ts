// T-6164: el vendedor (cuenta ligada a un referidor con casas asignadas) pide fechas.
// Cuerpo: { propertyId, start, end, guests, clientName }. El SQL revalida asignación, permiso y que esté libre.
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { AccessError } from '@/lib/property-access';
import { createSellerRequest, requestInput } from '@/lib/seller-requests';
import { noStore, requestError, revalidateRequestPages } from '@/lib/seller-request-response';

export async function POST(req: NextRequest) {
  try {
    const userId = (await auth())?.user?.id;
    if (!userId) throw new AccessError(401);
    const result = await createSellerRequest(userId, requestInput(await req.json().catch(() => null)));
    revalidateRequestPages();
    return NextResponse.json(result, { headers: noStore });
  } catch (error) { return requestError(error); }
}
