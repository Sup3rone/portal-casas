'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import styles from './PropertyWizard.module.css';

// T-5707: «Crear propiedad» (lienzo del rediseño del panel). Envuelve el mismo PropertyForm; cada campo lleva data-step.
// T-6269 (V5 de la diseñadora): ya no es un paso a la vez. PropertyForm (sectioned) pinta los seis apartados seguidos y
// aquí va el índice fijo: tocar el número o el nombre lleva a ese apartado y enfoca su encabezado; el apartado activo
// sigue al desplazamiento (aria-current="step"). Guardar crea la casa (siempre nace en borrador); si falta un dato, el
// navegador lo señala en su apartado (en el paso 1, además, se abre el idioma del campo).
export const WIZARD_STEPS = ['basic', 'location', 'capacity', 'photos', 'contact', 'calendar'] as const;
const LANGS = ['es', 'en', 'fr'] as const;

export default function PropertyWizard({ formId, children }: { formId: string; children: ReactNode }) {
  const t = useTranslations('panel');
  const [step, setStep] = useState(1), [lang, setLang] = useState<(typeof LANGS)[number]>('es');
  const root = useRef<HTMLDivElement>(null);
  const name = (index: number) => t(`wizardSteps.${WIZARD_STEPS[index - 1]}`);
  const section = (target: number) => document.getElementById(`${formId}-step-${target}`);
  const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // Apartado activo = el último cuyo encabezado ya pasó el tercio superior de la pantalla.
  useEffect(() => {
    const sections = WIZARD_STEPS.map((_, index) => section(index + 1)).filter((node): node is HTMLElement => Boolean(node));
    if (!sections.length || typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<number>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset.stepSection);
        if (entry.isIntersecting) visible.add(index); else visible.delete(index);
      }
      if (visible.size) setStep(Math.min(...visible));
    }, { rootMargin: '-20% 0px -60% 0px' });
    sections.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formId]);

  // En celular el índice se desliza en horizontal: el paso activo se recorre a la vista (solo el índice, no la página).
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const box = list.current, active = box?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!box || !active || box.scrollWidth <= box.clientWidth) return;
    const left = active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2;
    box.scrollTo?.({ left: Math.max(0, left), behavior: reduced() ? 'auto' : 'smooth' });
  }, [step]);

  function go(target: number) {
    setStep(target);
    const node = section(target);
    node?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
    node?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }
  function top() {
    root.current?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
    section(1)?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    setStep(1);
  }
  // Al guardar, un campo obligatorio de un idioma oculto no puede enfocarse: se muestra ese idioma y se señala.
  function onInvalid(event: React.FormEvent<HTMLDivElement>) {
    const field = event.target as HTMLElement;
    const fieldLang = field.closest<HTMLElement>('[data-lang]')?.dataset.lang;
    const target = Number(field.closest<HTMLElement>('[data-step]')?.dataset.step);
    if (target) setStep(target);
    if (!fieldLang || fieldLang === lang) return;
    event.preventDefault();
    setLang(fieldLang as typeof lang);
    requestAnimationFrame(() => (field as HTMLInputElement).reportValidity?.());
  }
  const pill = 'inline-flex min-h-11 items-center rounded-full border border-[#8a7f70] bg-white px-5 text-sm font-semibold text-[#2b2722] hover:bg-[#f3f0ea] dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800';
  return <div ref={root} className={`${styles.wizard} grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]`} data-current-step={step} data-lang={lang} onInvalidCapture={onInvalid}>
    <nav aria-label={t('newProperty')} className={`${styles.index} min-w-0 lg:self-start`}>
      <ol ref={list} className="relative flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {WIZARD_STEPS.map((key, index) => <li key={key} className="flex-none">
          <button type="button" aria-current={step === index + 1 ? 'step' : undefined} aria-controls={`${formId}-step-${index + 1}`} onClick={() => go(index + 1)}
            className={`${styles.step} flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm`}>
            <span aria-hidden="true" className="flex h-6 w-6 flex-none items-center justify-center rounded-full border border-current text-xs font-bold">{index + 1}</span>
            <span className="whitespace-nowrap lg:whitespace-normal">{name(index + 1)}{key === 'calendar' && <span className="font-normal"> {t('wizardOptional')}</span>}</span>
          </button>
        </li>)}
      </ol>
    </nav>
    <div className="min-w-0 space-y-5">
      <fieldset className="flex w-fit flex-wrap gap-1 rounded-3xl bg-[#e9e4db] p-1 dark:bg-gray-800"><legend className="sr-only">{t('wizardLanguage')}</legend>
        {LANGS.map(code => <label key={code} className="inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm font-semibold text-[#2b2722] has-[:checked]:bg-[#2b2722] has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#8a7f70] dark:text-gray-100 dark:has-[:checked]:bg-gray-100 dark:has-[:checked]:text-gray-900">
          <input type="radio" name="wizard-lang" value={code} checked={lang === code} onChange={() => setLang(code)} className="sr-only" />{t(`wizardLang.${code}`)}
        </label>)}
      </fieldset>
      {children}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Link href="/panel" className="text-sm font-semibold underline">{t('wizardCancel')}</Link>
          <button type="button" onClick={top} className={`${styles.link} text-sm font-semibold`}>{t('wizardTop')}</button>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" form={formId} className={`${styles.pill} ${pill}`}>{t('wizardSaveDraft')}</button>
          <button type="submit" form={formId} className={`${styles.primary} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold`}>{t('wizardCreate')}</button>
        </div>
      </div>
    </div>
  </div>;
}
