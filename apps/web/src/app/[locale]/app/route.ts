// T-5210: entrada de la APP INSTALADA (start_url de la PWA/APK, Task 8). Marca este navegador como «la app» (cookie
// alia_app, para que aparezca el switch de modo) y abre: quien tiene panel, en su último modo (alia_mode; por defecto
// vendedor → «¿Qué está libre?»); cualquier otro, en la portada. Los permisos del panel siguen en el servidor.
// T-6168: el Dueño (OWNER) abre en «Mis casas» y el vendedor ligado a un referidor (un CLIENT), en «Casas para vender».
import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db, partners, users } from '@portal/db';
import { auth } from '@/lib/auth';
import { AccessError, requirePropertyManager } from '@/lib/property-access';
import { APP_COOKIE, MODE_COOKIE } from '@/lib/vendor-mode';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ locale: string }> }) {
  const requested = (await context.params).locale;
  const locale = ['es', 'en', 'fr'].includes(requested) ? requested : 'es';
  let manager = false;
  try { await requirePropertyManager(); manager = true; }
  catch (error) { if (!(error instanceof AccessError)) throw error; }
  const mode = request.headers.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(MODE_COOKIE + '='))?.slice(MODE_COOKIE.length + 1);
  const target = manager ? (mode !== 'user' ? `/${locale}/panel/vender` : `/${locale}`) : await homeFor(locale);
  const response = NextResponse.redirect(new URL(target, request.url), 307);
  response.cookies.set(APP_COOKIE, '1', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
  return response;
}

/** Sin panel de administración: el Dueño va a «Mis casas»; el vendedor activo con cuenta ligada, a sus casas en Mi cuenta. */
async function homeFor(locale: string) {
  const id = (await auth())?.user?.id;
  if (!id) return `/${locale}`;
  const [user] = await db.select({ role: users.role }).from(users).where(eq(users.id, id)).limit(1);
  if (user?.role === 'OWNER') return `/${locale}/panel/mis-casas`;
  const [seller] = await db.select({ id: partners.id }).from(partners)
    .where(and(eq(partners.userId, id), eq(partners.active, true), eq(partners.canRequestDates, true))).limit(1);
  return seller ? `/${locale}/mi-cuenta#casas-para-vender` : `/${locale}`;
}
