import 'server-only';
// Autorización de los cron jobs de Vercel: `Authorization: Bearer $CRON_SECRET`, comparación en tiempo constante.
// Falla cerrado: sin CRON_SECRET (o con menos de 16 caracteres) todo se rechaza y queda un aviso en el log.
import { timingSafeEqual } from 'node:crypto';

function matches(secret: string | undefined, header: string | null) {
  if (!secret || secret.length < 16 || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`), received = Buffer.from(header);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function cronAuthorized(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret) console.error('CRON_SECRET no configurado: los cron jobs no se pueden ejecutar.');
  else if (secret.length < 16) console.error('CRON_SECRET demasiado corto (< 16): el cron se rechaza. Configura uno aleatorio más largo.');
  return matches(secret, header);
}

/**
 * Sync Airbnb, fase B: /api/cron/ical acepta además ICAL_CRON_SECRET, la clave que se le da a un cron externo
 * (cada 30 min). Esa clave SOLO abre el sync iCal: cronAuthorized (cron diario, que manda correos) no la acepta,
 * así que si se filtra lo peor que puede pasar es una sincronización de más. Opcional; mismo mínimo de 16.
 */
export function icalCronAuthorized(header: string | null) {
  const own = process.env.ICAL_CRON_SECRET;
  if (own && own.length < 16) console.error('ICAL_CRON_SECRET demasiado corto (< 16): se ignora.');
  return matches(own, header) || cronAuthorized(header);
}

/** T-6169: /api/cron/spei acepta SPEI_CRON_SECRET (para el cron externo cada 10 min; solo abre esa ruta) o CRON_SECRET. */
export function speiCronAuthorized(header: string | null) {
  const own = process.env.SPEI_CRON_SECRET;
  if (own && own.length < 16) console.error('SPEI_CRON_SECRET demasiado corto (< 16): se ignora.');
  return matches(own, header) || cronAuthorized(header);
}
