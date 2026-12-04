'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

// T-5707: «Nuevo referidor» se abre en un panel lateral desde el botón (lienzo del rediseño), en vez de ocupar media
// pantalla siempre. Escape o el botón Cerrar lo cierran y el foco vuelve al botón que lo abrió.
export default function NewPartnerDrawer({ label, children }: { label: string; children: ReactNode }) {
  const t = useTranslations('referrals');
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); requestAnimationFrame(() => opener.current?.focus()); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  function close() { setOpen(false); requestAnimationFrame(() => opener.current?.focus()); }
  return <>
    <button ref={opener} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
      className="panel-drawer-open inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-bold">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>{label}
    </button>
    {open && <div className="fixed inset-0 z-50 flex justify-end">
      <div aria-hidden="true" className="absolute inset-0 bg-black/40" onClick={close} />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="new-partner-title"
        className="relative flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto bg-[var(--panel-canvas,#f5f2ec)] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl dark:bg-gray-900">
        <div className="flex items-center justify-between gap-3">
          <h2 id="new-partner-title" className="text-2xl font-semibold">{label}</h2>
          <button type="button" onClick={close} className="panel-drawer-close text-sm font-semibold underline">{t('close')}</button>
        </div>
        {children}
      </div>
    </div>}
  </>;
}
