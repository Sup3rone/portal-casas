'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import type { PanelProperty } from '@/lib/panel-resources';
import { panelRequest, savedKey, inputClass, buttonClass } from './request';
import MapsLocationInput from './MapsLocationInput';
import { AutoTranslationHint, AutoTranslationControl } from './AutoTranslation';
import { usePropertyRentalType } from './PropertyRentalType';
import { DESTINATION_STATES, citiesByState, isDestinationValue, type DestinationState } from '@/lib/destinations';
import { airbnbListingId, provisionalTitle } from '@/lib/ical-link';

// T-5072: autoTranslated = campos en/fr cuyo texto actual es la traducción automática (etiqueta junto al campo).
// T-5707: formId para los botones del asistente de alta (PropertyWizard); data-step / data-lang dicen a qué paso e
// idioma pertenece cada campo (en la edición no tienen efecto).
export default function PropertyForm({ property, autoTranslated = [], formId }: { property?: PanelProperty; autoTranslated?: string[]; formId?: string }) {
  const t = useTranslations('panel'), router = useRouter();
  const rental = usePropertyRentalType();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const ical = useTranslations('icalFeeds');
  const [icalUrl, setIcalUrl] = useState(''), [icalSource, setIcalSource] = useState('airbnb'); // T-4739: solo en el alta
  const listingId = airbnbListingId(icalUrl);
  const validDestination = property && isDestinationValue(property);
  const [state, setState] = useState<DestinationState | ''>(validDestination ? property.state as DestinationState : '');
  const [destinationCity, setDestinationCity] = useState(validDestination ? property.destinationCity! : '');
  const texts = ['titleEs', 'titleEn', 'titleFr', 'descEs', 'descEn', 'descFr', 'address'] as const;
  const numbers = ['maxGuests', 'bedrooms', 'bathrooms', 'lat', 'lng', 'baseWeekdayPrice', 'baseWeekendPrice', 'cleaningPrice'] as const;
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage('');
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    for (const key of texts) body[key] = form.get(key);
    body.state = form.get('state') || null;
    body.destinationCity = form.get('destinationCity') || null;
    for (const key of numbers) body[key] = form.get(key) === '' || form.get(key) === null ? null : Number(form.get(key));
    body.rentalType = form.get('rentalType') ?? 'nocturna';
    body.contactName = form.get('contactName') || null;
    body.contactEmail = form.get('contactEmail') || null;
    body.whatsapp = form.get('whatsapp') || null;
    body.cleaningWhatsapp = form.get('cleaningWhatsapp') || null;
    if (!property && icalUrl.trim()) { body.icalUrl = icalUrl.trim(); body.icalSource = icalSource; }
    try {
      const result = await panelRequest(property ? `/api/properties/${property.id}` : '/api/properties', property ? 'PATCH' : 'POST', body);
      if (!property) {
        // Con calendario: sincronizar ya y abrir la ficha con el resultado (la ficha permite reintentar).
        let ical = '';
        if (result.icalRequested) {
          if (!result.icalFeedId) ical = 'feedFailed';
          else { const sync = await fetch('/api/ical/sync', { method: 'POST' }).catch(() => null); ical = sync?.ok ? 'synced' : 'syncFailed'; }
        }
        router.push(`/panel/propiedades/${result.id}${ical ? `?ical=${ical}` : ''}`);
      }
      else { setMessage(savedKey(result)); router.refresh(); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'error'); }
    finally { setBusy(false); }
  }
  return (
    <form id={formId} onSubmit={submit} className="space-y-6 rounded-2xl border bg-white dark:bg-gray-900 p-6 shadow-sm dark:border-gray-700">
        <label data-step="1" className="block text-sm">{t('fields.rentalType')}
          <select key={`rentalType:${property?.rentalType ?? 'nocturna'}`} name="rentalType" required defaultValue={property?.rentalType ?? 'nocturna'} onChange={event => rental?.setRentalType(event.target.value as PanelProperty['rentalType'])} className={inputClass}>
            <option value="nocturna">{t('rentalNocturna')}</option><option value="anual">{t('rentalAnual')}</option><option value="ambas">{t('rentalAmbas')}</option>
          </select>
        </label>
      <p data-step="1" className="text-sm text-gray-600 dark:text-gray-300">{t('approvalHint')}</p>
      {!property && rental?.rentalType !== 'anual' && <fieldset data-step="6" className="space-y-3 rounded-lg border p-4 dark:border-gray-700">
        <legend className="px-1 font-semibold">{ical('newTitle')}</legend>
        <p className="text-sm text-gray-600 dark:text-gray-300">{ical('newIntro')}</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <label className="block text-sm">{ical('url')}<input type="url" name="icalUrl" value={icalUrl} onChange={event => setIcalUrl(event.target.value)}
            placeholder="https://www.airbnb.mx/calendar/ical/….ics" className={inputClass} /></label>
          <label className="block text-sm">{ical('source')}<select value={icalSource} onChange={event => setIcalSource(event.target.value)} className={inputClass}>
            {(['airbnb', 'booking', 'vrbo', 'google', 'other'] as const).map(option => <option key={option} value={option}>{ical(`sources.${option}`)}</option>)}</select></label>
        </div>
        {listingId && <div className="space-y-2 text-sm"><p>{ical('noNameInFeed', { id: listingId })}</p>
          <button type="button" className="min-h-11 rounded-lg border border-green-700 px-3 text-green-800 dark:border-green-400 dark:text-green-300" onClick={event => {
            const form = event.currentTarget.form;
            for (const name of ['titleEs']) { // T-5072: en/fr se traducen al guardar
              const input = form?.elements.namedItem(name);
              if (input instanceof HTMLInputElement && !input.value.trim()) input.value = provisionalTitle(listingId);
            }
          }}>{ical('useProvisionalTitle', { title: provisionalTitle(listingId) })}</button></div>}
      </fieldset>}
      <div className="grid gap-4 md:grid-cols-2">
        <label data-step="5" className="block text-sm">{t('fields.contactName')}
          <input key={`contactName:${property?.contactName ?? ''}`} name="contactName" maxLength={100} defaultValue={property?.contactName ?? ''} className={inputClass} />
        </label>
        <label data-step="5" className="block text-sm">{t('fields.whatsapp')}
          <input key={`whatsapp:${property?.whatsapp ?? ''}`} name="whatsapp" type="tel" inputMode="numeric" pattern="[0-9]{8,15}" minLength={8} maxLength={15}
            title={t('whatsappHint')} defaultValue={property?.whatsapp ?? ''} className={inputClass}
            onInvalid={event => event.currentTarget.setCustomValidity(t('whatsappHint'))} onInput={event => event.currentTarget.setCustomValidity('')} />
          <span className="text-xs text-gray-600 dark:text-gray-300">{t('whatsappHint')}</span>
        </label>
        <label data-step="5" className="block text-sm">{t('fields.cleaningWhatsapp')}
          <input key={`cleaningWhatsapp:${property?.cleaningWhatsapp ?? ''}`} name="cleaningWhatsapp" type="tel" inputMode="numeric" pattern="[0-9]{8,15}" minLength={8} maxLength={15}
            title={t('whatsappHint')} defaultValue={property?.cleaningWhatsapp ?? ''} className={inputClass}
            onInvalid={event => event.currentTarget.setCustomValidity(t('whatsappHint'))} onInput={event => event.currentTarget.setCustomValidity('')} />
          <span className="text-xs text-gray-600 dark:text-gray-300">{t('cleaningWhatsappHint')}</span>
        </label>
        <label data-step="5" className="block text-sm">{t('fields.contactEmail')}
          <input key={`contactEmail:${property?.contactEmail ?? ''}`} name="contactEmail" type="email" maxLength={254} defaultValue={property?.contactEmail ?? ''} className={inputClass} />
        </label>
        <div data-step="1" className="md:col-span-2"><AutoTranslationHint /></div>
        {texts.map(key => {
          // Solo el español (y la dirección) es obligatorio; en/fr vacíos se traducen al guardar. La key remonta
          // el campo tras router.refresh() para que se vea la traducción recién guardada.
          const required = key.endsWith('Es') || key === 'address';
          return <label key={`${key}:${property?.[key] ?? ''}`} data-step={key === 'address' ? '2' : '1'} data-lang={key === 'address' ? undefined : key.slice(-2).toLowerCase()} className="block text-sm">{t(`fields.${key}`)}
            {key.startsWith('desc') ? <textarea name={key} required={required} rows={4} defaultValue={property?.[key]} className={inputClass} />
              : <input name={key} required={required} defaultValue={property?.[key]} className={inputClass} />}
            <AutoTranslationControl auto={autoTranslated.includes(key)} target={/^(title|desc)(En|Fr)$/.test(key)} />
          </label>;
        })}
        <label data-step="2" className="block text-sm">{t('fields.state')}
          <select name="state" value={state} onChange={event => { setState(event.target.value as DestinationState | ''); setDestinationCity(''); }} className={`${inputClass} min-h-11`}>
            <option value="">{t('destinationEmpty')}</option>
            {DESTINATION_STATES.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label data-step="2" className="block text-sm">{t('fields.city')}
          <select name="destinationCity" value={destinationCity} required={Boolean(state)} disabled={!state} onChange={event => setDestinationCity(event.target.value)} className={`${inputClass} min-h-11`}>
            <option value="">{t('destinationEmpty')}</option>
            {state && citiesByState(state).map(city => <option key={city} value={city}>{city}</option>)}
          </select>
        </label>
        <p data-step="2" className="text-sm text-gray-600 dark:text-gray-300 md:col-span-2">{t('destinationUnavailable')}</p>
        <div data-step="2" className="contents"><MapsLocationInput key={property?.id || 'new'} lat={property?.lat} lng={property?.lng} /></div>
        {numbers.filter(key => key !== 'lat' && key !== 'lng').map(key => <label key={key} data-step="3" className="block text-sm">{t(`fields.${key}`)}
          <input key={`${key}:${property?.[key] ?? ''}`} name={key} type="number" required={['maxGuests', 'bedrooms', 'bathrooms'].includes(key)}
            min={key === 'maxGuests' ? 1 : 0}
            step={key === 'bathrooms' ? 'any' : 1}
            defaultValue={property?.[key] ?? (key === 'maxGuests' ? 1 : ['bedrooms', 'bathrooms'].includes(key) ? 0 : '')} className={inputClass} />
        </label>)}
      </div>
      {message && <p role="status">{t(message)}</p>}
      <button data-form-save="" disabled={busy} className={buttonClass}>{t(busy ? 'saving' : 'save')}</button>
    </form>
  );
}
