'use client';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { propertyLocation } from '@/lib/destinations';
import { cleaningNoticeHref, isCleaningNoticeBooking, noticeDate } from '@/lib/cleaning-notice';

type Prop = { id: string; slug: string; title: string | null; cleaningWhatsapp?: string | null; state?: string | null; destinationCity?: string | null; city?: string | null };
type FeedAlert = { propertyId: string; source: string; error: string; lastSyncedAt: string | null };
type Booking = { id?: string; propertyId: string; start: string; end: string; source: string; icalKind?: string | null; guestName: string | null; manualBlock: boolean; ownBlock: boolean };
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
  // Bloqueo sin huésped: gris neutro Y rayado (no se distingue solo por color, WCAG 1.4.1).
  platformBlock: 'bg-[repeating-linear-gradient(135deg,#e4e1da_0_6px,#d8d4cb_6px_12px)] text-[#3a3833] [--stay-frame:#7a756a] dark:bg-[repeating-linear-gradient(135deg,#34332f_0_6px,#3d3c37_6px_12px)] dark:text-[#ecebe7] dark:[--stay-frame:#d9d6cf]',
};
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
function origin(booking: Booking) { return booking.manualBlock || booking.source === 'host-block' ? 'host' : booking.icalKind === 'cleaning' ? 'cleaning' : booking.icalKind === 'block' ? 'platformBlock' : booking.source === 'manual' ? 'manual' : booking.source === 'airbnb' || booking.source === 'google' ? booking.source : 'external'; }
// T-5704: leyenda corta; los 4 tipos más frecuentes a la vista y el resto detrás de «Ver otros N tipos».
const LEGEND_MAIN = ['airbnb', 'manual', 'platformBlock', 'host'];
const LEGEND_MORE = ['cleaning', 'google', 'external'];
const FEED_NAME: Record<string, string> = { airbnb: 'Airbnb', booking: 'Booking.com', vrbo: 'Vrbo' };
/** T-5704: tramo de una estancia dentro del mes (columna 2 = día 1; la columna 1 es el nombre de la casa). */
export function monthSegment(booking: { start: string; end: string }, monthStart: string, monthEnd: string) {
  const from = booking.start > monthStart ? booking.start : monthStart, to = booking.end < monthEnd ? booking.end : monthEnd;
  if (from >= to) return null;
  const day = (value: string) => Math.round((Date.parse(value + 'T12:00:00Z') - Date.parse(monthStart + 'T12:00:00Z')) / 86400000);
  return { column: day(from) + 2, span: day(to) - day(from) };
}
function iso(d: Date) { return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
function bookingDelDia(bs: Booking[], id: string, day: string) { return bs.find(b=>b.propertyId===id && day>=b.start && day<b.end); }

export default function CalendarBoard({ propiedades, bookings, feedAlerts = [], canSync = false, panelTouchTargets = false }: { propiedades: Prop[]; bookings: Booking[]; feedAlerts?: FeedAlert[]; canSync?: boolean; panelTouchTargets?: boolean }) {
  const t = useTranslations('occupationCalendar'), locale = useLocale(), router = useRouter();
  const [month, setMonth] = useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [selection, setSelection] = useState<{id:string;start:string;end:string}|null>(null);
  const [busy,setBusy] = useState(false), [message,setMessage] = useState('');
  const [detail,setDetail] = useState<{id:string;day:string}|null>(null);
  const [removed,setRemoved] = useState<string[]>([]);
  const [legendOpen,setLegendOpen] = useState(false);
  const visibleBookings=bookings.filter(b=>b.source!=='host-block'||!b.id||!removed.includes(b.id));
  const formatDate=(day:string)=>new Intl.DateTimeFormat(locale,{dateStyle:'medium'}).format(new Date(day+'T12:00:00'));
  function description(booking:Booking) {
    const label=booking.manualBlock||booking.source==='host-block' ? t('hostOrigin') : booking.source==='manual' ? t('directOrigin') : booking.icalKind==='cleaning' ? t('cleaningOrigin') : booking.icalKind==='block' ? t('externalBlock') : t('externalOrigin');
    const guest=booking.source==='manual'&&!booking.manualBlock ? ' · '+t('reservedBy',{name:booking.guestName||t('unknownGuest')}) : '';
    const platform=booking.source==='airbnb'||booking.source==='google' ? ' · '+t(booking.source) : '';
    return label+guest+platform+' · '+t('range',{start:formatDate(booking.start),end:formatDate(booking.end)})+(isUnlockableBlock(booking)?'':' · '+t('readOnly'));
  }
  const year=month.getFullYear(), mes=month.getMonth();
  const days=Array.from({length:new Date(year,mes+1,0).getDate()},(_,i)=>new Date(year,mes,i+1));
  const monthStart=iso(days[0]), monthEnd=iso(new Date(year,mes+1,1));
  // Ajuste de fechas (11-dic): columnas visibles, hoy marcado y fines de semana más claros.
  const today=iso(new Date());
  const isWeekend=(d:Date)=>d.getDay()===0||d.getDay()===6;
  const weekday=(d:Date)=>new Intl.DateTimeFormat(locale,{weekday:'narrow'}).format(d);
  const legendLabel=(source:string)=>t(source==='host'?'hostOrigin':source==='external'?'externalOrigin':source==='manual'?'directOrigin':source==='cleaning'?'cleaningOrigin':source==='platformBlock'?'externalBlock':source);
  const barLabel=(b:Booking)=>{const o=origin(b);return o==='manual'?(b.guestName||t('directOrigin')):o==='cleaning'?t('barCleaning'):o==='platformBlock'?t('barBlock'):o==='host'?t('barHost'):o==='external'?t('barExternal'):t(o);};
  const propertyName=(id:string)=>{const p=propiedades.find(x=>x.id===id);return p?(p.title??p.slug):id;};
  const occupiedNights=(id:string)=>days.filter(d=>bookingDelDia(visibleBookings,id,iso(d))).length;
  const grid={gridTemplateColumns:`var(--name-col) repeat(${days.length}, minmax(var(--day-col), 1fr))`};
  // T-5704 (revisión en celular): días de 40 px en escritorio y 44 px en pantallas táctiles (vertical u horizontal);
  // en pantallas angostas la columna del nombre se encoge para que quepan más días.
  const gridVars='grid [--name-col:minmax(170px,210px)] [--day-col:40px] max-[640px]:[--name-col:104px]'+(panelTouchTargets?' [@media(pointer:coarse)]:[--day-col:44px]':'');
  const detailProperty=detail?propiedades.find(p=>p.id===detail.id):undefined;
  const selectionProperty=selection?propiedades.find(p=>p.id===selection.id):undefined;
  function choose(id:string, day:string) {
    setDetail(null);
    setMessage('');
    if (!selection || selection.id!==id || selection.end || day<=selection.start) { setSelection({id,start:day,end:''}); return; }
    if(visibleBookings.some(b=>b.propertyId===id && b.start<day && b.end>selection.start)){setMessage(t('occupied'));return;}
    setSelection({...selection,end:day});
  }
  async function save() {
    if(!selection?.end)return;
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/properties/'+encodeURIComponent(selection.id)+'/calendar-blocks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({startDate:selection.start,endDate:selection.end})});
      if(!response.ok)throw new Error(t('error'));
      setSelection(null);setMessage(t('saved'));router.refresh();
    } catch(error){setMessage(error instanceof Error?error.message:t('error'));} finally{setBusy(false);}
  }
  async function sync() {
    setBusy(true);setMessage('');
    try{const response=await fetch('/api/ical/sync',{method:'POST'});if(!response.ok)throw new Error(t('error'));const payload=await response.json().catch(()=>({}));setMessage(payload.failedFeeds>0?t('syncedPartial',{count:payload.failedFeeds}):t('synced'));router.refresh();}
    catch(error){setMessage(error instanceof Error?error.message:t('error'));}finally{setBusy(false);}
  }
  async function unlock(booking:Booking) {
    if(busy||!isUnlockableBlock(booking)||!window.confirm(t('unlockConfirm',{start:formatDate(booking.start),end:formatDate(booking.end)})))return;
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/properties/'+encodeURIComponent(booking.propertyId)+'/blocks/'+encodeURIComponent(booking.id!),{method:'DELETE'});
      if(!response.ok)throw new Error(t('unlockError'));
      setRemoved(current=>[...current,booking.id!]);setDetail(null);setMessage(t('unlocked'));router.refresh();
    } catch(error){setMessage(error instanceof Error?error.message:t('unlockError'));}finally{setBusy(false);}
  }
  return <div className="mx-auto max-w-7xl py-6 md:px-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label={t('previous')} onClick={()=>{setMonth(new Date(year,mes-1,1));}} className="h-11 w-11 shrink-0 rounded-full border border-[#8a7f70] dark:border-gray-500">←</button>
        <h2 className="min-w-36 text-center text-lg font-semibold capitalize">{new Intl.DateTimeFormat(locale,{month:'long',year:'numeric'}).format(month)}</h2>
        <button type="button" aria-label={t('next')} onClick={()=>{setMonth(new Date(year,mes+1,1));}} className="h-11 w-11 shrink-0 rounded-full border border-[#8a7f70] dark:border-gray-500">→</button>
        {canSync && <button type="button" onClick={sync} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#8a7f70] bg-white px-4 text-sm font-bold text-[#2b2722] disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>{t(busy?'syncing':'sync')}</button>}
      </div>
    </div>
    {/* T-5704 (Airbnb F3): aviso por calendario externo que no se pudo leer en la última sincronización. */}
    {feedAlerts.length>0&&<div role="alert" className="mb-4 space-y-2 rounded-xl border border-[#8a6a2a] bg-[#f6ecd9] p-3 text-sm text-[#3d2f12] dark:border-[#e6d6b2] dark:bg-[#3a2f17] dark:text-[#f3e6c8]">
      {feedAlerts.map((alert,i)=><div key={alert.propertyId+'-'+i} className="flex flex-wrap items-center gap-3">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/></svg>
        <p className="min-w-0 flex-1"><strong>{t(alert.error==='EMPTY_FEED'?'syncEmpty':'syncFailed',{source:FEED_NAME[alert.source.toLowerCase()]||t('otherFeed'),property:propertyName(alert.propertyId)})}</strong> {t('syncStale')}{alert.lastSyncedAt?' '+t('lastSynced',{date:new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(new Date(alert.lastSyncedAt))}):''}</p>
        {canSync&&i===0&&<button type="button" onClick={sync} disabled={busy} className="min-h-11 rounded-full border border-current px-4 font-bold disabled:opacity-50">{t(busy?'syncing':'retry')}</button>}
      </div>)}
    </div>}
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">{[...LEGEND_MAIN,...(legendOpen?LEGEND_MORE:[])].map(source=><span key={source} className="flex items-center gap-1"><span className={'inline-block h-4 w-6 rounded border-2 border-[color:var(--stay-frame)] '+SOURCE_STYLE[source]}/>{legendLabel(source)}</span>)}
      <button type="button" aria-expanded={legendOpen} onClick={()=>setLegendOpen(open=>!open)} className="min-h-11 rounded-full px-3 underline">{legendOpen?t('legendLess'):t('legendMore',{count:LEGEND_MORE.length})}</button>
    </div>
    <p className="mb-4 text-sm">{t('hint')}</p>
    {message && <p role="status" className={message===t('unlocked')?'fixed inset-x-4 bottom-4 z-50 mx-auto max-w-lg rounded-xl border border-green-700 bg-white p-4 text-green-800 shadow-lg dark:border-green-400 dark:bg-gray-900 dark:text-green-300':'mb-4'}>{message}{message===t('unlocked')&&<button type="button" onClick={()=>setMessage('')} className="ml-3 min-h-11 underline">{t('dismissNotice')}</button>}</p>}
    {/* T-5704: una línea de tiempo para todas las casas (fila = casa, columna = noche). Cada día sigue siendo un botón
        (detalle, bloqueo y teclado); las barras con nombre van encima solo como dibujo (aria-hidden). */}
    {propiedades.length>0&&<div className="overflow-x-auto rounded-2xl border bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <div className="min-w-max">
        <div className={gridVars+' border-b text-center text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300'} style={grid}>
          <div className="sticky left-0 z-20 bg-white px-3 py-2 text-left font-bold dark:bg-gray-900">{t('property')}</div>
          {days.map(d=>{const isToday=iso(d)===today;return <div key={iso(d)} aria-current={isToday?'date':undefined} className={'border-l border-gray-200 py-2 leading-tight dark:border-gray-700 '+(isWeekend(d)?'bg-[#ebe7df] dark:bg-gray-800':'')}><div className={isWeekend(d)?'font-semibold text-gray-800 dark:text-gray-100':''}>{weekday(d)}</div><div className={'mx-auto flex h-7 w-7 items-center justify-center rounded-full text-base font-bold '+(isToday?'bg-[#173440] text-white dark:bg-[#c6d8de] dark:text-[#173440]':'text-gray-900 dark:text-gray-100')}>{d.getDate()}</div></div>;})}
        </div>
        {propiedades.map(p=><div key={p.id} className={gridVars+' relative items-center border-b py-1.5 last:border-b-0 dark:border-gray-700'} style={grid}>
          <div className="sticky left-0 z-20 row-start-1 min-w-0 self-stretch bg-white px-3 py-1 dark:bg-gray-900" style={{gridColumn:1}}>
            <h3 className="line-clamp-2 text-base font-bold leading-tight" title={p.title??p.slug}>{p.title??p.slug}</h3>
            <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-300 sm:text-sm"><span className="sm:hidden" aria-hidden="true">{t('occupiedShort',{count:occupiedNights(p.id),total:days.length})}</span><span className="max-sm:sr-only">{t('occupiedNights',{count:occupiedNights(p.id),total:days.length})}</span></p>
          </div>
          {days.map((d,i)=>{
            const day=iso(d), booking=bookingDelDia(visibleBookings,p.id,day);
            const source=booking?origin(booking):undefined;
            const tooltip=booking ? description(booking) : t('free');
            const selected=selection?.id===p.id && day>=selection.start && day<=(selection.end||selection.start);
            const frame=booking?stayFrame(booking,day):null;
            return <button type="button" key={day} title={booking?undefined:tooltip} aria-label={day+' · '+tooltip} aria-pressed={selected} aria-disabled={busy}
              aria-describedby={booking&&detail?.id===p.id&&detail.day===day?'calendar-info-'+p.id:undefined}
              onMouseEnter={()=>{if(booking)setDetail({id:p.id,day});}}
              onFocus={()=>{if(booking)setDetail({id:p.id,day});}}
              onKeyDown={event=>{if(event.key==='Escape')setDetail(null);}}
              onClick={()=>{if(booking)setDetail({id:p.id,day});else if(!busy)choose(p.id,day);}}
              style={{gridColumn:i+2,gridRow:1,...(frame?{boxShadow:frame.boxShadow}:{})}} data-stay-start={frame?.first||undefined} data-stay-end={frame?.last||undefined}
              className={'h-14 min-w-0 '+(frame?frame.rounded+' ':'rounded-sm ')+(booking?(SOURCE_STYLE[source||'']||'bg-gray-300 text-gray-800 dark:bg-gray-600 dark:text-gray-100'):selected?'bg-green-700 ring-2 ring-green-500':('border border-gray-200 dark:border-gray-700 '+(isWeekend(d)?'bg-[#ebe7df] hover:bg-gray-300 dark:bg-gray-800':'bg-white hover:bg-gray-200 dark:bg-gray-950')+(day===today?' ring-2 ring-inset ring-[#3d6878] dark:ring-[#c6d8de]':'')))}/>;
          })}
          {visibleBookings.filter(b=>b.propertyId===p.id).map((b,i)=>{const seg=monthSegment(b,monthStart,monthEnd);if(!seg||seg.span<2)return null;
            return <div key={'bar-'+(b.id||i)} aria-hidden="true" className={'pointer-events-none z-10 truncate px-2 text-sm font-bold '+SOURCE_STYLE[origin(b)].split(' ').filter(c=>c.includes('text-')).join(' ')} style={{gridColumn:`${seg.column} / span ${seg.span}`,gridRow:1}}>{barLabel(b)}</div>;})}
        </div>)}
      </div>
    </div>}
    {detail&&detailProperty&&(()=>{const p=detailProperty;return <div className="mt-4 min-w-0 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm dark:border-gray-700 dark:bg-gray-950" onKeyDown={event=>{if(event.key==='Escape')setDetail(null);}}>
      <h3 className="mb-2 font-bold">{p.title??p.slug}</h3>
      <div role="tooltip" id={'calendar-info-'+p.id} className="space-y-2 break-words">
        {visibleBookings.filter(b=>b.propertyId===p.id&&detail.day>=b.start&&detail.day<b.end).map((b,i)=><p key={b.id||i}>{description(b)}</p>)}
      </div>
      {/* T-4683: aviso manual a limpieza (wa.me) solo en reservas reales y si la casa tiene número; fuera del tooltip. */}
      {p.cleaningWhatsapp&&visibleBookings.filter(b=>b.propertyId===p.id&&detail.day>=b.start&&detail.day<b.end&&isCleaningNoticeBooking(b)).map((b,i)=>{
        const href=cleaningNoticeHref(p.cleaningWhatsapp!,t('cleaningNoticeMessage',{property:p.title||p.slug,location:propertyLocation(p)||'—',start:noticeDate(b.start,locale),end:noticeDate(b.end,locale)}));
        return href&&<a key={'notice-'+(b.id||i)} href={href} target="_blank" rel="noopener noreferrer" aria-label={t('cleaningNotice')+' · '+formatDate(b.start)+' – '+formatDate(b.end)} className="mt-2 mr-2 inline-flex min-h-11 items-center rounded-full bg-[#25D366] px-4 font-bold text-black">{t('cleaningNotice')}</a>;
      })}
      {/* T-4738: enlace a la vista privada de la reserva (desglose de precio); solo reservas reales. */}
      {visibleBookings.filter(b=>b.propertyId===p.id&&detail.day>=b.start&&detail.day<b.end&&isCleaningNoticeBooking(b)&&b.id).map(b=>
        <a key={'detail-'+b.id} href={`/${locale}/panel/reservas/${encodeURIComponent(b.id!)}`} className="mt-2 mr-2 inline-flex min-h-11 items-center underline text-green-800 dark:text-green-300">{t('bookingDetail')} · {formatDate(b.start)} – {formatDate(b.end)}</a>)}
      <div className="mt-3 flex flex-wrap gap-3">
        {visibleBookings.filter(b=>b.propertyId===p.id&&detail.day>=b.start&&detail.day<b.end&&isUnlockableBlock(b)).map(b=><button key={b.id} type="button" disabled={busy} onClick={()=>unlock(b)} className="min-h-11 rounded-full border border-green-700 px-4 text-green-800 disabled:opacity-50 dark:border-green-400 dark:text-green-300">{t(busy?'unlocking':'unlock')} · {formatDate(b.start)} → {formatDate(b.end)}</button>)}
        <button type="button" onClick={()=>setDetail(null)} className="min-h-11 px-3 underline">{t('closeDetails')}</button>
      </div>
    </div>;})()}
    {selection&&selectionProperty&&<div className="mt-4 flex flex-wrap items-center gap-3"><strong>{selectionProperty.title??selectionProperty.slug}</strong><span>{selection.start} → {selection.end||'…'}</span>
      <button type="button" disabled={busy||!selection.end} onClick={save} className="min-h-11 rounded-full bg-green-700 px-4 text-white disabled:opacity-50">{t(busy?'saving':'block')}</button>
      <button type="button" disabled={busy} onClick={()=>setSelection(null)} className="min-h-11 px-3 underline">{t('cancel')}</button></div>}
    {!propiedades.length&&<p>{t('empty')}</p>}
  </div>;
}
