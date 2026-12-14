import 'server-only';
// T-6164: respuestas de las rutas de solicitudes de fechas. 'conflict' (ya no está libre, ya se decidió, ya venció) = 409.
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { PanelValidationError } from './panel-validation';
import { panelError } from './panel-response';

export const noStore = { 'Cache-Control': 'no-store' };
export function requestError(error: unknown) {
  if (error instanceof PanelValidationError && error.message === 'conflict') return NextResponse.json({ error: 'conflict' }, { status: 409, headers: noStore });
  return panelError(error);
}
/** Lo que cambia en cada paso se ve en Mi cuenta (vendedor), Mis casas (propietario) y la bandeja (administrador). */
export function revalidateRequestPages() {
  for (const path of ['/[locale]/mi-cuenta', '/[locale]/panel/mis-casas', '/[locale]/panel/bandeja']) revalidatePath(path, 'page');
}
