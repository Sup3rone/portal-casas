'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import styles from './PropertyTabs.module.css';

// T-5712: la ficha «Editar» deja de ser una sola página larga. Cada bloque del servidor lleva data-tab-panel y aquí
// solo se elige cuál se ve (CSS): todo sigue montado, así no se pierden borradores ni cambia cómo se guarda.
export const PROPERTY_TABS = ['details', 'photos', 'rates', 'sections'] as const;
export type PropertyTab = typeof PROPERTY_TABS[number];

export default function PropertyTabs({ children }: { children: ReactNode }) {
  const t = useTranslations('panel');
  const [tab, setTab] = useState<PropertyTab>('details');
  const root = useRef<HTMLDivElement>(null);
  return <div ref={root} className={styles.tabs} data-current-tab={tab}
    // Un campo obligatorio en otra pestaña: se abre esa pestaña para que el navegador pueda señalarlo.
    onInvalidCapture={event => {
      const panel = (event.target as HTMLElement).closest<HTMLElement>('[data-tab-panel]')?.dataset.tabPanel as PropertyTab | undefined;
      if (panel && panel !== tab) setTab(panel);
    }}>
    <HashFollower root={root} onTab={setTab} />
    <nav aria-label={t('editTabs')} className={styles.bar}>
      {PROPERTY_TABS.map(name => <button key={name} type="button" className={styles.tab} aria-current={tab === name ? 'page' : undefined}
        onClick={() => setTab(name)}>{t(`editTab.${name}`)}</button>)}
    </nav>
    {children}
  </div>;
}

// Los enlaces del riel de secciones («#property-module-…») abren la pestaña donde vive el destino.
function HashFollower({ root, onTab }: { root: React.RefObject<HTMLDivElement | null>; onTab: (tab: PropertyTab) => void }) {
  useEffect(() => {
    const follow = (id = decodeURIComponent(location.hash.slice(1))) => {
      const target = id ? document.getElementById(id) : null;
      const panel = target && root.current?.contains(target) ? target.closest<HTMLElement>('[data-tab-panel]')?.dataset.tabPanel : null;
      if (!panel) return;
      onTab(panel as PropertyTab);
      requestAnimationFrame(() => target?.scrollIntoView({ block: 'start' }));
    };
    // El riel puede impedir la navegación (desplaza él mismo): se lee el destino del propio enlace.
    const onClick = (event: MouseEvent) => {
      const href = (event.target as HTMLElement).closest?.('a[href^="#"]')?.getAttribute('href');
      if (href) follow(decodeURIComponent(href.slice(1)));
    };
    follow();
    const onHash = () => follow();
    window.addEventListener('hashchange', onHash);
    document.addEventListener('click', onClick);
    return () => { window.removeEventListener('hashchange', onHash); document.removeEventListener('click', onClick); };
  }, [root, onTab]);
  return null;
}
