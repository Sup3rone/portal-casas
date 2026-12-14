// T-6160: el propietario (o el ADMIN) da o quita a un vendedor una de sus casas. Cuerpo: { partnerId, propertyId, assigned }.
// requireLandlord: un colaborador, diseñador o cliente recibe 403; el SQL revalida rol, casa y vendedor (lib/seller-houses.ts).
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requireLandlord } from '@/lib/property-access';
import { setSellerProperty } from '@/lib/seller-houses';
import { panelError } from '@/lib/panel-response';

const headers = { 'Cache-Control': 'no-store' };

export async function PUT(req: NextRequest) {
  try {
    const landlord = await requireLandlord();
    const result = await setSellerProperty(landlord, await req.json().catch(() => null));
    revalidatePath('/[locale]/panel/mis-casas', 'page');
    return NextResponse.json(result, { headers });
  } catch (error) { return panelError(error); }
}
