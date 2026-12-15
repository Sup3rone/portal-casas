import 'server-only';
// T-6169: consulta del CEP (Comprobante Electrónico de Pago) en el portal público de Banxico.
// Port a TypeScript de cuenca-mx/cep-python (MIT, cep/client.py y cep/transferencia.py): un POST de formulario a
// valida.do y, con la misma cookie de sesión, un GET a descarga.do?formato=XML|PDF. Sin captcha real (la librería manda
// captcha=c) ni navegador. Si Banxico cambia el formulario o pone captcha, la consulta falla y el cobro pasa a revisión
// manual: nada se da por pagado sin CEP.
// Banxico solo dice «encontrado» o «no encontrado» con TODOS los datos (fecha, clave, bancos, cuenta y monto): un monto
// o una cuenta distintos se ven igual que un pago que aún no aparece.

const BASE_URL = () => process.env.CEP_BASE_URL || 'https://www.banxico.org.mx/cep';
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_14_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/75.0.3770.142 Safari/537.36';
const TIMEOUT_MS = 20_000;

// Textos de Banxico (sin acentos: la página puede llegar en Latin-1 o en UTF-8).
const NOT_FOUND = ['pago con la informaci', 'ha recibido una orden de pago que cumpla con el criterio'];
const NO_CEP = 'proporcionada se identific';
const MAX_REQUESTS = 'ximo de consultas';

export type CepQuery = { date: string; trackingKey: string; senderBank: string; receiverBank: string; account: string; amountCents: number };
export type CepTransfer = {
  operationDate: string; time: string; trackingKey: string; amountCents: number; concept: string;
  beneficiary: { bank: string; name: string; account: string }; sender: { bank: string; name: string; account: string };
};
export type CepOutcome =
  | { kind: 'found'; transfer: CepTransfer; xml: string; pdf: Uint8Array | null }
  | { kind: 'not_found' } | { kind: 'not_available' } | { kind: 'limit' } | { kind: 'error'; message: string };

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => name[0] === '#'
    ? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
    : entities[name.toLowerCase()] ?? match);
}
function attributes(xml: string, tag: string) {
  const element = new RegExp(`<${tag}\\b([^>]*)>`).exec(xml);
  if (!element) return null;
  const attrs: Record<string, string> = {};
  for (const [, name, value] of element[1].matchAll(/([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g)) attrs[name] = decodeEntities(value);
  return attrs;
}
/** "3414.95" → 341495; null si no es un monto. */
export function pesosToCents(value: string | undefined) {
  if (!value || !/^\d+(\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Lee el XML del CEP. null si no tiene la forma esperada. */
export function parseCepXml(xml: string): CepTransfer | null {
  const root = attributes(xml, 'SPEI_Tercero'), beneficiary = attributes(xml, 'Beneficiario'), sender = attributes(xml, 'Ordenante');
  const amountCents = pesosToCents(beneficiary?.MontoPago);
  if (!root || !beneficiary || !sender || amountCents === null || !beneficiary.Cuenta) return null;
  return {
    operationDate: root.FechaOperacion ?? '', time: root.Hora ?? '', trackingKey: root.claveRastreo ?? '', amountCents,
    concept: beneficiary.Concepto ?? '',
    beneficiary: { bank: beneficiary.BancoReceptor ?? '', name: beneficiary.Nombre ?? '', account: beneficiary.Cuenta },
    sender: { bank: sender.BancoEmisor ?? '', name: sender.Nombre ?? '', account: sender.Cuenta ?? '' },
  };
}

const text = (bytes: ArrayBuffer) => new TextDecoder('latin1').decode(bytes);

export async function consultCep(query: CepQuery): Promise<CepOutcome> {
  const [year, month, day] = query.date.split('-');
  const form = new URLSearchParams({
    tipoCriterio: 'T', captcha: 'c', tipoConsulta: '1', receptorParticipante: '0',
    fecha: `${day}-${month}-${year}`, criterio: query.trackingKey, emisor: query.senderBank, receptor: query.receiverBank,
    cuenta: query.account, monto: (query.amountCents / 100).toFixed(2),
  });
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const validation = await fetch(`${BASE_URL()}/valida.do`, {
      method: 'POST', body: form, signal, redirect: 'follow',
      headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!validation.ok) return { kind: 'error', message: `valida.do HTTP ${validation.status}` };
    const page = text(await validation.arrayBuffer());
    if (page.includes(MAX_REQUESTS)) return { kind: 'limit' };
    if (page.includes(NO_CEP)) return { kind: 'not_available' };
    if (NOT_FOUND.some(message => page.includes(message))) return { kind: 'not_found' };
    // La descarga usa la sesión que abrió valida.do (cookie JSESSIONID y compañía).
    const cookie = validation.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const download = (format: 'XML' | 'PDF') => fetch(`${BASE_URL()}/descarga.do?formato=${format}`, {
      signal, headers: { 'User-Agent': USER_AGENT, ...(cookie ? { Cookie: cookie } : {}) },
    });
    const xmlResponse = await download('XML');
    if (!xmlResponse.ok) return { kind: 'error', message: `descarga XML HTTP ${xmlResponse.status}` };
    const xml = new TextDecoder('utf-8').decode(await xmlResponse.arrayBuffer()); // el XML declara UTF-8
    if (xml.includes(MAX_REQUESTS)) return { kind: 'limit' };
    const transfer = parseCepXml(xml);
    if (!transfer) return { kind: 'error', message: 'CEP con formato inesperado' };
    // El PDF es para consultarlo; sin él el pago igual queda validado por el XML.
    const pdfResponse = await download('PDF').catch(() => null);
    const pdf = pdfResponse?.ok && pdfResponse.headers.get('content-type')?.includes('pdf') ? new Uint8Array(await pdfResponse.arrayBuffer()) : null;
    return { kind: 'found', transfer, xml, pdf };
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message.slice(0, 200) : 'error' };
  }
}
