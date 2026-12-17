import { pgTable, pgEnum, text, timestamp, integer, boolean, date, doublePrecision, varchar, index, unique, foreignKey, primaryKey, check, jsonb, uniqueIndex, numeric } from "drizzle-orm/pg-core";
import { sql } from 'drizzle-orm';

export const userRoleEnum = pgEnum("UserRole", ["ADMIN", "VIEWER", "CLIENT", "COLLABORATOR", "DESIGNER", "OWNER"]);
export const mediaTypeEnum = pgEnum('MediaType', ['PHOTO', 'VIDEO']);

export const siteContent = pgTable('SiteContent', {
  key: text('key').primaryKey(),
  value: text('value').notNull().default(''),
}, table => [check('SiteContent_key_check', sql`${table.key} in ('about_es', 'about_en', 'about_fr', 'social_instagram', 'social_facebook', 'featured_property_id', 'contact_whatsapp', 'home_background_video', 'listing_background_image', 'about_title_es', 'about_title_en', 'about_title_fr', 'about_image', 'home_background_videos', 'page_about', 'page_join')`)]);

export const users = pgTable("User", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  phone: text("phone"),
  canPublishProperties: boolean('canPublishProperties').notNull().default(false),
  // T-4736: el ADMIN permite que un COLLABORATOR cree sus propios enlaces de referido.
  canCreateReferralLinks: boolean('canCreateReferralLinks').notNull().default(false),
  // T-4739: hasta 2 correos a los que se envía el reporte mensual del colaborador.
  reportEmails: jsonb('reportEmails').$type<string[]>().notNull().default([]),
  passwordHash: text("passwordHash"),
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  role: userRoleEnum("role").notNull().default("CLIENT"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
}, table => [
  check('User_reportEmails_check', sql`jsonb_typeof(${table.reportEmails}) = 'array' and jsonb_array_length(${table.reportEmails}) <= 2`),
]);

export const properties = pgTable('Property', {
  sectionsOrder: jsonb('sectionsOrder').$type<('destino' | 'amenidades' | 'habitaciones' | 'lugar' | 'advertencias' | 'mapa' | 'reserva')[]>(),
  sectionsEnabled: jsonb('sectionsEnabled').$type<Partial<Record<'destino' | 'amenidades' | 'habitaciones' | 'lugar' | 'advertencias' | 'mapa' | 'reserva', boolean>>>(),
  sectionTitles: jsonb('sectionTitles').$type<{ heroVideoUrl: string | null; titles: Partial<Record<string, Record<'es' | 'en' | 'fr', string>>> }>(),
  sectionBgInicio: text('sectionBgInicio'),
  sectionBgMapa: text('sectionBgMapa'),
  sectionBgReserva: text('sectionBgReserva'),
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  titleEs: text('titleEs').notNull(),
  titleEn: text('titleEn').notNull(),
  titleFr: text('titleFr').notNull(),
  descEs: text('descEs').notNull(),
  descEn: text('descEn').notNull(),
  descFr: text('descFr').notNull(),
  address: text('address').notNull(),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  city: text('city').notNull(), // Legacy: conservado; ya no es obligatorio en el editor/API.
  state: text('state'),
  destinationCity: text('destinationCity'), // city del catálogo; evita colisión con city legacy.
  maxGuests: integer('maxGuests').notNull(),
  bedrooms: integer('bedrooms').notNull(),
  bathrooms: doublePrecision('bathrooms').notNull(),
  published: boolean('published').notNull().default(false),
  ownerId: text('ownerId').notNull().references(() => users.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  baseWeekdayPrice: integer('baseWeekdayPrice'),
  baseWeekendPrice: integer('baseWeekendPrice'),
  rentalType: text('rentalType').$type<'nocturna' | 'anual' | 'ambas'>().notNull().default('nocturna'),
  contactName: text('contactName'),
  contactEmail: text('contactEmail'),
  whatsapp: text('whatsapp'),
  // T-4683: WhatsApp de la persona de limpieza (solo panel; nunca se publica).
  cleaningWhatsapp: text('cleaningWhatsapp'),
  // T-5206: precio de limpieza por estancia (MXN). NULL = «por confirmar»; 0 = sin costo.
  cleaningPrice: integer('cleaningPrice'),
  // T-6128: propietario de la casa (rol OWNER): aprueba fechas y ve ganancias, no edita. ownerId sigue siendo el
  // ADMINISTRADOR de rentas (quien gestiona la casa en el panel); por eso este nombre aparte. null = sin propietario.
  landlordId: text('landlordId').references(() => users.id, { onDelete: 'set null' }),
}, table => [
  index('Property_ownerId_idx').on(table.ownerId),
  index('Property_landlordId_idx').on(table.landlordId),
  check('Property_section_titles_check', sql`${table.sectionTitles} is null or jsonb_typeof(${table.sectionTitles}) = 'object'`),
  check('Property_destination_pair_check', sql`(${table.state} is null and ${table.destinationCity} is null) or (${table.state} is not null and ${table.destinationCity} is not null and btrim(${table.state}) <> '' and btrim(${table.destinationCity}) <> '')`),
  check('Property_rentalType_check', sql`${table.rentalType} in ('nocturna', 'anual', 'ambas')`),
  check('Property_whatsapp_check', sql`${table.whatsapp} is null or ${table.whatsapp} ~ '^[0-9]{8,15}$'`),
  check('Property_cleaningWhatsapp_check', sql`${table.cleaningWhatsapp} is null or ${table.cleaningWhatsapp} ~ '^[0-9]{8,15}$'`),
  check('Property_cleaningPrice_check', sql`${table.cleaningPrice} is null or ${table.cleaningPrice} >= 0`),
]);

export const media = pgTable('Media', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  type: mediaTypeEnum('type').notNull().default('PHOTO'),
  order: integer('order').notNull().default(0),
  category: varchar('category', { length: 50 }).default('principal').notNull(),
  isCover: boolean('isCover').notNull().default(false),
  coverOrder: integer('coverOrder'),
}, table => [
  unique('Media_id_propertyId_unique').on(table.id, table.propertyId),
  check('Media_cover_check', sql`(${table.isCover} and ${table.type} = 'PHOTO' and ${table.coverOrder} is not null and ${table.coverOrder} between 0 and 4) or (not ${table.isCover} and ${table.coverOrder} is null)`),
]);

export const propertySections = pgTable('PropertySection', {
  propertyId: text('propertyId').notNull(),
  section: varchar('section', { length: 20 }).notNull(),
  descriptionEs: text('descriptionEs'),
  descriptionEn: text('descriptionEn'),
  descriptionFr: text('descriptionFr'),
  heroMediaId: text('heroMediaId'),
  photoMediaIds: jsonb('photoMediaIds').$type<string[]>(),
}, table => [
  primaryKey({ columns: [table.propertyId, table.section] }),
  check('PropertySection_section_check', sql`${table.section} in ('destino', 'amenidades', 'habitaciones', 'lugar', 'advertencias')`),
  check('PropertySection_photos_check', sql`${table.photoMediaIds} is null or case when jsonb_typeof(${table.photoMediaIds}) = 'array' then jsonb_array_length(${table.photoMediaIds}) <= 2 else false end`),
  foreignKey({ name: 'PropertySection_property_fk', columns: [table.propertyId], foreignColumns: [properties.id] }).onDelete('cascade'),
  foreignKey({ name: 'PropertySection_hero_property_fk', columns: [table.heroMediaId, table.propertyId], foreignColumns: [media.id, media.propertyId] }).onDelete('no action'),
]);

// T-4736: programa de referidos. Nada se borra: "active" = false desactiva al colaborador y sus enlaces.
export const partners = pgTable('Partner', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  email: text('email'),
  phone: text('phone'),
  commissionPercent: numeric('commissionPercent', { precision: 5, scale: 2 }).notNull().default('0'),
  active: boolean('active').notNull().default(true),
  // T-6128: vendedor = referidor que además puede pedir fechas al propietario (fase 2 de T-6128).
  canRequestDates: boolean('canRequestDates').notNull().default(false),
  // Usuario COLLABORATOR ligado (al conceder el permiso); null = colaborador externo sin cuenta.
  userId: text('userId').references(() => users.id, { onDelete: 'restrict' }),
  // T-4767: dueño (COLLABORATOR) que administra a este referidor; null = alta del ADMIN (solo lo ve el ADMIN).
  ownerId: text('ownerId').references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, table => [
  unique('Partner_userId_unique').on(table.userId),
  index('Partner_ownerId_idx').on(table.ownerId),
  check('Partner_name_check', sql`btrim(${table.name}) <> ''`),
  check('Partner_commission_check', sql`${table.commissionPercent} >= 0 and ${table.commissionPercent} <= 100`),
]);

// T-6160 (roles, fase 2a): casas de las que un vendedor (Partner con "canRequestDates") puede pedir fechas.
// Las marca el propietario ("Property"."landlordId"). La fila solo vale mientras quien la marcó siga siendo el
// propietario de la casa (o sea ADMIN) y el vendedor siga activo, con permiso y del administrador de la casa:
// eso se revalida al leer (lib/seller-houses.ts), así que no hace falta borrar filas cuando algo cambia.
export const partnerProperties = pgTable('PartnerProperty', {
  partnerId: text('partnerId').notNull().references(() => partners.id, { onDelete: 'cascade' }),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  assignedById: text('assignedById').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.partnerId, table.propertyId] }),
  index('PartnerProperty_propertyId_idx').on(table.propertyId),
]);

// T-6164 (roles, fase 2b): el vendedor pide fechas de una casa asignada; el propietario (o quien la administra) decide.
// Aprobada = un BlockDate (blockId) que aparta las fechas 48 h en el portal y en Airbnb (el .ics exporta todo BlockDate).
// Vendida = la reserva (bookingId) con la comisión del vendedor; el apartado se borra. Vencida/liberada = se borra.
// SQL: scripts/sql/seller-requests.sql.
export const sellerRequestStatuses = ['pending', 'approved', 'rejected', 'sold', 'released', 'expired'] as const;
export const sellerRequests = pgTable('SellerRequest', {
  id: text('id').primaryKey(),
  partnerId: text('partnerId').notNull().references(() => partners.id, { onDelete: 'cascade' }),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  requestedById: text('requestedById').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startDate: date('startDate').notNull(),
  endDate: date('endDate').notNull(),
  guests: integer('guests').notNull(),
  clientName: text('clientName').notNull(),
  status: text('status').$type<typeof sellerRequestStatuses[number]>().notNull().default('pending'),
  decidedById: text('decidedById').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: timestamp('decidedAt', { withTimezone: true }),
  expiresAt: timestamp('expiresAt', { withTimezone: true }),
  // Sin FK: el apartado se borra al vencer, liberar o vender.
  blockId: text('blockId'),
  // % de comisión del vendedor congelado al aprobar (lo que pasa a la reserva si se vende).
  commissionPercent: numeric('commissionPercent', { precision: 5, scale: 2 }),
  // Sin FK: el id se reserva ANTES de crear la reserva (si la respuesta se pierde, dice si quedó; ver sellSellerRequest).
  bookingId: text('bookingId'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  check('SellerRequest_range_check', sql`${table.endDate} > ${table.startDate}`),
  check('SellerRequest_status_check', sql`${table.status} in ('pending', 'approved', 'rejected', 'sold', 'released', 'expired')`),
  index('SellerRequest_property_status_idx').on(table.propertyId, table.status),
  index('SellerRequest_requestedBy_idx').on(table.requestedById),
]);

// propertyId null = enlace general; con valor = enlace a esa ficha.
export const referralLinks = pgTable('ReferralLink', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  partnerId: text('partnerId').notNull().references(() => partners.id, { onDelete: 'restrict' }),
  propertyId: text('propertyId').references(() => properties.id, { onDelete: 'restrict' }),
  code: text('code').notNull(),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, table => [
  unique('ReferralLink_code_unique').on(table.code),
  check('ReferralLink_code_check', sql`${table.code} ~ '^[A-Z0-9-]{4,32}$'`),
  index('ReferralLink_partnerId_idx').on(table.partnerId),
  index('ReferralLink_propertyId_idx').on(table.propertyId),
]);

export const messages = pgTable('Message', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  lang: text('lang').notNull().default('es'),
  body: text('body').notNull(),
  startDate: date('startDate'),
  endDate: date('endDate'),
  read: boolean('read').notNull().default(false),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  userId: text('userId').references(() => users.id),
  // T-4736: atribución leída de la cookie de referido al enviar la consulta.
  referredByPartnerId: text('referredByPartnerId').references(() => partners.id, { onDelete: 'restrict' }),
  referralLinkId: text('referralLinkId').references(() => referralLinks.id, { onDelete: 'restrict' }),
}, table => [index('Message_referredByPartnerId_idx').on(table.referredByPartnerId)]);

export const icalFeeds = pgTable('IcalFeed', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  source: text('source').notNull().default('MANUAL'),
  // T-4739: estado de la última sincronización (botón, cron diario o refresco antes de una consulta).
  lastAttemptAt: timestamp('lastAttemptAt', { withTimezone: true }),
  lastSyncedAt: timestamp('lastSyncedAt', { withTimezone: true }),
  lastError: text('lastError'),
}, table => [unique('IcalFeed_id_propertyId_unique').on(table.id, table.propertyId)]);

export const bookings = pgTable('Booking', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  icalFeedId: text('icalFeedId').references(() => icalFeeds.id),
  startDate: date('startDate').notNull(),
  endDate: date('endDate').notNull(),
  source: text('source').notNull().default('manual'),
  guestUserId: text('guestUserId').references(() => users.id),
  // T-4680: UID del VEVENT (+RECURRENCE-ID) para que el sync iCal sea idempotente.
  icalUid: text('icalUid'),
  // T-5677: tipo según el SUMMARY del .ics (Airbnb: «Reserved» / «Airbnb (Not available)»); 'cleaning' = bloqueo corto
  // pegado a una reserva (deducido, ver ical-sync.ts markCleaning); null = sin clasificar.
  icalKind: text('icalKind').$type<'reservation' | 'block' | 'cleaning'>(),
  // T-5677: código de confirmación sacado del enlace de la reserva (nunca se guarda el enlace ni el teléfono).
  confirmationCode: text('confirmationCode'),
  // Sync Airbnb, fase C: quién rentó cuando ningún dato lo dice (bloqueo de Airbnb, reserva directa sin cuenta).
  // 'manual' = lo anotó quien gestiona la casa y gana sobre lo deducido; 'csv'/'email' quedan para fases siguientes.
  // El sync iCal no toca estas columnas; si Airbnb quita la fila, el nombre se va con ella (no retiene fechas).
  guestName: text('guestName'),
  guestNameSource: text('guestNameSource').$type<'manual' | 'csv' | 'email'>(),
  // T-4736: copiada de la consulta al confirmar la reserva; null = sin atribución.
  referredByPartnerId: text('referredByPartnerId').references(() => partners.id, { onDelete: 'restrict' }),
  referralLinkId: text('referralLinkId').references(() => referralLinks.id, { onDelete: 'restrict' }),
  // Consulta de la que salió la atribución: una consulta atribuye como mucho UNA reserva. Sin FK: las consultas se pueden borrar.
  referralMessageId: text('referralMessageId'),
  // % de comisión congelado al confirmar; editar el colaborador no cambia lo ya atribuido.
  commissionPercent: numeric('commissionPercent', { precision: 5, scale: 2 }),
  // T-4738: desglose para facturar (MXN, nullable = sin capturar). Comisión = rentAmount × commissionPercent.
  rentAmount: numeric('rentAmount', { precision: 12, scale: 2 }),
  cleaningCost: numeric('cleaningCost', { precision: 12, scale: 2 }),
  taxes: numeric('taxes', { precision: 12, scale: 2 }),
}, table => [index('Booking_referredByPartnerId_idx').on(table.referredByPartnerId),
  check('Booking_rentAmount_check', sql`${table.rentAmount} is null or ${table.rentAmount} >= 0`),
  check('Booking_cleaningCost_check', sql`${table.cleaningCost} is null or ${table.cleaningCost} >= 0`),
  check('Booking_taxes_check', sql`${table.taxes} is null or ${table.taxes} >= 0`),
  check('Booking_icalKind_check', sql`${table.icalKind} is null or ${table.icalKind} in ('reservation', 'block', 'cleaning')`),
  uniqueIndex('Booking_referralMessageId_unique').on(table.referralMessageId).where(sql`${table.referralMessageId} is not null`), foreignKey({
  name: 'Booking_icalFeed_property_fk',
  columns: [table.icalFeedId, table.propertyId],
  foreignColumns: [icalFeeds.id, icalFeeds.propertyId],
}), uniqueIndex('Booking_icalFeed_uid_unique').on(table.icalFeedId, table.icalUid).where(sql`${table.icalFeedId} is not null`)]);

export const blockDates = pgTable('BlockDate', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  startDate: date('startDate').notNull(),
  endDate: date('endDate').notNull(),
  createdBy: text('createdBy').notNull().references(() => users.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  // T-5209: consulta que originó el bloqueo («Apartar» del vendedor); null = bloqueo manual. Sin FK, como
  // Booking.referralMessageId. La exclusión «BlockDate_no_overlap» (btree_gist) vive en scripts/sql/blockdate-hold.sql.
  messageId: text('messageId'),
  // Sync Airbnb, fase C: quién rentó (p. ej. un bloqueo manual por una renta hecha por fuera). Ver Booking.guestName.
  guestName: text('guestName'),
  guestNameSource: text('guestNameSource').$type<'manual' | 'csv' | 'email'>(),
}, table => [
  check('BlockDate_range_check', sql`${table.endDate} > ${table.startDate}`),
  index('BlockDate_property_dates_idx').on(table.propertyId, table.startDate, table.endDate),
]);

// Sync Airbnb, fase A (docs/PROPUESTA-AIRBNB-SYNC.md): enlace .ics del calendario del portal para que Airbnb lo
// importe. Tabla aparte, no columna de Property: así el token nunca sale en las lecturas de la casa completa y nada de
// lo existente depende de que este SQL ya esté aplicado. Una fila por casa; borrarla desactiva el enlace.
export const calendarExports = pgTable('CalendarExport', {
  propertyId: text('propertyId').primaryKey().references(() => properties.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  createdBy: text('createdBy').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  // Última vez que alguien (Airbnb) descargó el enlace: confirma que quedó conectado.
  lastFetchedAt: timestamp('lastFetchedAt', { withTimezone: true }),
}, table => [uniqueIndex('CalendarExport_token_unique').on(table.token)]);

export const seasonRates = pgTable('SeasonRate', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),                    // ej: "Temporada alta navidad"
  startDate: date('startDate').notNull(),           // YYYY-MM-DD
  endDate: date('endDate').notNull(),
  weekdayPrice: integer('weekdayPrice').notNull(),  // MXN por noche lun-vie
  weekendPrice: integer('weekendPrice').notNull(),  // MXN por noche sáb-dom
  priority: integer('priority').notNull().default(0), // mayor = gana si se solapan temporadas
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  // T-6269: filas con el mismo groupId son UNA tarifa con varios rangos (mismo nombre, precios y prioridad).
  // null = la fila es su propia tarifa. SQL: scripts/sql/season-rate-groups.sql. Ver lib/season-rules.ts.
  groupId: text('groupId'),
}, table => [index('SeasonRate_property_group_idx').on(table.propertyId, table.groupId)]);

// T-4739: bitácora de envíos del reporte mensual (automático o manual). Los fallos se muestran en /panel/reporte.
export const reportDeliveries = pgTable('ReportDelivery', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('userId').notNull().references(() => users.id, { onDelete: 'restrict' }),
  month: text('month').notNull(),
  trigger: text('trigger').$type<'cron' | 'manual'>().notNull(),
  status: text('status').$type<'pending' | 'sent' | 'failed'>().notNull(),
  recipients: jsonb('recipients').$type<string[]>().notNull().default([]),
  bookingCount: integer('bookingCount').notNull().default(0),
  error: text('error'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('ReportDelivery_user_month_idx').on(table.userId, table.month, table.createdAt),
  check('ReportDelivery_month_check', sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('ReportDelivery_trigger_check', sql`${table.trigger} in ('cron', 'manual')`),
  check('ReportDelivery_status_check', sql`${table.status} in ('pending', 'sent', 'failed')`),
  // Un solo envío automático vivo (pending/sent) por colaborador y mes: el cron no duplica aunque corra dos veces.
  uniqueIndex('ReportDelivery_cron_once').on(table.userId, table.month).where(sql`${table.trigger} = 'cron' and ${table.status} in ('pending', 'sent')`),
]);

export const passwordResetTokens = pgTable('PasswordResetToken', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  usedAt: timestamp('usedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
});

// Migración propuesta en scripts/sql/admin-user-audit.sql; aplicación manual.
// Sin FK: preservar el historial aunque se eliminen usuarios. Nunca guardar secretos.
export const adminUserAudit = pgTable('AdminUserAudit', {
  id: text('id').primaryKey(),
  actorId: text('actorId').notNull(),
  targetUserId: text('targetUserId').notNull(),
  action: text('action').notNull(),
  previousRole: text('previousRole'),
  newRole: text('newRole'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('AdminUserAudit_target_created_idx').on(table.targetUserId, table.createdAt),
  check('AdminUserAudit_action_check', sql`${table.action} in ('ROLE_CHANGE', 'PASSWORD_RESET', 'PUBLICATION_PERMISSION', 'REFERRAL_PERMISSION', 'LANDLORD_PROPERTIES')`),
]);

// Historial sin FK: debe sobrevivir a la eliminación de recursos de negocio.
export const ownershipMigrations = pgTable('OwnershipMigration', {
  key: text('key').primaryKey(),
  defaultOwnerId: text('defaultOwnerId').notNull(),
  ownerColumnExisted: boolean('ownerColumnExisted').notNull(),
  ownerWasRequired: boolean('ownerWasRequired').notNull(),
  appliedAt: timestamp('appliedAt', { withTimezone: true }).notNull().defaultNow(),
  revertedAt: timestamp('revertedAt', { withTimezone: true }),
});

export const ownershipMigrationAudit = pgTable('OwnershipMigrationAudit', {
  migrationKey: text('migrationKey').notNull(),
  propertyId: text('propertyId').notNull(),
  previousOwnerId: text('previousOwnerId'),
  assignedOwnerId: text('assignedOwnerId').notNull(),
  changed: boolean('changed').notNull(),
  recordedAt: timestamp('recordedAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.migrationKey, table.propertyId] })]);

// T-5072: estado de las traducciones automáticas del panel (una fila por campo e idioma, p. ej.
// "property:<id>:title:en"). sourceHash = sha256 del español del que salió; valueHash = sha256 del texto
// guardado. Si el valor actual ya no coincide con valueHash, alguien lo editó a mano y no se vuelve a tocar.
// SQL: scripts/sql/auto-translation.sql. Sin la tabla, el panel solo rellena idiomas vacíos.
export const autoTranslations = pgTable('AutoTranslation', {
  key: text('key').primaryKey(),
  sourceHash: text('sourceHash').notNull(),
  valueHash: text('valueHash').notNull(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
});

// T-5248: mantenimientos y gastos por casa. Todo cuelga de propertyId para usar el mismo corte del panel
// (managedResource). Montos MXN numeric(12,2) y fechas civiles, como Booking. SQL: scripts/sql/property-expenses.sql.
export const expensePeriodicities = ['semanal', 'mensual', 'bimestral', 'trimestral', 'anual'] as const;
export const maintenanceKinds = ['puntual', 'recurrente'] as const;
export const maintenanceStatuses = ['pendiente', 'en_proceso', 'terminado', 'cancelado'] as const;

// Catálogo global de tipos de gasto. Los «fijos» (luz y agua, sembrados por el SQL) no se pueden desactivar.
export const expenseTypes = pgTable('ExpenseType', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  fixed: boolean('fixed').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('ExpenseType_name_unique').on(sql`lower(${table.name})`),
  check('ExpenseType_name_check', sql`btrim(${table.name}) <> ''`),
]);

// Un gasto que se repite en una casa (luz bimestral, internet mensual…). El monto es el estimado.
export const recurringExpenses = pgTable('RecurringExpense', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  typeId: text('typeId').notNull().references(() => expenseTypes.id, { onDelete: 'restrict' }),
  periodicity: text('periodicity').$type<typeof expensePeriodicities[number]>().notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }),
  startDate: date('startDate').notNull(),
  active: boolean('active').notNull().default(true),
  notes: text('notes'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('RecurringExpense_propertyId_idx').on(table.propertyId),
  check('RecurringExpense_periodicity_check', sql`${table.periodicity} in ('semanal', 'mensual', 'bimestral', 'trimestral', 'anual')`),
  check('RecurringExpense_amount_check', sql`${table.amount} is null or ${table.amount} >= 0`),
]);

// Cada cargo concreto: un periodo de un gasto recurrente o un gasto suelto. «pagado» es la casilla del cliente.
export const expenseEntries = pgTable('ExpenseEntry', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  recurringExpenseId: text('recurringExpenseId').references(() => recurringExpenses.id, { onDelete: 'set null' }),
  typeId: text('typeId').notNull().references(() => expenseTypes.id, { onDelete: 'restrict' }),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  paid: boolean('paid').notNull().default(false),
  paidAt: date('paidAt'),
  notes: text('notes'),
  createdBy: text('createdBy').notNull().references(() => users.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('ExpenseEntry_property_date_idx').on(table.propertyId, table.date),
  check('ExpenseEntry_amount_check', sql`${table.amount} >= 0`),
  check('ExpenseEntry_paid_check', sql`${table.paid} or ${table.paidAt} is null`),
]);

// Un trabajo en una casa. «Sobre presupuesto» (actualCost > budget) se calcula, no se guarda.
export const maintenances = pgTable('Maintenance', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  kind: text('kind').$type<typeof maintenanceKinds[number]>().notNull(),
  status: text('status').$type<typeof maintenanceStatuses[number]>().notNull().default('pendiente'),
  budget: numeric('budget', { precision: 12, scale: 2 }),
  actualCost: numeric('actualCost', { precision: 12, scale: 2 }),
  startDate: date('startDate'),
  endDate: date('endDate'),
  notes: text('notes'),
  createdBy: text('createdBy').notNull().references(() => users.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('Maintenance_propertyId_idx').on(table.propertyId),
  check('Maintenance_title_check', sql`btrim(${table.title}) <> ''`),
  check('Maintenance_kind_check', sql`${table.kind} in ('puntual', 'recurrente')`),
  check('Maintenance_status_check', sql`${table.status} in ('pendiente', 'en_proceso', 'terminado', 'cancelado')`),
  check('Maintenance_budget_check', sql`${table.budget} is null or ${table.budget} >= 0`),
  check('Maintenance_actualCost_check', sql`${table.actualCost} is null or ${table.actualCost} >= 0`),
  check('Maintenance_dates_check', sql`${table.startDate} is null or ${table.endDate} is null or ${table.endDate} >= ${table.startDate}`),
]);

// T-5248 (fase 2): factura o recibo de UN mantenimiento o de UN pago. El archivo vive en el almacén PRIVADO de Vercel
// Blob (BLOB_PRIVATE_READ_WRITE_TOKEN; el de fotos es público): sin URL pública, se descarga solo por el panel con el
// mismo corte por casa. SQL: scripts/sql/expense-attachments.sql.
export const expenseAttachments = pgTable('ExpenseAttachment', {
  id: text('id').primaryKey(),
  propertyId: text('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  maintenanceId: text('maintenanceId').references(() => maintenances.id, { onDelete: 'cascade' }),
  entryId: text('entryId').references(() => expenseEntries.id, { onDelete: 'cascade' }),
  pathname: text('pathname').notNull(),
  contentType: text('contentType').notNull(),
  size: integer('size').notNull(),
  fileName: text('fileName').notNull(),
  uploadedBy: text('uploadedBy').notNull().references(() => users.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('ExpenseAttachment_propertyId_idx').on(table.propertyId),
  unique('ExpenseAttachment_pathname_unique').on(table.pathname),
  check('ExpenseAttachment_target_check', sql`(${table.maintenanceId} is null) <> (${table.entryId} is null)`),
  check('ExpenseAttachment_type_check', sql`${table.contentType} in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')`),
  check('ExpenseAttachment_size_check', sql`${table.size} > 0 and ${table.size} <= 4000000`),
]);

// T-5310: bitácora de TODOS los correos que envía el portal (lib/mailer.ts), para /panel/correos (solo ADMIN).
// NUNCA guarda el contenido: el de recuperación de contraseña lleva un enlace que da acceso a la cuenta.
// Se borra sola a los 90 días (lib/email-log.ts). SQL: scripts/sql/email-log.sql.
export const emailKinds = ['password-reset', 'password-changed', 'booking-guest', 'booking-owner', 'inquiry', 'monthly-report', 'expense-reminder', 'other'] as const;
export const emailLogs = pgTable('EmailLog', {
  id: text('id').primaryKey(),
  kind: text('kind').$type<typeof emailKinds[number]>().notNull(),
  recipients: jsonb('recipients').$type<string[]>().notNull().default([]),
  subject: text('subject').notNull(),
  status: text('status').$type<'sent' | 'failed'>().notNull(),
  provider: text('provider').$type<'gmail' | 'resend'>().notNull(),
  error: text('error'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('EmailLog_createdAt_idx').on(table.createdAt),
  check('EmailLog_kind_check', sql`${table.kind} in ('password-reset', 'password-changed', 'booking-guest', 'booking-owner', 'inquiry', 'monthly-report', 'expense-reminder', 'other')`),
  check('EmailLog_status_check', sql`${table.status} in ('sent', 'failed')`),
  check('EmailLog_provider_check', sql`${table.provider} in ('gmail', 'resend')`),
]);

// T-5248 (fase 4): bitácora de los avisos diarios de pagos y mantenimientos por vencer (correo al colaborador).
// Un solo aviso vivo (pending/sent) por colaborador y día: el cron no duplica aunque corra dos veces; un fallo
// ('failed') libera el hueco para reintentar. SQL: scripts/sql/expense-reminders.sql.
export const expenseReminderDeliveries = pgTable('ExpenseReminderDelivery', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  status: text('status').$type<'pending' | 'sent' | 'failed'>().notNull(),
  itemCount: integer('itemCount').notNull().default(0),
  error: text('error'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  check('ExpenseReminderDelivery_status_check', sql`${table.status} in ('pending', 'sent', 'failed')`),
  uniqueIndex('ExpenseReminderDelivery_once').on(table.userId, table.day).where(sql`${table.status} in ('pending', 'sent')`),
]);

// T-5742: «Ingresos Airbnb» del dueño (COLLABORATOR). El dueño sube el CSV de «Cobros pendientes» de Airbnb; no hay
// API. Del huésped se guarda solo el nombre (el teléfono del CSV se descarta al leerlo). SQL: scripts/sql/airbnb-income.sql.
export const airbnbTransactionKinds = ['reservation', 'host_tax', 'vat_withholding', 'isr_withholding', 'other'] as const;
export const airbnbImports = pgTable('AirbnbImport', {
  id: text('id').primaryKey(),
  ownerId: text('ownerId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  contentHash: text('contentHash').notNull(),   // sha256 del archivo: el mismo archivo no se importa dos veces
  rowCount: integer('rowCount').notNull(),
  total: numeric('total', { precision: 12, scale: 2 }).notNull(), // suma de «Monto» (control)
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex('AirbnbImport_owner_hash_unique').on(table.ownerId, table.contentHash)]);

// Anuncio de Airbnb («Espacio» en el CSV) → casa del portal. propertyId null = sin asignar todavía.
export const airbnbListingMaps = pgTable('AirbnbListingMap', {
  id: text('id').primaryKey(),
  ownerId: text('ownerId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  listingName: text('listingName').notNull(),
  propertyId: text('propertyId').references(() => properties.id, { onDelete: 'set null' }),
}, table => [uniqueIndex('AirbnbListingMap_owner_listing_unique').on(table.ownerId, table.listingName)]);

// Un renglón del CSV. rowKey = código de confirmación + tipo (o una huella del renglón si no trae código): volver a
// subir un CSV posterior actualiza el renglón en vez de duplicarlo. La reserva y la casa se resuelven al leer
// (Booking.confirmationCode, o anuncio + fechas), no se guardan aquí.
export const airbnbTransactions = pgTable('AirbnbTransaction', {
  id: text('id').primaryKey(),
  ownerId: text('ownerId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  importId: text('importId').notNull().references(() => airbnbImports.id, { onDelete: 'cascade' }),
  rowKey: text('rowKey').notNull(),
  payoutDate: date('payoutDate').notNull(),
  kind: text('kind').$type<typeof airbnbTransactionKinds[number]>().notNull(),
  typeLabel: text('typeLabel').notNull(),
  confirmationCode: text('confirmationCode'),
  reservationStatus: text('reservationStatus'),
  bookedDate: date('bookedDate'),
  startDate: date('startDate'),
  endDate: date('endDate'),
  nights: integer('nights'),
  guestName: text('guestName'),
  listingName: text('listingName'),
  currency: text('currency').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  serviceFee: numeric('serviceFee', { precision: 12, scale: 2 }),
  cleaningFee: numeric('cleaningFee', { precision: 12, scale: 2 }),
  grossEarnings: numeric('grossEarnings', { precision: 12, scale: 2 }),
  airbnbTaxes: numeric('airbnbTaxes', { precision: 12, scale: 2 }),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('AirbnbTransaction_owner_rowKey_unique').on(table.ownerId, table.rowKey),
  index('AirbnbTransaction_owner_payout_idx').on(table.ownerId, table.payoutDate),
  check('AirbnbTransaction_kind_check', sql`${table.kind} in ('reservation', 'host_tax', 'vat_withholding', 'isr_withholding', 'other')`),
]);

// T-6169: cobro por transferencia SPEI con validación del CEP de Banxico. SQL: scripts/sql/spei-payments.sql.
// Montos en CENTAVOS (enteros). El cliente entra con un enlace secreto; en la base solo vive la huella (sha-256) del token.
export const bankAccounts = pgTable('BankAccount', {
  id: text('id').primaryKey(),
  bankName: text('bankName').notNull(),
  holder: text('holder').notNull(),
  // 18 dígitos; los 3 primeros dicen el banco (código SPEI del receptor para Banxico). La misma CLABE puede ir en
  // varias casas del mismo colaborador.
  clabe: text('clabe').notNull(),
  // T-6169 (cobro por casa): la cuenta es de una casa y solo la captura su colaborador (Property.ownerId). Cambiarla
  // desactiva la anterior y crea otra: los cobros ya hechos conservan la cuenta con la que se cobraron.
  propertyId: text('propertyId').references(() => properties.id, { onDelete: 'cascade' }),
  createdById: text('createdById').references(() => users.id, { onDelete: 'set null' }),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  check('BankAccount_clabe_check', sql`${table.clabe} ~ '^[0-9]{18}$'`),
  // Una sola cuenta vigente por casa.
  uniqueIndex('BankAccount_property_active_unique').on(table.propertyId).where(sql`"active"`),
]);

export const paymentStatuses = ['pendiente_pago', 'verificando', 'pagado', 'revision_manual'] as const;
export const paymentOrders = pgTable('PaymentOrder', {
  id: text('id').primaryKey(),
  folio: text('folio').notNull().unique(),
  tokenHash: text('tokenHash').notNull().unique(),
  amountCents: integer('amountCents').notNull(),
  description: text('description').notNull(),
  status: text('status').$type<typeof paymentStatuses[number]>().notNull().default('pendiente_pago'),
  bankAccountId: text('bankAccountId').notNull().references(() => bankAccounts.id, { onDelete: 'restrict' }),
  bookingId: text('bookingId').references(() => bookings.id, { onDelete: 'set null' }),
  // Comprobantes subidos (tope por pedido).
  uploads: integer('uploads').notNull().default(0),
  createdById: text('createdById').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  paidAt: timestamp('paidAt', { withTimezone: true }),
}, table => [
  check('PaymentOrder_amount_check', sql`${table.amountCents} > 0`),
  check('PaymentOrder_status_check', sql`${table.status} in ('pendiente_pago', 'verificando', 'pagado', 'revision_manual')`),
  index('PaymentOrder_status_idx').on(table.status),
]);

export const paymentProofs = pgTable('PaymentProof', {
  id: text('id').primaryKey(),
  orderId: text('orderId').notNull().references(() => paymentOrders.id, { onDelete: 'cascade' }),
  // Archivo en el almacén PRIVADO de Vercel Blob (nombre aleatorio).
  pathname: text('pathname').notNull(),
  contentType: text('contentType').notNull(),
  trackingKey: text('trackingKey').notNull(),
  senderBank: text('senderBank').notNull(),
  transferDate: date('transferDate').notNull(),
  attempts: integer('attempts').notNull().default(0),
  lastAttemptAt: timestamp('lastAttemptAt', { withTimezone: true }),
  // Último resultado de Banxico (sin datos del ordenante más allá de lo que trae el CEP).
  cepResult: jsonb('cepResult'),
  cepPdfPath: text('cepPdfPath'),
  cepXmlPath: text('cepXmlPath'),
  // Descartado = rechazado por el ADMIN: libera su clave de rastreo para un comprobante corregido.
  discardedAt: timestamp('discardedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  // Una transferencia no se puede usar dos veces (salvo la de un comprobante rechazado).
  // SPEI: la clave es única por banco emisor y día.
  uniqueIndex('PaymentProof_trackingKey_unique').on(table.trackingKey, table.senderBank, table.transferDate).where(sql`"discardedAt" is null`),
  index('PaymentProof_order_idx').on(table.orderId),
]);

export const paymentEvents = pgTable('PaymentEvent', {
  id: text('id').primaryKey(),
  orderId: text('orderId').notNull().references(() => paymentOrders.id, { onDelete: 'cascade' }),
  fromStatus: text('fromStatus'),
  toStatus: text('toStatus').notNull(),
  actorId: text('actorId').references(() => users.id, { onDelete: 'set null' }),
  note: text('note'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('PaymentEvent_order_idx').on(table.orderId)]);
