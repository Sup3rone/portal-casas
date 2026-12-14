import 'server-only';
import { db, users, properties } from '@portal/db';
import { and, asc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { AccessError, requireAdmin } from './property-access';
import { PanelValidationError } from './panel-validation';

export const userRoles = ['ADMIN', 'CLIENT', 'COLLABORATOR', 'DESIGNER', 'OWNER', 'VIEWER'] as const;
export type UserRole = typeof userRoles[number];

export async function adminUsersPage() {
  try { return await requireAdmin(); }
  catch (error) { if (error instanceof AccessError) notFound(); throw error; }
}

// Nunca seleccionar passwordHash: el estado solo indica si hay contraseña.
export const userFields = {
  id: users.id, email: users.email, role: users.role, canPublishProperties: users.canPublishProperties,
  canCreateReferralLinks: users.canCreateReferralLinks, createdAt: users.createdAt,
  hasPassword: sql<boolean>`${users.passwordHash} is not null and ${users.passwordHash} <> ''`,
};

export async function listAdminUsers(search: string, role: string, page: number) {
  const filter = and(
    search ? ilike(users.email, `%${search.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
    userRoles.includes(role as UserRole) ? eq(users.role, role as UserRole) : undefined,
  );
  const rows = await db.select({ ...userFields,
    // T-6128: al propietario (OWNER) se le cuentan las casas de las que es propietario.
    propertyCount: sql<number>`(select count(*)::int from "Property" p where p."ownerId" = "User"."id" or p."landlordId" = "User"."id")`,
  }).from(users).where(filter).orderBy(asc(users.email)).limit(51).offset((page - 1) * 50);
  return { rows: rows.slice(0, 50), hasNext: rows.length > 50 };
}

export async function getAdminUser(id: string) {
  const [user] = await db.select(userFields).from(users).where(eq(users.id, id)).limit(1);
  if (!user) throw new AccessError(404);
  return user;
}

export async function adminUserProperties(id: string) {
  return db.select({ id: properties.id, titleEs: properties.titleEs, titleEn: properties.titleEn,
    titleFr: properties.titleFr, slug: properties.slug, published: properties.published })
    .from(properties).where(eq(properties.ownerId, id)).orderBy(asc(properties.slug));
}

/** T-6128: todas las casas, marcando las que ya son de este propietario y quién es el propietario actual de las demás. */
export async function adminLandlordOptions(id: string) {
  return db.select({ id: properties.id, titleEs: properties.titleEs, titleEn: properties.titleEn, titleFr: properties.titleFr,
    slug: properties.slug, assigned: sql<boolean>`${properties.landlordId} is not distinct from ${id}`,
    otherLandlord: sql<string | null>`(select u."email" from "User" u where u."id" = ${properties.landlordId} and u."id" <> ${id})` })
    .from(properties).orderBy(asc(properties.slug));
}

/**
 * T-6128: el ADMIN fija las casas de un propietario (OWNER). Lo marcado pasa a ser suyo (aunque fuera de otro
 * propietario); lo que era suyo y no viene marcado queda sin propietario. El administrador ("ownerId") no cambia.
 * Un solo statement con su bitácora, rol del actor y del propietario revalidados dentro (como mutateAdminUser).
 */
async function setLandlordProperties(actorId: string, id: string, value: Record<string, unknown>) {
  const ids = value.propertyIds;
  if (!Array.isArray(ids) || ids.length > 500 || ids.some(item => typeof item !== 'string' || !item || item.length > 200)) throw new PanelValidationError('validation');
  const wanted = [...new Set(ids as string[])];
  const target = await getAdminUser(id);
  if (target.role !== 'OWNER') throw new PanelValidationError('validation');
  if (wanted.length) {
    const found = await db.select({ id: properties.id }).from(properties).where(inArray(properties.id, wanted));
    if (found.length !== wanted.length) throw new PanelValidationError('validation');
  }
  const list = wanted.length ? sql.join(wanted.map(item => sql`${item}`), sql`, `) : sql`null`;
  const result = await db.execute(sql`
    with allowed as (
      select owner."id" from "User" owner
      where owner."id" = ${id} and owner."role"::text = 'OWNER'
        and exists (select 1 from "User" actor where actor."id" = ${actorId} and actor."role"::text = 'ADMIN')
    ), assigned as (
      update "Property" p set "landlordId" = allowed."id" from allowed
      where p."id" in (${list}) and p."landlordId" is distinct from allowed."id" returning p."id"
    ), released as (
      update "Property" p set "landlordId" = null from allowed
      where p."landlordId" = allowed."id" and ${wanted.length ? sql`p."id" not in (${list})` : sql`true`} returning p."id"
    ), logged as (
      insert into "AdminUserAudit" ("id", "actorId", "targetUserId", "action", "previousRole", "newRole")
      select ${randomUUID()}, ${actorId}, allowed."id", 'LANDLORD_PROPERTIES', 'OWNER', 'OWNER' from allowed returning "id"
    ) select (select count(*) from logged) as "logged", (select count(*) from assigned) as "assigned", (select count(*) from released) as "released"
  `);
  const row = result.rows[0] as { logged: number | string; assigned: number | string; released: number | string } | undefined;
  if (!row || Number(row.logged) !== 1) throw new AccessError(403);
  return { success: true, assigned: Number(row.assigned), released: Number(row.released) };
}

export async function mutateAdminUser(id: string, input: unknown) {
  const actor = await requireAdmin();
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PanelValidationError('validation');
  const value = input as Record<string, unknown>;
  if (value.confirmed !== true || !['role', 'password', 'publication', 'referrals', 'landlord'].includes(String(value.action))) throw new PanelValidationError('validation');
  if (value.action === 'landlord') return setLandlordProperties(actor.id, id, value);
  const target = await getAdminUser(id);
  const roleChange = value.action === 'role';
  const publicationChange = value.action === 'publication';
  const referralChange = value.action === 'referrals'; // T-4736
  if (roleChange && (actor.id === id || target.role === 'ADMIN')) throw new AccessError(403);
  // T-5322: DESIGNER (diseñador) se asigna y se retira igual que COLLABORATOR; nunca ADMIN.
  // T-6128: OWNER (propietario) igual. Al quitarle el rol, sus casas quedan sin propietario en el MISMO statement
  // (revisión de seguridad): si vuelve a ser OWNER no las recupera solo; el ADMIN las marca de nuevo.
  if (roleChange && (!['CLIENT', 'COLLABORATOR', 'DESIGNER', 'OWNER'].includes(String(value.role)) || !['CLIENT', 'COLLABORATOR', 'DESIGNER', 'OWNER', 'VIEWER'].includes(target.role))) {
    throw new PanelValidationError('validation');
  }
  if (roleChange && value.role === target.role) throw new PanelValidationError('validation');
  if (publicationChange && (target.role !== 'COLLABORATOR' || typeof value.allowed !== 'boolean' || value.allowed === target.canPublishProperties)) throw new PanelValidationError('validation');
  if (referralChange && (target.role !== 'COLLABORATOR' || typeof value.allowed !== 'boolean' || value.allowed === Boolean(target.canCreateReferralLinks))) throw new PanelValidationError('validation');
  const temporaryPassword = roleChange || publicationChange || referralChange ? null : randomBytes(18).toString('base64url');
  const hash = temporaryPassword ? await bcrypt.hash(temporaryPassword, 10) : null;
  // Un único statement PostgreSQL: si el log falla, también se revierte el UPDATE.
  // Revalidar ADMIN y rol anterior dentro de la mutación para cambios concurrentes.
  const changes = roleChange ? sql`"role" = ${value.role as string}::"UserRole", "canPublishProperties" = false, "canCreateReferralLinks" = false`
    : publicationChange ? sql`"canPublishProperties" = ${value.allowed as boolean}`
    : referralChange ? sql`"canCreateReferralLinks" = ${value.allowed as boolean}` : sql`"passwordHash" = ${hash}`;
  const restriction = roleChange ? sql`and target."id" <> ${actor.id} and target."role"::text in ('CLIENT', 'COLLABORATOR', 'DESIGNER', 'OWNER', 'VIEWER')`
    : publicationChange ? sql`and target."role"::text = 'COLLABORATOR' and target."canPublishProperties" = ${target.canPublishProperties}`
    : referralChange ? sql`and target."role"::text = 'COLLABORATOR' and target."canCreateReferralLinks" = ${Boolean(target.canCreateReferralLinks)}` : sql``;
  // T-4736: al conceder, el usuario queda ligado a un Partner (comisión 0 % hasta que el ADMIN la fije en Referidos).
  // Al revocar no se toca el Partner: deja de crear enlaces, y lo atribuido se conserva.
  const partner = referralChange && value.allowed === true ? sql`, partner as (
      insert into "Partner" ("id", "name", "email", "phone", "commissionPercent", "active", "userId", "createdAt", "updatedAt")
      select ${randomUUID()}, coalesce(nullif(btrim(u."name"), ''), u."email"), u."email", u."phone", 0, true, u."id", now(), now()
      from changed join "User" u on u."id" = changed."id"
      where not exists (select 1 from "Partner" p where p."userId" = changed."id") returning "id"
    )` : sql``;
  const result = await db.execute(sql`
    with changed as (
      update "User" target set ${changes}
      where target."id" = ${id} and target."role"::text = ${target.role}
        and exists (select 1 from "User" actor where actor."id" = ${actor.id} and actor."role"::text = 'ADMIN')
        ${restriction}
      returning target."id"
    )${partner}${roleChange && target.role === 'OWNER' ? sql`, unowned as (
      update "Property" p set "landlordId" = null from changed where p."landlordId" = changed."id" returning p."id"
    )` : sql``}, logged as (
      insert into "AdminUserAudit" ("id", "actorId", "targetUserId", "action", "previousRole", "newRole")
      select ${randomUUID()}, ${actor.id}, changed."id", ${roleChange ? 'ROLE_CHANGE' : publicationChange ? 'PUBLICATION_PERMISSION' : referralChange ? 'REFERRAL_PERMISSION' : 'PASSWORD_RESET'},
        ${target.role}, ${roleChange ? value.role as string : target.role} from changed returning "id"
    ) select "id" from logged
  `);
  if (!result.rows.length) throw new AccessError(403);
  // El secreto existe solo en memoria y en esta respuesta; nunca en el log/BD.
  return temporaryPassword ? { temporaryPassword } : { success: true, canPublishProperties: publicationChange ? value.allowed : undefined,
    canCreateReferralLinks: referralChange ? value.allowed : undefined };
}
