'use client';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { usePropertyRentalType } from './PropertyRentalType';
import styles from './PropertyWizard.module.css';

// T-5707: «Crear propiedad» por pasos (lienzo del rediseño del panel). Envuelve el mismo PropertyForm: cada campo lleva
// data-step y aquí solo se elige cuál se ve. Guardar crea la casa (siempre nace en borrador) desde cualquier paso; si
// falta un dato obligatorio de otro paso, se salta a ese paso y se señala el campo.
export const WIZARD_STEPS = ['basic', 'location', 'capacity', 'photos', 'contact', 'calendar'] as const;
const LANGS = ['es', 'en', 'fr'] as const;

export default function PropertyWizard({ formId, children }: { formId: string; children: ReactNode }) {
  const t = useTranslations('panel'), rental = usePropertyRentalType();
  const [step, setStep] = useState(1), [lang, setLang] = useState<(typeof LANGS)[number]>('es');
  const root = useRef<HTMLDivElement>(null);
  const name = (index: number) => t(`wizardSteps.${WIZARD_STEPS[index - 1]}`);
  function fields(target: number) {
    return [...(root.current?.querySelectorAll<HTMLInputElement>(`[data-step="${target}"] :is(input, select, textarea), :is(input, select, textarea)[data-step="${target}"]`) ?? [])];
  }
  function go(target: number) {
    setStep(target);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-wizard-heading]')?.focus());
  }
  function next() {
    // Solo avanza si los campos visibles del paso son válidos (el navegador muestra el aviso en el campo).
    const invalid = fields(step).find(field => !field.checkValidity());
    if (invalid) { if (invalid.dataset.lang || invalid.closest<HTMLElement>('[data-lang]')) setLang((invalid.closest<HTMLElement>('[data-lang]')?.dataset.lang ?? 'es') as typeof lang); requestAnimationFrame(() => invalid.reportValidity()); return; }
    go(step + 1);
  }
  // Al guardar, un campo obligatorio de otro paso no puede enfocarse oculto: se abre su paso y se señala.
  function onInvalid(event: React.FormEvent<HTMLDivElement>) {
    const field = event.target as HTMLElement;
    const target = Number(field.closest<HTMLElement>('[data-step]')?.dataset.step);
    if (!target || target === step) return;
    event.preventDefault();
    setStep(target);
    const fieldLang = field.closest<HTMLElement>('[data-lang]')?.dataset.lang;
    if (fieldLang) setLang(fieldLang as typeof lang);
    requestAnimationFrame(() => (field as HTMLInputElement).reportValidity?.());
  }
  const pill = 'inline-flex min-h-11 items-center rounded-full border border-[#8a7f70] bg-white px-5 text-sm font-semibold text-[#2b2722] hover:bg-[#f3f0ea] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800';
  return <div ref={root} className={`${styles.wizard} grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]`} data-current-step={step} data-lang={lang} onInvalidCapture={onInvalid}>
    <nav aria-label={t('newProperty')} className="min-w-0 lg:sticky lg:top-6 lg:self-start">
      <ol className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {WIZARD_STEPS.map((key, index) => <li key={key} className="flex-none">
          <button type="button" aria-current={step === index + 1 ? 'step' : undefined} onClick={() => go(index + 1)}
            className={`${styles.step} flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm`}>
            <span aria-hidden="true" className="flex h-6 w-6 flex-none items-center justify-center rounded-full border border-current text-xs font-bold">{index + 1}</span>
            <span className="whitespace-nowrap lg:whitespace-normal">{name(index + 1)}{key === 'calendar' && <span className="font-normal"> {t('wizardOptional')}</span>}</span>
          </button>
        </li>)}
      </ol>
    </nav>
    <div className="min-w-0 space-y-5">
      <div>
        <p className="text-sm font-bold text-[#5c554b] dark:text-gray-300">{t('wizardStep', { step, total: WIZARD_STEPS.length })}</p>
        <h2 data-wizard-heading="" tabIndex={-1} className="text-2xl font-semibold outline-none">{name(step)}</h2>
      </div>
      {step === 1 && <div className="flex flex-wrap items-center gap-3">
        <fieldset className="flex flex-wrap gap-1 rounded-3xl bg-[#e9e4db] p-1 dark:bg-gray-800"><legend className="sr-only">{t('wizardLanguage')}</legend>
          {LANGS.map(code => <label key={code} className="inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm font-semibold text-[#2b2722] has-[:checked]:bg-[#2b2722] has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#8a7f70] dark:text-gray-100 dark:has-[:checked]:bg-gray-100 dark:has-[:checked]:text-gray-900">
            <input type="radio" name="wizard-lang" value={code} checked={lang === code} onChange={() => setLang(code)} className="sr-only" />{t(`wizardLang.${code}`)}
          </label>)}
        </fieldset>
      </div>}
      {step === 4 && <div className="rounded-2xl border bg-white p-6 text-sm dark:border-gray-700 dark:bg-gray-900">{t('wizardPhotosHint')}</div>}
      {step === 6 && rental?.rentalType === 'anual' && <p className="text-sm">{t('wizardCalendarAnnual')}</p>}
      {children}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Link href="/panel" className="text-sm font-semibold underline">{t('wizardCancel')}</Link>
          {step > 1 && <button type="button" onClick={() => go(step - 1)} className={`${styles.link} text-sm font-semibold`}>{t('wizardBack')}</button>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" form={formId} className={`${styles.pill} ${pill}`}>{t('wizardSaveDraft')}</button>
          {step < WIZARD_STEPS.length
            ? <button type="button" onClick={next} className={`${styles.primary} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold`}>{t('wizardNext', { step: name(step + 1) })}</button>
            : <button type="submit" form={formId} className={`${styles.primary} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold`}>{t('wizardCreate')}</button>}
        </div>
      </div>
    </div>
  </div>;
}
