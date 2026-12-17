'use client';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { propertyLocation } from '@/lib/destinations';
import { cleaningNoticeHref, isCleaningNoticeBooking, noticeDate } from '@/lib/cleaning-notice';
import { stayNights as pricedNights } from '@/lib/stay-quote';
import type { CalendarPricing } from '@/lib/calendar-pricing';

type Prop = { id: string; slug: string; title: string | null; cleaningWhatsapp?: string | null; state?: string | null; destinationCity?: string | null; city?: string | null; /** Calendario de esa casa en Airbnb, si tiene su iCal conectado. */ airbnbCalendarHref?: string | null };
type FeedAlert = { propertyId: string; source: string; error: string; lastSyncedAt: string | null };
/** Fila del calendario (lib/occupation-calendar.ts, CalendarEntry). Los campos nuevos son opcionales: sin ellos se ve como antes. */
type Booking = { id?: string; propertyId: string; start: string; end: string; source: string; icalKind?: string | null; guestName: string | null;
  guestSource?: 'manual' | 'inquiry' | 'account' | 'airbnb' | null; confirmationCode?: string | null; referredBy?: string | null; registeredBy?: string | null;
  manualBlock: boolean; ownBlock: boolean; blockId?: string; blockedBy?: string | null; hold?: boolean; holdFor?: string | null; createdAt?: string | null };
type Detail = { id: string; day: string; left?: number; top?: number; bottom?: number };
// T-5677 (revisión de ruido visual, paleta «Mar» elegida por el usuario): rellenos mate claros con texto oscuro,
// sin rojos ni rosas. Antes: rose-500/blue-500 con texto blanco (3.67:1 y 3.68:1, no pasaban WCAG AA).
// Contraste texto/relleno medido ≥ 8.9:1 (claro) y ≥ 8.4:1 (oscuro). --stay-frame = tono oscuro del marco por tipo.
const SOURCE_STYLE: Record<string, string> = {
  airbnb: 'bg-[#c6d8de] text-[#173440] [--stay-frame:#3d6878] dark:bg-[#24414b] dark:text-[#dcecf1] dark:[--stay-frame:#c6d8de]',
  manual: 'bg-[#e3d3c4] text-[#3b2a20] [--stay-frame:#654838] dark:bg-[#4a3a2e] dark:text-[#f3e7dc] dark:[--stay-frame:#e3d3c4]',
  cleaning: 'bg-[#d3dfc9] text-[#24331a] [--stay-frame:#5b7346] dark:bg-[#33432a] dark:text-[#e2ecd9] dark:[--stay-frame:#d3dfc9]',
  google: 'bg-[#d6d2e2] text-[#2a2540] [--stay-frame:#5e5680] dark:bg-[#37324a] dark:text-[#e8e4f2] dark:[--stay-frame:#d6d2e2]',
  host: 'bg-[#e6d6b2] text-[#3d2f12] [--stay-frame:#8a6a2a] dark:bg-[#4d3d1c] dark:text-[#f3e6c8] dark:[--stay-frame:#e6d6b2]',
  external: 'bg-[#d9d6cf] text-[#2b2a27] [--stay-frame:#6b675e] dark:bg-[#3d3c38] dark:text-[#ecebe7] dark:[--stay-frame:#d9d6cf]',
  // Bloqueo de la plataforma (no se sabe si hay huésped): gris neutro Y rayado (no se distingue solo por color, WCAG 1.4.1).
  platformBlock: 'bg-[repeating-linear-gradient(135deg,#e4e1da_0_6px,#d8d4cb_6px_12px)] text-[#3a3833] [--stay-frame:#7a756a] dark:bg-[repeating-linear-gradient(135deg,#34332f_0_6px,#3d3c37_6px_12px)] dark:text-[#ecebe7] dark:[--stay-frame:#d9d6cf]',
};
// Un apartado del vendedor es un bloqueo del portal: mismo color que el bloqueo manual, otro texto.
SOURCE_STYLE.hold = SOURCE_STYLE.host;
/**
 * T-5677: marco por estancia. Cada día ocupado lleva borde arriba/abajo; el de entrada, borde izquierdo grueso y
 * el de la última noche, borde derecho grueso (y sus esquinas redondeadas). Así dos estancias seguidas del mismo
 * color se leen como bloques separados.
 * Ajuste de fechas (11-dic): los días intermedios llevan una raya fina a la izquierda para contar las noches.
 */
export function stayFrame(booking: { start: string; end: string }, day: string) {
  const next = new Date(day + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
  const first = day === booking.start, last = next.toISOString().slice(0, 10) === booking.end;
  const color = 'var(--stay-frame, rgba(0,0,0,0.5))';
  const boxShadow = [`inset 0 2px 0 ${color}`, `inset 0 -2px 0 ${color}`,
    ...(first ? [`inset 5px 0 0 ${color}`] : [`inset 1px 0 0 color-mix(in srgb, ${color} 45%, transparent)`]),
    ...(last ? [`inset -5px 0 0 ${color}`] : [])].join(', ');
  const rounded = first && last ? 'rounded-lg' : first ? 'rounded-l-lg rounded-r-none' : last ? 'rounded-r-lg rounded-l-none' : 'rounded-none';
  return { first, last, boxShadow, rounded };
}
export function isUnlockableBlock(booking: Booking) { return booking.source === 'host-block' && Boolean(booking.id); }
/** Se puede quitar desde el calendario: el «host-block» de Booking o cualquier bloqueo de BlockDate (manual o apartado). */
export function isRemovableBlock(booking: Booking) { return isUnlockableBlock(booking) || Boolean(booking.blockId); }
function origin(booking: Booking) { return booking.hold ? 'hold' : booking.manualBlock || booking.source === 'host-block' ? 'host' : booking.icalKind === 'cleaning' ? 'cleaning' : booking.icalKind === 'block' ? 'platformBlock' : booking.source === 'manual' ? 'manual' : booking.source === 'airbnb' || booking.source === 'google' ? booking.source : 'external'; }
// T-5704: leyenda corta; los 4 tipos más frecuentes a la vista y el resto detrás de «Ver otros N tipos».
const LEGEND_MAIN = ['airbnb', 'manual', 'platformBlock', 'host'];
const LEGEND_MORE = ['cleaning', 'google', 'external'];
const FEED_NAME: Record<string, string> = { airbnb: 'Airbnb', booking: 'Booking.com', vrbo: 'Vrbo' };
const CARD_ID = 'calendar-card', CARD_WIDTH = 360, CARD_HEIGHT = 380;
/** T-5704: tramo de una estancia dentro del mes (columna 2 = día 1; la columna 1 es el nombre de la casa). */
export function monthSegment(booking: { start: string; end: string }, monthStart: string, monthEnd: string) {
  const from = booking.start > monthStart ? booking.start : monthStart, to = booking.end < monthEnd ? booking.end : monthEnd;
  if (from >= to) return null;
  const day = (value: string) => Math.round((Date.parse(value + 'T12:00:00Z') - Date.parse(monthStart + 'T12:00:00Z')) / 86400000);
  return { column: day(from) + 2, span: day(to) - day(from) };
}
/** Noches de una estancia: la salida no cuenta. */
export function stayNights(booking: { start: string; end: string }) {
  return Math.round((Date.parse(booking.end + 'T12:00:00Z') - Date.parse(booking.start + 'T12:00:00Z')) / 86400000);
}
function iso(d: Date) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function bookingDelDia(bs: Booking[], id: string, day: string) { return bs.find(b => b.propertyId === id && day >= b.start && day < b.end); }
/**
 * Varias ocupaciones en el mismo día (p. ej. un apartado del portal y, encima, las mismas fechas bloqueadas en Airbnb):
 * se pinta la que dice quién. Primero lo que registra el portal, al final el «no disponible» de la plataforma.
 * La tarjeta las lista todas, en este mismo orden.
 */
const DAY_PRIORITY: Record<string, number> = { manual: 0, airbnb: 1, google: 1, external: 1, hold: 2, host: 3, cleaning: 4, platformBlock: 5 };
export function byDayPriority(a: Booking, b: Booking) { return (DAY_PRIORITY[origin(a)] ?? 9) - (DAY_PRIORITY[origin(b)] ?? 9); }
/** Tramos seguidos de la misma ocupación dentro del mes (columna 2 = día 1): así dos barras nunca se enciman. */
function dayRuns(winners: (Booking | undefined)[]) {
  const runs: { booking: Booking; column: number; span: number }[] = [];
  winners.forEach((booking, i) => { if (!booking) return; const last = runs[runs.length - 1];
    if (last && last.booking === booking && last.column + last.span === i + 2) last.span++; else runs.push({ booking, column: i + 2, span: 1 }); });
  return runs;
}
const monthKey = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
const removalKey = (b: Booking) => b.blockId ?? b.id;
const dayKey = (id: string, day: string) => id + '|' + day;

/**
 * Efectos del navegador, aparte del tablero para que este siga siendo una función que solo usa useState (así lo
 * ejercitan las pruebas offline). «Hoy» se calcula en el cliente: en el servidor (UTC) ya es mañana desde las 18:00 de México.
 * Con la tarjeta abierta: Escape o un clic fuera la cierran, y el foco entra a la tarjeta.
 */
/**
 * Sync Airbnb, fase C: «Anotar quién rentó» dentro de la tarjeta. Componente aparte (con su propio estado) para no
 * mover el orden de useState del tablero. Se ofrece cuando ningún dato dice quién es, o para cambiar lo anotado.
 */
function GuestNameForm({ booking, onSaved }: { booking: Booking; onSaved: (message: string) => void }) {
  const t = useTranslations('occupationCalendar');
  const noted = booking.guestSource === 'manual' ? booking.guestName ?? '' : '';
  const [open, setOpen] = useState(false), [value, setValue] = useState(noted), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function save(name: string) {
    setBusy(true); setError('');
    try {
      const target = booking.blockId ? { blockId: booking.blockId } : { bookingId: booking.id };
      const response = await fetch(`/api/properties/${encodeURIComponent(booking.propertyId)}/calendar-guest`, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...target, name }) });
      if (!response.ok) throw new Error(response.status === 400 ? 'guestNameInvalid' : 'error');
      setOpen(false); onSaved(t(name.trim() ? 'guestSaved' : 'guestRemoved'));
    } catch (failure) { setError(t(failure instanceof Error && failure.message === 'guestNameInvalid' ? 'guestNameInvalid' : 'error')); }
    finally { setBusy(false); }
  }
  if (!open) return <button type="button" onClick={() => { setValue(noted); setOpen(true); }} className="min-h-11 rounded-full border border-[#8a7f70] px-4 font-bold dark:border-gray-500">{t(noted ? 'editGuest' : 'annotateGuest')}</button>;
  return <form className="w-full space-y-2" onSubmit={event => { event.preventDefault(); void save(value); }}>
    <label className="block space-y-1 text-sm"><span className="font-semibold">{t('guestNameLabel')}</span>
      <input data-autofocus="" value={value} maxLength={80} autoComplete="off" onChange={event => setValue(event.target.value)}
        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base dark:border-gray-600 dark:bg-gray-900" /></label>
    {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={busy || !value.trim()} className="min-h-11 rounded-full bg-green-700 px-4 font-bold text-white disabled:opacity-50">{t('saveGuest')}</button>
      <button type="button" disabled={busy} onClick={() => setOpen(false)} className="min-h-11 rounded-full border border-[#8a7f70] px-4 font-bold dark:border-gray-500">{t('cancelGuest')}</button>
      {noted && <button type="button" disabled={busy} onClick={() => void save('')} className="min-h-11 rounded-full border border-[#8a7f70] px-4 font-bold dark:border-gray-500">{t('removeGuest')}</button>}
    </div>
  </form>;
}

/** T-6269 (V10): al llegar al final de los meses se cargan 3 más (el botón «Ver más meses» queda de respaldo). */
function AutoMore({ onMore, enabled }: { onMore: () => void; enabled: boolean }) {
  const node = useRef<HTMLDivElement>(null), more = useRef(onMore);
  useEffect(() => { more.current = onMore; });
  useEffect(() => {
    if (!enabled || !node.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) more.current(); }, { rootMargin: '200px 0px' });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [enabled]);
  return <div ref={node} aria-hidden="true" className="h-px" />;
}

function BoardEffects({ open, onClose, onToday }: { open: boolean; onClose: () => void; onToday: (day: string) => void }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    onToday(iso(new Date()));
    // El mes no cabe entero en pantalla: al abrir, la columna de hoy queda a la vista (sin mover la página en vertical).
    const frame = requestAnimationFrame(() => {
      const column = document.querySelector<HTMLElement>('[data-calendar-root] [aria-current="date"]'), scroller = column?.closest<HTMLElement>('[data-calendar-scroll]');
      if (column && scroller) scroller.scrollLeft = Math.max(0, column.offsetLeft - scroller.clientWidth / 2);
    });
    return () => cancelAnimationFrame(frame);
  }, [onToday]);
  useEffect(() => {
    if (!open) return;
    document.getElementById(CARD_ID)?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close.current(); };
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      // El clic en otro día ocupado cambia la tarjeta (lo maneja el propio día); cualquier otro clic fuera la cierra.
      if (target && !target.closest('#' + CARD_ID) && !target.closest('[data-calendar-day][aria-haspopup]')) close.current();
    };
    document.addEventListener('keydown', onKey); document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [open]);
  return null;
}

export default function CalendarBoard({ propiedades, bookings, feedAlerts = [], canSync = false, panelTouchTargets = false, airbnbNamesHint = false, layout = 'timeline', pricing = {} }: { propiedades: Prop[]; bookings: Booking[]; feedAlerts?: FeedAlert[]; canSync?: boolean; panelTouchTargets?: boolean; /** El dueño puede subir su CSV de Airbnb: se le dice dónde. */ airbnbNamesHint?: boolean ; layout?: 'timeline' | 'month'; pricing?: CalendarPricing }) {
  const t = useTranslations('occupationCalendar'), locale = useLocale(), router = useRouter();
  // El orden de estos useState lo usan las pruebas offline (month = 0, detail = 4): lo nuevo va al final.
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selection, setSelection] = useState<{ id: string; start: string; end: string } | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [legendOpen, setLegendOpen] = useState(false);
  const [today, setToday] = useState('');
  const [airbnbReminder, setAirbnbReminder] = useState<string | null>(null);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);
  // T-6269 (V10): vista por mes de una casa (layout="month"): casa elegida y cuántos meses se ven (de 3 en 3, tope 36).
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [monthsShown, setMonthsShown] = useState(3);
  const visibleBookings = bookings.filter(b => !isRemovableBlock(b) || !removed.includes(removalKey(b)!)).sort(byDayPriority);
  const formatDate = (day: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(day + 'T12:00:00'));
  const longDate = (day: string) => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(day + 'T12:00:00'));
  const isStay = (b: Booking) => isCleaningNoticeBooking(b);
  function description(booking: Booking) {
    const kind = origin(booking);
    const label = kind === 'hold' ? t('holdOrigin') : kind === 'host' ? (booking.blockId ? t('blocked') : t('hostOrigin')) : booking.source === 'manual' ? t('directOrigin') : kind === 'cleaning' ? t('cleaningOrigin') : kind === 'platformBlock' ? t('externalBlock') : t('externalOrigin');
    const who = kind === 'hold' ? (booking.holdFor ? ' · ' + t('heldFor', { name: booking.holdFor }) : '')
      : kind === 'host' ? (booking.ownBlock ? ' · ' + t('blockedByYou') : booking.blockedBy ? ' · ' + t('blockedBy', { name: booking.blockedBy }) : '')
      : kind === 'manual' ? ' · ' + t('reservedBy', { name: booking.guestName || t('unknownGuest') })
      : isStay(booking) && booking.guestName ? ' · ' + t('reservedBy', { name: booking.guestName }) : '';
    const platform = booking.source === 'airbnb' || booking.source === 'google' ? ' · ' + t(booking.source) : '';
    return label + who + platform + ' · ' + t('range', { start: formatDate(booking.start), end: formatDate(booking.end) }) + (isRemovableBlock(booking) ? '' : ' · ' + t('readOnly'));
  }
  const year = month.getFullYear(), mes = month.getMonth();
  const days = Array.from({ length: new Date(year, mes + 1, 0).getDate() }, (_, i) => new Date(year, mes, i + 1));
  // Ajuste de fechas (11-dic): columnas visibles, hoy marcado y fines de semana más claros. «Hoy» llega del cliente (BoardEffects).
  const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;
  const weekday = (d: Date) => new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(d);
  const monthName = (d: Date) => { const name = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(d); return name.charAt(0).toUpperCase() + name.slice(1); };
  // Salto directo de mes: un año atrás y año y medio adelante desde hoy (más el mes en pantalla si quedó fuera).
  const base = new Date();
  const jumpMonths = Array.from({ length: 31 }, (_, i) => new Date(base.getFullYear(), base.getMonth() - 12 + i, 1));
  if (!jumpMonths.some(d => monthKey(d) === monthKey(month))) { jumpMonths.push(month); jumpMonths.sort((a, b) => a.getTime() - b.getTime()); }
  const currentMonth = monthKey(base) === monthKey(month);
  const legendLabel = (source: string) => t(source === 'host' ? 'hostOrigin' : source === 'external' ? 'externalOrigin' : source === 'manual' ? 'directOrigin' : source === 'cleaning' ? 'cleaningOrigin' : source === 'platformBlock' ? 'externalBlock' : source);
  // Etiqueta de la barra: primero QUIÉN (huésped o cliente del apartado); si no se sabe, el tipo.
  // En la barra el nombre va primero: si el tramo es corto y se recorta, lo que se pierde es el tipo, no quién.
  const barLabel = (b: Booking) => { const o = origin(b); if (b.guestSource === 'manual' && b.guestName && o !== 'cleaning') return b.guestName; return o === 'hold' ? (b.holdFor ? t('barHeldFor', { name: b.holdFor }) : t('barHold')) : o === 'manual' ? (b.guestName || t('directOrigin')) : o === 'cleaning' ? t('barCleaning') : o === 'platformBlock' ? t('barBlock') : o === 'host' ? t('barHost') : isStay(b) && b.guestName ? b.guestName : o === 'external' ? t('barExternal') : t(o); };
  const propertyName = (id: string) => { const p = propiedades.find(x => x.id === id); return p ? (p.title ?? p.slug) : id; };
  const grid = { gridTemplateColumns: `var(--name-col) repeat(${days.length}, minmax(var(--day-col), 1fr))` };
  // T-5704 (revisión en celular): días de 40 px en escritorio y 44 px en pantallas táctiles (vertical u horizontal);
  // en pantallas angostas la columna del nombre se encoge para que quepan más días.
  const gridVars = 'grid [--name-col:minmax(170px,210px)] [--day-col:40px] max-[640px]:[--name-col:104px]' + (panelTouchTargets ? ' [@media(pointer:coarse)]:[--day-col:44px]' : '');
  const detailProperty = detail ? propiedades.find(p => p.id === detail.id) : undefined;
  const detailBookings = detail ? visibleBookings.filter(b => b.propertyId === detail.id && detail.day >= b.start && detail.day < b.end) : [];
  const selectionProperty = selection ? propiedades.find(p => p.id === selection.id) : undefined;
  /** Abre la tarjeta junto al día pulsado. Sin elemento (pruebas) o en celular no se calcula posición: va bajo el calendario u hoja inferior. */
  function openCard(id: string, day: string, cell?: HTMLElement | null) {
    const root = cell?.closest<HTMLElement>('[data-calendar-root]');
    if (!cell || !root || window.innerWidth < 640) { setDetail({ id, day }); return; }
    const at = cell.getBoundingClientRect(), box = root.getBoundingClientRect();
    const width = Math.min(CARD_WIDTH, box.width - 16);
    const left = Math.max(8, Math.min(at.left - box.left, box.width - width - 8));
    const above = at.bottom + CARD_HEIGHT > window.innerHeight && at.top > CARD_HEIGHT;
    setDetail(above ? { id, day, left, bottom: box.bottom - at.top + 8 } : { id, day, left, top: at.bottom - box.top + 8 });
  }
  function closeCard() {
    if (detail && typeof document !== 'undefined') document.querySelector<HTMLElement>(`[data-calendar-day="${dayKey(detail.id, detail.day)}"]`)?.focus({ preventScroll: true });
    setDetail(null);
  }
  function choose(id: string, day: string) {
    setDetail(null);
    setMessage(''); setAirbnbReminder(null); setOwnerNotice(null);
    if (!selection || selection.id !== id || selection.end || day <= selection.start) { setSelection({ id, start: day, end: '' }); return; }
    if (visibleBookings.some(b => b.propertyId === id && b.start < day && b.end > selection.start)) { setMessage(t('occupied')); return; }
    setSelection({ ...selection, end: day });
  }
  async function save() {
    if (!selection?.end) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/properties/' + encodeURIComponent(selection.id) + '/calendar-blocks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ startDate: selection.start, endDate: selection.end }) });
      if (!response.ok) throw new Error(t('error'));
      const payload = await response.json().catch(() => ({}));
      setOwnerNotice(typeof payload.ownerNotice === 'string' ? payload.ownerNotice : null);
      // Airbnb tarda ~3 h en leer el bloqueo exportado: se ofrece bloquearlo también allá ya.
      setSelection(null); setMessage(t('saved')); setAirbnbReminder(selectionProperty?.airbnbCalendarHref ?? null); router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : t('error')); } finally { setBusy(false); }
  }
  async function sync() {
    setBusy(true); setMessage('');
    try { const response = await fetch('/api/ical/sync', { method: 'POST' }); if (!response.ok) throw new Error(t('error')); const payload = await response.json().catch(() => ({})); setMessage(payload.failedFeeds > 0 ? t('syncedPartial', { count: payload.failedFeeds }) : t('synced')); router.refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : t('error')); } finally { setBusy(false); }
  }
  async function unlock(booking: Booking) {
    if (busy || !isRemovableBlock(booking) || !window.confirm(t('unlockConfirm', { start: formatDate(booking.start), end: formatDate(booking.end) }))) return;
    setBusy(true); setMessage('');
    try {
      // Dos orígenes de bloqueo: BlockDate (hecho en este calendario o «Apartar») y el «host-block» de Booking.
      const path = booking.blockId ? '/calendar-blocks/' + encodeURIComponent(booking.blockId) : '/blocks/' + encodeURIComponent(booking.id!);
      const response = await fetch('/api/properties/' + encodeURIComponent(booking.propertyId) + path, { method: 'DELETE' });
      if (!response.ok) throw new Error(t('unlockError'));
      setRemoved(current => [...current, removalKey(booking)!]); setDetail(null); setMessage(t('unlocked')); router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : t('unlockError')); } finally { setBusy(false); }
  }
  const round = 'h-11 w-11 shrink-0 rounded-full border border-[#8a7f70] dark:border-gray-500';
  const chosen = propiedades.find(p => p.id === chosenId) ?? propiedades[0];
  // Mismo mapeo de idioma que formatMoney (booking-breakdown): pesos con $ y coma de miles en español.
  const money = (value: number) => new Intl.NumberFormat(locale === 'en' ? 'en-GB' : locale === 'fr' ? 'fr-FR' : 'es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(value);
  /** Precio de la noche de ese día con la regla de la cotización; null = sin tarifa; undefined = casa de renta anual. */
  function nightPrice(id: string, day: string) {
    const rates = pricing[id];
    if (rates === null) return undefined;
    if (!rates) return null;
    const next = new Date(day + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
    return pricedNights(day, next.toISOString().slice(0, 10), rates)?.[0]?.price ?? null;
  }
  function pickProperty(id: string) { setChosenId(id); setSelection(null); setDetail(null); setMessage(''); }
  function monthView() {
    if (!chosen) return null;
    const months = Array.from({ length: monthsShown }, (_, i) => new Date(year, mes + i, 1));
    const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2024, 0, 1 + i)));
    return <div className="space-y-6">
      <fieldset>
        <legend className="mb-2 font-bold">{t('chooseProperty')}</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {propiedades.map(p => <button key={p.id} type="button" aria-pressed={p.id === chosen.id} onClick={() => pickProperty(p.id)}
            className={'min-h-11 rounded-xl border px-3 py-2 text-left ' + (p.id === chosen.id ? 'border-2 border-[#2b2722] bg-[#ede5dc] dark:border-gray-100 dark:bg-gray-800' : 'border-[#d9c5b6] bg-white dark:border-gray-700 dark:bg-gray-900')}>
            <span className="block font-bold leading-tight">{p.title ?? p.slug}</span>
            {propertyLocation(p) && <span className="block text-xs text-gray-600 dark:text-gray-300">{propertyLocation(p)}</span>}
          </button>)}
        </div>
      </fieldset>
      <div>
        <h2 className="text-2xl font-bold">{chosen.title ?? chosen.slug}</h2>
        {pricing[chosen.id] !== null && <p className="text-sm text-gray-600 dark:text-gray-300">{t('pricePerNight')} — {t('priceNote')}</p>}
      </div>
      {months.map(start => {
        const y = start.getFullYear(), m = start.getMonth(), total = new Date(y, m + 1, 0).getDate();
        const lead = (new Date(y, m, 1).getDay() + 6) % 7; // lunes primero
        const cells = Array.from({ length: total }, (_, i) => iso(new Date(y, m, i + 1)));
        const winners = cells.map(day => bookingDelDia(visibleBookings, chosen.id, day));
        const busyCount = winners.filter(Boolean).length;
        return <section key={monthKey(start)} aria-labelledby={'month-' + monthKey(start)} className="rounded-2xl border bg-white p-2 shadow-sm dark:border-gray-700 dark:bg-gray-900 sm:p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 px-1">
            <h3 id={'month-' + monthKey(start)} className="text-xl font-bold">{monthName(start)}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-300">{t('monthCounts', { free: total - busyCount, busy: busyCount })}</p>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-gray-600 dark:text-gray-300 sm:text-sm" aria-hidden="true">
            {weekdays.map(name => <div key={name} className="py-1">{name}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: lead }, (_, i) => <div key={'lead-' + i} aria-hidden="true" />)}
            {cells.map((day, i) => {
              const booking = winners[i], source = booking ? origin(booking) : undefined;
              const past = Boolean(today) && day < today, isToday = day === today;
              const price = booking ? undefined : nightPrice(chosen.id, day);
              const selected = selection?.id === chosen.id && day >= selection.start && day <= (selection.end || selection.start);
              const label = booking ? description(booking) : price === undefined ? t('free') : price === null ? t('free') + ' · ' + t('noRate') : t('free') + ' · ' + money(price);
              return <button type="button" key={day} data-calendar-day={dayKey(chosen.id, day)} aria-pressed={selected} aria-disabled={busy}
                aria-label={longDate(day) + ' · ' + label + (past ? ' · ' + t('pastDay') : '')} title={label}
                aria-current={isToday ? 'date' : undefined}
                aria-haspopup={booking ? 'dialog' : undefined} aria-expanded={booking ? detail?.id === chosen.id && detail.day === day : undefined}
                onClick={event => { if (booking) openCard(chosen.id, day, event?.currentTarget); else if (!busy) choose(chosen.id, day); }}
                className={'flex min-h-16 min-w-0 flex-col items-start justify-between rounded-lg border p-1 text-left sm:min-h-20 sm:p-2 '
                  + (booking ? (SOURCE_STYLE[source || ''] || 'bg-gray-300 text-gray-800 dark:bg-gray-600 dark:text-gray-100') + ' border-[color:var(--stay-frame)] border-2'
                    : selected ? 'border-2 border-[#2b2722] bg-[#ede5dc] dark:border-gray-100 dark:bg-gray-700' : 'border-gray-200 bg-white hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-900 dark:hover:bg-gray-800')
                  + (past ? ' opacity-60' : '')}>
                <span className="flex w-full items-center justify-between gap-1">
                  <span className={'flex h-6 min-w-6 items-center justify-center rounded-full text-sm font-bold ' + (isToday ? 'bg-[#173440] px-1 text-white dark:bg-[#c6d8de] dark:text-[#173440]' : '')}>{Number(day.slice(8))}</span>
                  {isToday && <span className="hidden text-xs sm:inline">{t('today')}</span>}
                </span>
                {booking ? <span className="line-clamp-2 w-full text-[11px] font-semibold leading-tight sm:text-xs">{barLabel(booking)}</span>
                  : price === undefined ? null
                  : <span className={'w-full text-xs leading-tight sm:text-sm ' + (price === null ? 'text-gray-600 dark:text-gray-300' : 'font-semibold')}>{price === null ? t('noRate') : money(price)}</span>}
              </button>;
            })}
          </div>
        </section>;
      })}
      <div className="flex flex-col items-center gap-2">
        {monthsShown < 36 ? <>
          <AutoMore enabled={monthsShown < 36} onMore={() => setMonthsShown(count => Math.min(36, count + 3))} />
          <button type="button" onClick={() => setMonthsShown(count => Math.min(36, count + 3))} className="min-h-11 rounded-full border border-[#8a7f70] px-5 font-bold dark:border-gray-500">{t('moreMonths')}</button>
        </> : <p className="text-sm">{t('monthLimit')}</p>}
      </div>
    </div>;
  }
  return <div data-calendar-root="" className="relative mx-auto max-w-7xl py-6 md:px-4">
    <BoardEffects open={Boolean(detail)} onClose={closeCard} onToday={setToday} />
    <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label={t('previous')} onClick={() => { setDetail(null); setMonth(new Date(year, mes - 1, 1)); }} className={round}>←</button>
        <h2 className="sr-only" aria-live="polite">{monthName(month)}</h2>
        <select aria-label={t('monthPicker')} value={monthKey(month)} onChange={event => { const [y, m] = event.target.value.split('-').map(Number); setDetail(null); setMonth(new Date(y, m - 1, 1)); }}
          className="h-11 min-w-44 rounded-xl border border-[#8a7f70] bg-white px-3 text-lg font-semibold text-[#2b2722] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100">
          {jumpMonths.map(d => <option key={monthKey(d)} value={monthKey(d)}>{monthName(d)}</option>)}
        </select>
        <button type="button" aria-label={t('next')} onClick={() => { setDetail(null); setMonth(new Date(year, mes + 1, 1)); }} className={round}>→</button>
        <button type="button" disabled={currentMonth} onClick={() => { setDetail(null); setMonth(new Date(base.getFullYear(), base.getMonth(), 1)); }} className="min-h-11 rounded-full border border-[#8a7f70] px-4 text-sm font-bold disabled:opacity-50 dark:border-gray-500">{t('today')}</button>
        {canSync && <button type="button" onClick={sync} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#8a7f70] bg-white px-4 text-sm font-bold text-[#2b2722] disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" /></svg>{t(busy ? 'syncing' : 'sync')}</button>}
      </div>
    </div>
    {/* T-5704 (Airbnb F3): aviso por calendario externo que no se pudo leer en la última sincronización. */}
    {feedAlerts.length > 0 && <div role="alert" className="mb-4 space-y-2 rounded-xl border border-[#8a6a2a] bg-[#f6ecd9] p-3 text-sm text-[#3d2f12] dark:border-[#e6d6b2] dark:bg-[#3a2f17] dark:text-[#f3e6c8]">
      {feedAlerts.map((alert, i) => <div key={alert.propertyId + '-' + i} className="flex flex-wrap items-center gap-3">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 17h.01" /></svg>
        <p className="min-w-0 flex-1"><strong>{t(alert.error === 'EMPTY_FEED' ? 'syncEmpty' : 'syncFailed', { source: FEED_NAME[alert.source.toLowerCase()] || t('otherFeed'), property: propertyName(alert.propertyId) })}</strong> {t('syncStale')}{alert.lastSyncedAt ? ' ' + t('lastSynced', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(alert.lastSyncedAt)) }) : ''}</p>
        {canSync && i === 0 && <button type="button" onClick={sync} disabled={busy} className="min-h-11 rounded-full border border-current px-4 font-bold disabled:opacity-50">{t(busy ? 'syncing' : 'retry')}</button>}
      </div>)}
    </div>}
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">{[...LEGEND_MAIN, ...(legendOpen ? LEGEND_MORE : [])].map(source => <span key={source} className="flex items-center gap-1"><span className={'inline-block h-4 w-6 rounded border-2 border-[color:var(--stay-frame)] ' + SOURCE_STYLE[source]} />{legendLabel(source)}</span>)}
      <button type="button" aria-expanded={legendOpen} onClick={() => setLegendOpen(open => !open)} className="min-h-11 rounded-full px-3 underline">{legendOpen ? t('legendLess') : t('legendMore', { count: LEGEND_MORE.length })}</button>
    </div>
    <p className="mb-4 max-w-prose text-sm text-gray-600 dark:text-gray-300">{t('hintCard')} {t('hint')}</p>
    {/* T-5704: una línea de tiempo para todas las casas (fila = casa, columna = noche). Cada día sigue siendo un botón
        (tarjeta, bloqueo y teclado); las barras con nombre van encima solo como dibujo (aria-hidden). */}
    {layout === 'month' && monthView()}
    {layout !== 'month' && propiedades.length > 0 && <div data-calendar-scroll="" onScroll={() => { if (detail?.left != null) setDetail(null); }} className="overflow-x-auto rounded-2xl border bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <div className="min-w-max">
        <div className={gridVars + ' border-b text-center text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300'} style={grid}>
          <div className="sticky left-0 z-20 bg-white px-3 py-2 text-left font-bold dark:bg-gray-900">{t('property')}</div>
          {days.map(d => { const isToday = iso(d) === today; return <div key={iso(d)} aria-current={isToday ? 'date' : undefined} className={'border-l border-gray-200 py-2 leading-tight dark:border-gray-700 ' + (isWeekend(d) ? 'bg-[#ebe7df] dark:bg-gray-800' : '')}>
            <div className={isWeekend(d) ? 'font-semibold text-gray-800 dark:text-gray-100' : ''}>{weekday(d)}</div>
            <div className={'mx-auto flex h-7 w-7 items-center justify-center rounded-full text-base font-bold ' + (isToday ? 'bg-[#173440] text-white dark:bg-[#c6d8de] dark:text-[#173440]' : 'text-gray-900 dark:text-gray-100')}>{d.getDate()}{isToday && <span className="sr-only"> · {t('today')}</span>}</div>
          </div>; })}
        </div>
        {propiedades.map(p => { const winners = days.map(d => bookingDelDia(visibleBookings, p.id, iso(d))), nights = winners.filter(Boolean).length; return <div key={p.id} className={gridVars + ' relative items-center border-b py-1.5 last:border-b-0 dark:border-gray-700'} style={grid}>
          <div className="sticky left-0 z-20 row-start-1 min-w-0 self-stretch bg-white px-3 py-1 dark:bg-gray-900" style={{ gridColumn: 1 }}>
            <h3 className="line-clamp-2 text-base font-bold leading-tight" title={p.title ?? p.slug}>{p.title ?? p.slug}</h3>
            <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-300 sm:text-sm"><span className="sm:hidden" aria-hidden="true">{t('occupiedShort', { count: nights, total: days.length })}</span><span className="max-sm:sr-only">{t('occupiedNights', { count: nights, total: days.length })}</span></p>
            <span aria-hidden="true" className="mt-1 block h-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"><span className="block h-full rounded-full bg-[#654838] dark:bg-[#e5c4ad]" style={{ width: Math.round(nights / days.length * 100) + '%' }} /></span>
          </div>
          {days.map((d, i) => {
            const day = iso(d), booking = winners[i];
            const source = booking ? origin(booking) : undefined;
            const tooltip = booking ? description(booking) : t('free');
            const selected = selection?.id === p.id && day >= selection.start && day <= (selection.end || selection.start);
            const frame = booking ? stayFrame(booking, day) : null;
            const open = Boolean(booking && detail?.id === p.id && detail.day >= booking.start && detail.day < booking.end);
            const free = 'border border-gray-200 dark:border-gray-700 ' + (isWeekend(d) ? 'bg-[#ebe7df] hover:bg-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700' : 'bg-white hover:bg-gray-200 dark:bg-gray-950 dark:hover:bg-gray-800');
            return <button type="button" key={day} data-calendar-day={dayKey(p.id, day)} title={tooltip} aria-label={day + ' · ' + tooltip} aria-pressed={selected} aria-disabled={busy}
              aria-haspopup={booking ? 'dialog' : undefined} aria-expanded={booking ? detail?.id === p.id && detail.day === day : undefined}
              onKeyDown={event => { if (event.key === 'Escape') setDetail(null); }}
              onClick={event => { if (booking) openCard(p.id, day, event?.currentTarget); else if (!busy) choose(p.id, day); }}
              style={{ gridColumn: i + 2, gridRow: 1, ...(frame ? { boxShadow: frame.boxShadow } : {}), ...(open ? { filter: 'brightness(0.9) saturate(1.35)' } : {}) }} data-stay-start={frame?.first || undefined} data-stay-end={frame?.last || undefined}
              className={'h-14 min-w-0 ' + (frame ? frame.rounded + ' cursor-pointer ' : 'rounded-sm ') + (booking ? (SOURCE_STYLE[source || ''] || 'bg-gray-300 text-gray-800 dark:bg-gray-600 dark:text-gray-100') : selected ? 'bg-green-700 ring-2 ring-green-500' : free + (day === today ? ' ring-2 ring-inset ring-[#3d6878] dark:ring-[#c6d8de]' : ''))} />;
          })}
          {dayRuns(winners).map(({ booking: b, ...seg }) => { if (seg.span < 2) return null;
            return <div key={'bar-' + (removalKey(b) || '') + '-' + seg.column} aria-hidden="true" className={'pointer-events-none z-10 w-0 min-w-full truncate px-2 text-sm font-bold ' + SOURCE_STYLE[origin(b)].split(' ').filter(c => c.includes('text-')).join(' ')} style={{ gridColumn: `${seg.column} / span ${seg.span}`, gridRow: 1 }}>{barLabel(b)}</div>; })}
        </div>; })}
      </div>
    </div>}
    {/* Tarjeta emergente del día pulsado: quién rentó (o quién bloqueó), fechas, noches y acciones. En escritorio se
        ancla al día; en celular es una hoja inferior. Escape y clic fuera la cierran (BoardEffects). */}
    {detail && detailProperty && (() => { const p = detailProperty, anchored = detail.left != null;
      return <>
        <div aria-hidden="true" className="fixed inset-0 z-40 bg-black/40 sm:hidden" />
        <div id={CARD_ID} role="dialog" aria-label={t('cardTitle', { property: p.title ?? p.slug })} onKeyDown={event => { if (event.key === 'Escape') closeCard(); }}
          style={{ ...(anchored ? { '--card-left': detail.left + 'px', '--card-top': detail.top != null ? detail.top + 'px' : 'auto', '--card-bottom': detail.bottom != null ? detail.bottom + 'px' : 'auto' } as React.CSSProperties : {}), boxShadow: '0 18px 48px rgb(40 28 20 / 28%)' }}
          className={'fixed inset-x-2 bottom-2 z-50 max-h-[82vh] min-w-0 overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-700 dark:bg-gray-900 sm:z-30 sm:max-h-none sm:w-[22.5rem] sm:max-w-[calc(100%-1rem)] ' + (anchored ? 'sm:absolute sm:inset-auto sm:left-[var(--card-left)] sm:top-[var(--card-top)] sm:bottom-[var(--card-bottom)]' : 'sm:static sm:mt-4')}>
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 pt-2.5 text-sm font-semibold text-gray-600 dark:text-gray-300">{p.title ?? p.slug}</p>
            <button type="button" data-autofocus="" aria-label={t('closeDetails')} onClick={closeCard} className="h-11 w-11 shrink-0 rounded-full text-xl leading-none">×</button>
          </div>
          <div className="space-y-4 divide-y divide-gray-200 break-words dark:divide-gray-700">
            {detailBookings.map((b, i) => { const kind = origin(b), stay = isStay(b), nights = stayNights(b);
              const noted = b.guestSource === 'manual' && !!b.guestName && kind !== 'cleaning';
              const headline = noted ? b.guestName : kind === 'hold' ? (b.holdFor ? t('heldFor', { name: b.holdFor }) : t('barHold'))
                : kind === 'host' ? (b.ownBlock ? t('blockedByYou') : b.blockedBy ? t('blockedBy', { name: b.blockedBy }) : t('hostOrigin'))
                : kind === 'cleaning' ? t('barCleaning') : kind === 'platformBlock' ? t('barBlock')
                : b.guestName || (b.source === 'airbnb' ? t('airbnbGuest') : t('noGuestName'));
              const typeLabel = kind === 'hold' ? t('holdOrigin') : kind === 'host' ? t('blocked') : legendLabel(kind);
              const note = noted ? t('guestNoted') : b.guestSource === 'inquiry' ? t('guestFromInquiry') : b.guestSource === 'airbnb' ? t('guestFromAirbnb')
                : stay && !b.guestName && b.source === 'airbnb' ? t('airbnbNameUnknown')
                // Un «no disponible» de la plataforma no prueba que no haya huésped: se dice lo que se sabe.
                : kind === 'platformBlock' ? t('platformBlockNote') : null;
              const href = stay && p.cleaningWhatsapp ? cleaningNoticeHref(p.cleaningWhatsapp, t('cleaningNoticeMessage', { property: p.title || p.slug, location: propertyLocation(p) || '—', start: noticeDate(b.start, locale), end: noticeDate(b.end, locale) })) : null;
              const rows: [string, string][] = [[t(stay ? 'checkIn' : 'blockFrom'), longDate(b.start)], [t(stay ? 'checkOut' : 'blockUntil'), longDate(b.end)], [t('nightsLabel'), t('nights', { count: nights })],
                ...(b.confirmationCode ? [[t('confirmationCode'), b.confirmationCode] as [string, string]] : []),
                ...(b.referredBy ? [[t('referredBy'), b.referredBy] as [string, string]] : []),
                ...(b.registeredBy ? [[t('registeredBy'), b.registeredBy] as [string, string]] : []),
                ...(b.createdAt ? [[t('createdOn'), new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(b.createdAt))] as [string, string]] : [])];
              return <section key={removalKey(b) || i} className="pt-3 first:pt-0">
                <p className="flex items-center gap-2 text-xs font-semibold text-gray-600 dark:text-gray-300"><span aria-hidden="true" className={'inline-block h-3 w-5 shrink-0 rounded-sm border-2 border-[color:var(--stay-frame)] ' + SOURCE_STYLE[kind]} />{typeLabel}</p>
                <h3 className="mt-1 text-xl font-bold leading-snug">{headline}</h3>
                {note && <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{note}{stay && !b.guestName && b.source === 'airbnb' && airbnbNamesHint && <> <a href={`/${locale}/panel/ingresos`} className="font-semibold underline">{t('airbnbNameHint')}</a></>}</p>}
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                  {rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-gray-600 dark:text-gray-300">{label}</dt><dd className="text-right font-semibold">{value}</dd></div>)}
                </dl>
                {!isRemovableBlock(b) && <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">{t('readOnly')}</p>}
                <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
                  {/* T-4738: enlace a la vista privada de la reserva (desglose de precio); solo reservas reales. */}
                  {isCleaningNoticeBooking(b)&&b.id&&<a key={'detail-'+b.id} href={`/${locale}/panel/reservas/${encodeURIComponent(b.id)}`} className="inline-flex min-h-11 items-center rounded-full border border-[#8a7f70] px-4 font-bold dark:border-gray-500">{t('bookingDetail')}</a>}
                  {/* T-4683: aviso manual a limpieza (wa.me) solo en reservas reales y si la casa tiene número. */}
                  {href && <a href={href} target="_blank" rel="noopener noreferrer" aria-label={t('cleaningNotice') + ' · ' + formatDate(b.start) + ' – ' + formatDate(b.end)} className="inline-flex min-h-11 items-center rounded-full bg-[#25D366] px-4 font-bold text-black">{t('cleaningNotice')}</a>}
                  {/* Sync Airbnb, fase C: anotar quién rentó cuando ningún dato lo dice (o cambiar lo anotado). */}
                {kind !== 'cleaning' && (b.id || b.blockId) && (!b.guestName || b.guestSource === 'manual') && <GuestNameForm key={'guest-' + removalKey(b)} booking={b} onSaved={text => { setMessage(text); router.refresh(); }} />}
                {isRemovableBlock(b) && <button type="button" disabled={busy} onClick={() => unlock(b)} className="min-h-11 rounded-full border border-green-700 px-4 font-bold text-green-800 disabled:opacity-50 dark:border-green-400 dark:text-green-300">{t(busy ? 'unlocking' : 'unlock')}</button>}
                </div>
              </section>; })}
          </div>
        </div>
      </>; })()}
    {/* Avisos y bloqueo en curso: flotan abajo para que se vean sin bajar hasta el final de la lista de casas. */}
    {(message || airbnbReminder || ownerNotice || (selection && selectionProperty)) && <div className="pointer-events-none fixed inset-x-3 bottom-3 z-30 flex flex-col items-center gap-2 max-md:bottom-[calc(5rem+env(safe-area-inset-bottom))]">
      {message && <p role="status" style={{ boxShadow: '0 12px 32px rgb(40 28 20 / 22%)' }} className="pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl border border-gray-300 bg-white px-4 py-2 text-sm dark:border-gray-600 dark:bg-gray-900"><span className="min-w-0">{message}</span><button type="button" onClick={() => setMessage('')} className="min-h-11 shrink-0 px-3 underline">{t('dismissNotice')}</button></p>}
      {(airbnbReminder || ownerNotice) && <p role="status" style={{ boxShadow: '0 12px 32px rgb(40 28 20 / 22%)' }} className="pointer-events-auto flex max-w-lg flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-[#8a6a2a] bg-[#f6ecd9] px-4 py-2 text-sm text-[#3d2f12] dark:border-[#e6d6b2] dark:bg-[#3a2f17] dark:text-[#f3e6c8]">
        <span className="min-w-0 flex-1">{t('airbnbDelay')}</span>
        {ownerNotice && <a href={ownerNotice} target="_blank" rel="noopener noreferrer" className="min-h-11 inline-flex shrink-0 items-center font-bold underline">{t('airbnbNotifyOwner')}</a>}
        {airbnbReminder && <a href={airbnbReminder} target="_blank" rel="noopener noreferrer" className="min-h-11 inline-flex shrink-0 items-center font-bold underline">{t('airbnbOpen')}</a>}
        <button type="button" onClick={() => { setAirbnbReminder(null); setOwnerNotice(null); }} className="min-h-11 shrink-0 px-3 underline">{t('dismissNotice')}</button></p>}
      {selection && selectionProperty && <div style={{ boxShadow: '0 12px 32px rgb(40 28 20 / 22%)' }} className="pointer-events-auto flex max-w-2xl flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-2xl border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-600 dark:bg-gray-900">
        <p className="min-w-0"><strong>{selectionProperty.title ?? selectionProperty.slug}</strong><br />{selection.end ? t('selectionRange', { start: formatDate(selection.start), end: formatDate(selection.end), count: stayNights(selection) }) : t('selectionStart', { start: formatDate(selection.start) })}</p>
        <div className="flex gap-2">
          <button type="button" disabled={busy || !selection.end} onClick={save} className="min-h-11 rounded-full bg-green-700 px-4 font-bold text-white disabled:opacity-50">{t(busy ? 'saving' : 'block')}</button>
          <button type="button" disabled={busy} onClick={() => setSelection(null)} className="min-h-11 px-3 underline">{t('cancel')}</button>
        </div>
      </div>}
    </div>}
    {!propiedades.length && <p>{t('empty')}</p>}
  </div>;
}
