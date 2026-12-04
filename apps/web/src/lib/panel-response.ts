import { NextResponse } from 'next/server';
import { accessFailure } from './property-access';
import { PanelValidationError } from './panel-validation';

export function panelError(error: unknown) {
  if (error instanceof PanelValidationError && error.message === 'invalidSectionsOrder') return NextResponse.json({ error: 'invalidSectionsOrder', code: 'INVALID_SECTIONS_ORDER' }, { status: 400 });
  if (error instanceof PanelValidationError && error.message === 'invalidIcalUrl') return NextResponse.json({ error: 'invalidIcalUrl', code: 'INVALID_ICAL_URL' }, { status: 400 });
  // T-4767: la cuenta del referidor no existe o no es de huésped.
  if (error instanceof PanelValidationError && error.message === 'invalidReferrerAccount') return NextResponse.json({ error: 'invalidReferrerAccount', code: 'INVALID_REFERRER_ACCOUNT' }, { status: 400 });
  if (error instanceof PanelValidationError && error.message === 'invalidContactEmail') return NextResponse.json({ error: 'invalidContactEmail', code: 'INVALID_CONTACT_EMAIL' }, { status: 400 });
  if (error instanceof PanelValidationError && ['invalidHeroVideo', 'invalidSectionTitles'].includes(error.message)) return NextResponse.json({ error: error.message, code: error.message === 'invalidHeroVideo' ? 'INVALID_HERO_VIDEO' : 'INVALID_SECTION_TITLES' }, { status: 400 });
  // T-5742: CSV de Airbnb vacío, con otro formato o demasiado grande.
  const airbnb: Record<string, string> = { emptyAirbnbCsv: 'EMPTY_AIRBNB_CSV', invalidAirbnbCsv: 'INVALID_AIRBNB_CSV', airbnbCsvTooLarge: 'AIRBNB_CSV_TOO_LARGE', airbnbCsvNotMxn: 'AIRBNB_CSV_NOT_MXN' };
  if (error instanceof PanelValidationError && Object.hasOwn(airbnb, error.message)) return NextResponse.json({ error: error.message, code: airbnb[error.message] }, { status: 400 });
  const denied = accessFailure(error);
  if (denied) return NextResponse.json({ error: denied.message, code: denied.code }, { status: denied.status });
  if (error instanceof PanelValidationError) return NextResponse.json(error.message === 'invalidDestination' ? { error: 'invalidDestination', code: 'INVALID_DESTINATION' } : { error: 'validation' }, { status: 400 });
  if (error && typeof error === 'object' && 'cause' in error && error.cause && typeof error.cause === 'object' && 'code' in error.cause && ['23505', '23P01'].includes(String(error.cause.code))) {
    // 23P01 (T-5209): exclusión de traslapes de BlockDate; otro bloqueo ganó la carrera.
    return NextResponse.json({ error: 'conflict' }, { status: 409 });
  }
  console.error('Error en panel:', error);
  return NextResponse.json({ error: 'error' }, { status: 500 });
}
