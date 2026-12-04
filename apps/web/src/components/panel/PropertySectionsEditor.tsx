'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import type { EditorialSection, SectionName } from '@/lib/property-sections';
import { panelRequest, savedKey, savedKeys, buttonClass, inputClass } from './request';
import { AutoTranslationHint, AutoTranslationControl } from './AutoTranslation';
import { sectionOrder, sectionModules, type ModuleName } from '@/lib/section-modules';
import styles from './PropertySectionsEditor.module.css';

// T-5704: en escritorio el riel de secciones se acopla bajo el menú lateral del panel (#panel-side-slot) en lugar de
// ocupar una columna a la derecha. Sin ese hueco (móvil, otra página) se queda en su sitio, plegable.
function RailDock({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const update = () => setSlot(media.matches ? document.getElementById('panel-side-slot') : null);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return slot ? createPortal(children, slot) : <>{children}</>;
}

const moduleId = (propertyId: string, name: ModuleName) => `property-module-${encodeURIComponent(propertyId)}-${name}`;

type Photo = { id: string; url: string; order: number; type: string };
// Descontinuado en UI, vivo en BD; no se vacía heroMediaId al guardar narrativa.
const SECTION_HERO_PICKER_ENABLED = false;
const titles = { destino: 'destino', amenidades: 'amenidades', habitaciones: 'habitaciones', lugar: 'enLugar', advertencias: 'advertencias' } as const;

// T-5072: saved = lo que hay en BD (remonta los textos tras guardar y ver la traducción); autoTranslated = campos en/fr automáticos.
function SectionForm({ propertyId, name, value, saved, photos, enabled, onDraft, onSaved, revealed, autoTranslated }: { propertyId: string; name: SectionName; value?: EditorialSection; saved?: EditorialSection; photos: Photo[]; enabled: boolean; onDraft: (value: Partial<EditorialSection>) => void; onSaved: () => void; revealed: boolean; autoTranslated: string[] }) {
  const t = useTranslations('panelSections'), details = useTranslations('details'), panel = useTranslations('panel'), router = useRouter();
  const [hero, setHero] = useState(value?.heroMediaId || ''), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const selected = photos.find(photo => photo.id === hero);
  const [photoIds, setPhotoIds] = useState<string[]>(value?.photoMediaIds || []);
  // T-5708: la cuadrícula de fotos queda plegada; se ven solo las elegidas y se despliega para seleccionar.
  const [pickerOpen, setPickerOpen] = useState(false);
  const gridId = `${moduleId(propertyId, name)}-photos`;
  const chosen = photoIds.map(id => photos.find(photo => photo.id === id)).filter((photo): photo is Photo => Boolean(photo));
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    setBusy(true); setMessage('');
    try {
      const body = { descriptionEs: String(form.get('descriptionEs') || '').trim() || null,
        descriptionEn: String(form.get('descriptionEn') || '').trim() || null,
        descriptionFr: String(form.get('descriptionFr') || '').trim() || null, heroMediaId: hero || null, photoMediaIds: photoIds.length ? photoIds : null };
      const result = await panelRequest(`/api/properties/${encodeURIComponent(propertyId)}/sections/${name}`, 'PUT', body);
      onSaved(); setMessage(savedKey(result)); router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'error'); }
    finally { setBusy(false); }
  }
  return <form data-revealed={revealed} id={moduleId(propertyId, name)} aria-describedby={`${moduleId(propertyId, name)}-state`} onSubmit={submit} className={`${styles.module} space-y-4 rounded-2xl border bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-xl font-semibold">{details(titles[name])}</h3>
      <span id={`${moduleId(propertyId, name)}-state`} role="status" className={styles.state}>{t(enabled ? 'active' : 'inactive')}</span></div>
    <div className="space-y-4">
    <AutoTranslationHint />
    <div className="grid gap-4 md:grid-cols-3">{(['descriptionEs', 'descriptionEn', 'descriptionFr'] as const).map(field =>
      <label key={`${field}:${saved?.[field] ?? ''}`} className="block text-sm">{t(field)}<textarea name={field} maxLength={10000} rows={5} defaultValue={value?.[field] || ''} onChange={event => onDraft({ [field]: event.target.value })} disabled={busy} className={inputClass} /><AutoTranslationControl auto={autoTranslated.includes(field)} target={field !== 'descriptionEs'} /></label>)}</div>
    {SECTION_HERO_PICKER_ENABLED && <><label className="block text-sm">{t('hero')}<select value={hero} onChange={event => setHero(event.target.value)} disabled={busy} className={inputClass}>
      <option value="">{t('noImage')}</option>
      {hero && !selected && <option value={hero}>{t('unavailable')}</option>}
      {photos.map(photo => <option key={photo.id} value={photo.id}>{t('photoOrder', { order: photo.order })} · {photo.id}</option>)}
    </select></label>
    {selected && <Image src={selected.url} alt={t('preview')} width={200} height={140} unoptimized className="h-36 w-52 max-w-full rounded-lg object-cover" />}
    <div className="flex flex-wrap gap-3">{photos.map(photo => <button key={photo.id} type="button" disabled={busy}
      aria-pressed={hero === photo.id} onClick={() => setHero(photo.id)} className="rounded-lg border p-2 dark:border-gray-700">
      <Image src={photo.url} alt={t('photoOrder', { order: photo.order })} width={80} height={56} unoptimized className="h-14 w-20 rounded object-cover" />
      <span className="text-sm">{t('photoOrder', { order: photo.order })}</span>
    </button>)}</div></>}
    {!photos.length && <p className="text-sm text-gray-600 dark:text-gray-300">{t('noPhotos')}</p>}
    <fieldset disabled={busy} className="space-y-3">
      <legend>{t('sectionPhotos')}</legend><p className="text-sm">{t('sectionPhotosHint')}</p>
      <div className="flex flex-wrap items-center gap-3">
        {chosen.length ? chosen.map((photo, index) => <figure key={photo.id} className="relative">
          <Image src={photo.url} alt={t('photoOrder', { order: photo.order })} width={96} height={64} unoptimized className="h-16 w-24 rounded-lg object-cover" />
          <figcaption className={styles.photoBadge}>{index + 1}</figcaption>
        </figure>) : <p className="text-sm text-gray-600 dark:text-gray-300">{t('categoryPhotosInUse')}</p>}
      </div>
      {photos.length > 0 && <div className="flex flex-wrap gap-2">
        <button type="button" aria-expanded={pickerOpen} aria-controls={gridId} onClick={() => setPickerOpen(open => !open)} className={buttonClass}>{t(pickerOpen ? 'photosDone' : 'choosePhotos')}</button>
        {photoIds.length > 0 && <button type="button" onClick={() => { setPhotoIds([]); onDraft({ photoMediaIds: [] }); }} className={buttonClass}>{t('clearPhotos')}</button>}
      </div>}
      <div id={gridId} data-open={pickerOpen} className={`${styles.photoGrid} flex flex-wrap gap-3`}>{photos.map(photo => <label key={photo.id} className="rounded-lg border p-2 dark:border-gray-700">
        <input type="checkbox" value={photo.id} checked={photoIds.includes(photo.id)} disabled={!photoIds.includes(photo.id) && photoIds.length >= 2}
          onChange={event => { const next = event.target.checked ? [...photoIds, photo.id] : photoIds.filter(id => id !== photo.id); setPhotoIds(next); onDraft({ photoMediaIds: next }); }} />
        <Image src={photo.url} alt={t('photoOrder', { order: photo.order })} width={80} height={56} unoptimized className="h-14 w-20 rounded object-cover" />
        <span className="text-sm">{t('photoOrder', { order: photo.order })}{photoIds.includes(photo.id) ? ` · ${photoIds.indexOf(photo.id) + 1}` : ''}</span>
      </label>)}</div>
    </fieldset>
    <button type="submit" disabled={busy} className={buttonClass}>{panel(busy ? 'saving' : 'save')}</button>
    {message && <p role={savedKeys.has(message) ? 'status' : 'alert'}>{panel(message)}</p>}
    </div>
  </form>;
}

export default function PropertySectionsEditor({ propertyId, sections, media, modules, order: savedOrder, autoTranslated = {} }: { propertyId: string; sections: EditorialSection[]; media: Photo[]; modules?: Record<ModuleName, boolean>; order?: ModuleName[] | null; autoTranslated?: Partial<Record<SectionName, string[]>> }) {
  const t = useTranslations('panelSections'), details = useTranslations('details'), panel = useTranslations('panel'), router = useRouter();
  const [enabled, setEnabled] = useState(modules || sectionModules({}, sections, media));
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [railOpen, setRailOpen] = useState(false);
  const [order, setOrder] = useState(sectionOrder(savedOrder));
  const [drafts, setDrafts] = useState<Partial<Record<SectionName, Partial<EditorialSection>>>>({});
  const [revealed, setRevealed] = useState<ModuleName | null>(null);
  const label = (name: ModuleName) => details(name === 'mapa' ? 'locationSection' : name === 'reserva' ? 'reservar' : titles[name]);
  function navigate(event: React.MouseEvent<HTMLAnchorElement>, name: ModuleName) {
    event.preventDefault();
    if (!enabled[name]) return;
    document.getElementById(moduleId(propertyId, name))?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
  }
  async function toggle(name: ModuleName) {
    if (name === 'reserva' || busy) return;
    // Captura también traducciones que rellenan los campos directamente en el DOM.
    if (enabled[name] && name !== 'mapa' && typeof document !== 'undefined') {
      const element = document.getElementById(moduleId(propertyId, name));
      if (element?.tagName === 'FORM') {
        const form = new FormData(element as HTMLFormElement);
        setDrafts(current => ({ ...current, [name]: { ...current[name], descriptionEs: String(form.get('descriptionEs') || ''), descriptionEn: String(form.get('descriptionEn') || ''), descriptionFr: String(form.get('descriptionFr') || '') } }));
      }
    }
    const next = { ...enabled, [name]: !enabled[name] };
    setEnabled(next);
    setBusy(true); setMessage('');
    try {
      await panelRequest(`/api/properties/${encodeURIComponent(propertyId)}`, 'PATCH', { sectionsEnabled: next });
      setMessage('saved'); router.refresh();
      if (next[name]) {
        setRevealed(name);
        if (typeof window !== 'undefined') requestAnimationFrame(() => {
          const element = document.getElementById(moduleId(propertyId, name));
          const rect = element?.getBoundingClientRect();
          if (rect && (rect.bottom <= 0 || rect.top >= window.innerHeight)) element?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
        });
      }
    } catch (error) { setEnabled(enabled); setMessage(error instanceof Error ? error.message : 'error'); }
    finally { setBusy(false); }
  }
  async function move(name: ModuleName, target: ModuleName) {
    if (busy || name === 'reserva' || target === 'reserva' || name === target) return;
    const next = order.filter(item => item !== name);
    next.splice(order.indexOf(target), 0, name);
    setOrder(next); setBusy(true); setMessage('');
    try {
      await panelRequest(`/api/properties/${encodeURIComponent(propertyId)}`, 'PATCH', { sectionsOrder: next });
      setMessage('saved'); router.refresh();
    } catch (error) { setOrder(order); setMessage(error instanceof Error ? error.message : 'error'); }
    finally { setBusy(false); }
  }
  function moveWithKeyboard(name: ModuleName, target: ModuleName) {
    void move(name, target);
    requestAnimationFrame(() => document.getElementById(`rail-${moduleId(propertyId, name)}`)?.focus({ preventScroll: true }));
  }
  const photos = media.filter(photo => photo.type === 'PHOTO');
  return <section className={styles.editor}><h2 className="mb-4 text-2xl font-semibold">{t('title')}</h2>
    <div className={styles.layout}>
    <RailDock><aside className={styles.rail}>
      <p className={styles.dockTitle}>{t('title')}</p>
      <button type="button" aria-expanded={railOpen} aria-controls={`modules-rail-${encodeURIComponent(propertyId)}`} onClick={() => setRailOpen(open => !open)} className={`${styles.menuButton} ${buttonClass}`}>{t('title')}</button>
      <div id={`modules-rail-${encodeURIComponent(propertyId)}`} className={styles.railBody} data-open={railOpen}>
        <p className={styles.hint}>{t('modulesHint')}</p>
        <nav aria-label={t('title')}><ul className={styles.list}>
          {order.map((name, index) => <li key={name} data-module={name} className={styles.railItem} draggable={!busy && name !== 'reserva'}
            onDragStart={event => { if (name === 'reserva' || busy) { event.preventDefault(); return; } event.dataTransfer.setData('application/x-property-module', name); event.dataTransfer.effectAllowed = 'move'; }}
            onDragOver={event => { if (!busy && name !== 'reserva') event.preventDefault(); }}
            onDrop={event => { event.preventDefault(); const source = event.dataTransfer.getData('application/x-property-module'); if (order.includes(source as ModuleName)) void move(source as ModuleName, name); }}>
            <a id={`rail-${moduleId(propertyId, name)}`} href={enabled[name] ? `#${moduleId(propertyId, name)}` : undefined} aria-disabled={!enabled[name]} tabIndex={enabled[name] ? undefined : -1} onClick={event => navigate(event, name)} className={styles.moduleLink} title={name === 'reserva' ? undefined : t('dragHint')}>{label(name)}</a>
            <button type="button" aria-label={label(name)} aria-pressed={enabled[name]} disabled={busy || name === 'reserva'} title={name === 'reserva' ? t('reservationRequired') : undefined} onClick={() => { void toggle(name); }} className={styles.switchButton}>
              <span aria-hidden="true" className={styles.track}><span className={styles.knob}>{name === 'reserva' ? '🔒' : ''}</span></span><span className="sr-only">{t(enabled[name] ? 'active' : 'inactive')}</span>
            </button>
            {name !== 'reserva' && <div className={styles.moveControls}>
              <button type="button" aria-label={t('moveUp', { section: label(name) })} disabled={busy || index === 0} onClick={() => moveWithKeyboard(name, order[index - 1])}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>
              <button type="button" aria-label={t('moveDown', { section: label(name) })} disabled={busy || index >= order.length - 2} onClick={() => moveWithKeyboard(name, order[index + 1])}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
            </div>}
          </li>)}
        </ul></nav>
        <p className={styles.footnote}>{t('reservationRequired')}</p>
      </div>
      {message && <p role={savedKeys.has(message) ? 'status' : 'alert'} className="mt-2 px-3 text-sm">{panel(message)}</p>}
    </aside></RailDock>
    <div className="min-w-0 space-y-4">
    <p role="status" className={styles.state}>{t('visibleCount', { active: order.filter(name => enabled[name]).length, inactive: order.filter(name => !enabled[name]).length })}</p>
    {order.filter(name => enabled[name]).map(name => name !== 'mapa' && name !== 'reserva' ? <SectionForm key={name} name={name} propertyId={propertyId} value={{ ...sections.find(section => section.section === name), ...drafts[name] } as EditorialSection} saved={sections.find(section => section.section === name)} autoTranslated={autoTranslated[name] ?? []} onSaved={() => setDrafts(current => { const next = { ...current }; delete next[name]; return next; })} photos={photos} enabled={enabled[name]} revealed={revealed === name} onDraft={value => setDrafts(current => ({ ...current, [name]: { ...current[name], ...value } }))} /> : <section key={name} data-revealed={revealed === name} id={moduleId(propertyId, name)} aria-describedby={`${moduleId(propertyId, name)}-state`} className={`${styles.module} space-y-4 rounded-2xl border bg-white p-6 dark:border-gray-700 dark:bg-gray-900`}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-xl font-semibold">{details(name === 'mapa' ? 'locationSection' : 'reservar')}</h3>
        <span id={`${moduleId(propertyId, name)}-state`} role="status" className={styles.state}>{t(enabled[name] ? 'active' : 'inactive')}</span></div>
      {name === 'reserva' ? <p className="text-sm">{t('reservationRequired')}</p> : enabled[name] && <p className="text-sm">{t('mapFieldsHint')}</p>}
    </section>)}
    </div>
    </div>
  </section>;
}
