'use client';
import { useEffect } from 'react';
import { usePathname } from '@/i18n/navigation';

/**
 * T-5704: marca con aria-current="page" el enlace del menú del panel que coincide con la ruta (el menú es de
 * servidor y no conoce la ruta). Coincidencia exacta, o la sección más larga que la contenga.
 */
export default function PanelNavActive({ navId }: { navId: string }) {
  const pathname = usePathname();
  useEffect(() => {
    const nav = document.getElementById(navId);
    if (!nav) return;
    const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href]')];
    const path = (href: string) => new URL(href, location.origin).pathname.replace(/\/$/, '');
    // La ruta del hook va sin idioma; los enlaces llevan /es, /en o /fr: se compara con la de la barra de direcciones.
    const current = location.pathname.replace(/\/$/, '');
    const match = links.filter(a => current === path(a.href) || current.startsWith(path(a.href) + '/'))
      .sort((a, b) => path(b.href).length - path(a.href).length)[0];
    for (const a of links) a.removeAttribute('aria-current');
    match?.setAttribute('aria-current', 'page');
  }, [navId, pathname]);
  return null;
}
