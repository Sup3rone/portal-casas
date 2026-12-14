import 'server-only';
// T-6128 fase 1: lo que ve el propietario (OWNER). Solo lectura: sus casas y quién las administra.
// Fases siguientes (diseño: https://claude.ai/artifact/CR7vk5veGBQtmHyF2w1hkt): solicitudes de fechas y ganancias.
import { db, properties, users } from '@portal/db';
import { asc, eq } from 'drizzle-orm';
import { landlordProperties, type PropertyLandlord } from './property-access';

export async function landlordHouses(landlord: PropertyLandlord) {
  return db.select({ id: properties.id, slug: properties.slug, titleEs: properties.titleEs, titleEn: properties.titleEn,
    titleFr: properties.titleFr, published: properties.published, managerName: users.name })
    .from(properties).leftJoin(users, eq(users.id, properties.ownerId))
    .where(landlordProperties(landlord)).orderBy(asc(properties.slug));
}
