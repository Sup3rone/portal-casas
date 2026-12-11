// T-5704: calendario multi-casa (fila = casa, columna = noche) y aviso de sincronización (Airbnb F3). SQLite, sin Neon.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, mockModule } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server');
let hooks, index, locale = 'es';
mockModule('react', { ...React, useState(initial) {
  const slot = index++;
  if (!(slot in hooks)) hooks[slot] = typeof initial === 'function' ? initial() : initial;
  return [hooks[slot], value => { hooks[slot] = typeof value === 'function' ? value(hooks[slot]) : value; }];
} });
mockModule('next-intl', { useLocale: () => locale, useTranslations: namespace => req('next-intl').createTranslator({ locale, namespace,
  messages: JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')), onError: error => { throw error; } }) });
mockModule('@/i18n/navigation', { useRouter: () => ({ refresh() {} }) });
const { default: Board, monthSegment } = load('apps/web/src/components/CalendarBoard.tsx');
const { occupationCalendar } = load('apps/web/src/lib/occupation-calendar.ts');
const find = (node, predicate, out = []) => { if (!node || typeof node !== 'object') return out; if (predicate(node)) out.push(node); for (const child of [node.props?.children].flat(Infinity)) find(child, predicate, out); return out; };

(async () => {
  try {
    // Tramo de la estancia dentro del mes: columna 2 = día 1; la salida no ocupa.
    assert.deepEqual(monthSegment({ start: '2026-12-23', end: '2026-12-26' }, '2026-12-01', '2027-01-01'), { column: 24, span: 3 });
    assert.deepEqual(monthSegment({ start: '2026-11-28', end: '2026-12-03' }, '2026-12-01', '2027-01-01'), { column: 2, span: 2 }, 'Empieza el mes anterior');
    assert.deepEqual(monthSegment({ start: '2026-12-28', end: '2027-01-02' }, '2026-12-01', '2027-01-01'), { column: 29, span: 4 }, 'Termina el mes siguiente');
    assert.equal(monthSegment({ start: '2027-01-02', end: '2027-01-05' }, '2026-12-01', '2027-01-01'), null);
    assert.equal(monthSegment({ start: '2026-11-20', end: '2026-12-01' }, '2026-12-01', '2027-01-01'), null, 'Sale el día 1: no ocupa diciembre');

    // Datos: avisos solo de calendarios con error y de casas que gestiona; nunca la URL del feed.
    const synced = new Date('2026-12-02T15:00:00Z').toISOString();
    memory.prepare('UPDATE IcalFeed SET lastError = ?, lastSyncedAt = ? WHERE id = ?').run('FETCH_FAILED', synced, 'fa');
    memory.prepare('UPDATE IcalFeed SET lastError = ? WHERE id = ?').run('FETCH_FAILED', 'fb');
    const data = await occupationCalendar({ id: 'a', role: 'COLLABORATOR' }, 'es');
    assert.deepEqual(data.feedAlerts.map(a => [a.propertyId, a.source, a.error]), [['pa', 'airbnb', 'FETCH_FAILED']], 'Solo su casa (pb es ajena)');
    assert.ok(data.feedAlerts[0].lastSyncedAt);
    assert.ok(!JSON.stringify(data.feedAlerts).includes('url') && !('url' in data.feedAlerts[0]), 'Sin URL del calendario');
    const admin = await occupationCalendar({ id: 'admin', role: 'ADMIN' }, 'es');
    assert.deepEqual(admin.feedAlerts.map(a => a.propertyId).sort(), ['pa', 'pb']);
    memory.prepare('UPDATE IcalFeed SET lastError = NULL WHERE id IN (?, ?)').run('fa', 'fb');
    assert.deepEqual((await occupationCalendar({ id: 'a', role: 'COLLABORATOR' }, 'es')).feedAlerts, [], 'Sincronizado: sin aviso');

    // Vista: una fila por casa, barras con nombre (solo dibujo), noches ocupadas, aviso con Reintentar y leyenda corta.
    const propiedades = [{ id: 'pa', slug: 'aria', title: 'Aria Ocean' }, { id: 'pb', slug: 'canto', title: 'Del Canto' }];
    const b = (id, propertyId, start, end, source, icalKind = null) => ({ id, propertyId, start, end, source, icalKind, guestName: null, manualBlock: false, ownBlock: false });
    const bookings = [b('r1', 'pa', '2026-12-23', '2026-12-26', 'airbnb', 'reservation'), b('c1', 'pa', '2026-12-27', '2026-12-28', 'airbnb', 'cleaning'),
      b('k1', 'pb', '2026-12-17', '2027-01-03', 'airbnb', 'block')];
    for (locale of ['es', 'en', 'fr']) {
      const t = JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')).occupationCalendar;
      const render = props => { index = 0; return Board({ propiedades, bookings, canSync: true, ...props }); };
      hooks = {}; render(); hooks[0] = new Date(2026, 11, 1);
      let tree = render({ feedAlerts: [{ propertyId: 'pa', source: 'airbnb', error: 'FETCH_FAILED', lastSyncedAt: synced }, { propertyId: 'pb', source: 'other', error: 'EMPTY_FEED', lastSyncedAt: null }] });
      let html = renderToStaticMarkup(tree);
      const alert = find(tree, n => n.props?.role === 'alert')[0];
      assert.ok(alert, locale + ': aviso');
      const alertHtml = renderToStaticMarkup(alert);
      assert.ok(alertHtml.includes('Airbnb') && alertHtml.includes('Aria Ocean') && alertHtml.includes(t.syncStale), locale + ': aviso con fuente y casa');
      assert.ok(alertHtml.includes(t.otherFeed) && alertHtml.includes('Del Canto'), locale + ': feed vacío con su texto');
      const retry = find(alert, n => n.type === 'button');
      assert.equal(retry.length, 1, locale + ': un solo Reintentar'); assert.ok(retry[0].props.onClick.toString().includes('sync'));
      assert.equal(find(render({ feedAlerts: [] }), n => n.props?.role === 'alert').length, 0, locale + ': sin errores, sin aviso');
      assert.equal(find(render({ canSync: false, feedAlerts: [{ propertyId: 'pa', source: 'airbnb', error: 'FETCH_FAILED', lastSyncedAt: null }] }), n => n.props?.role === 'alert')[0]
        && find(find(render({ canSync: false, feedAlerts: [{ propertyId: 'pa', source: 'airbnb', error: 'X', lastSyncedAt: null }] }), n => n.props?.role === 'alert')[0], n => n.type === 'button').length, 0, locale + ': sin permiso de sincronizar no hay Reintentar');
      // Filas y días: 2 casas × 31 botones; noches ocupadas del mes por casa.
      const dayButtons = find(tree, n => n.type === 'button' && /^\d{4}-\d{2}-\d{2} · /.test(n.props['aria-label'] || ''));
      assert.equal(dayButtons.length, 62, locale + ': 31 días × 2 casas');
      assert.ok(html.includes(t.occupiedNights.replace('{count}', '4').replace('{total}', '31')), locale + ': Aria 4 noches');
      assert.ok(html.includes(t.occupiedNights.replace('{count}', '15').replace('{total}', '31')), locale + ': Del Canto 15 noches (17→31)');
      // Barras: dibujo con nombre, sin foco ni lectura doble; la limpieza de 1 noche no lleva etiqueta.
      const bars = find(tree, n => n.type === 'div' && n.props['aria-hidden'] === 'true' && String(n.props.style?.gridColumn || '').includes('span'));
      assert.deepEqual(bars.map(n => n.props.style.gridColumn), ['24 / span 3', '18 / span 15']);
      assert.ok(renderToStaticMarkup(bars[1]).includes(t.barBlock));
      // Leyenda: 4 tipos y «Ver otros 3 tipos».
      const legendButton = find(tree, n => n.type === 'button' && 'aria-expanded' in n.props)[0];
      assert.equal(legendButton.props['aria-expanded'], false);
      const swatches = node => find(node, n => n.type === 'span' && String(n.props.className || '').includes('h-4 w-6'));
      assert.equal(swatches(tree).length, 4, locale + ': 4 tipos a la vista'); assert.ok(html.includes(t.legendMore.replace('{count}', '3')));
      legendButton.props.onClick();
      tree = render({ feedAlerts: [] }); html = renderToStaticMarkup(tree);
      assert.equal(swatches(tree).length, 7, locale + ': leyenda completa'); assert.ok(html.includes(t.legendLess));
      // El detalle es una tarjeta emergente (diálogo) con el nombre de la casa, fechas y noches.
      find(render(), n => n.type === 'button' && n.props['aria-label']?.startsWith('2026-12-24 ·'))[0].props.onClick();
      tree = render();
      const card = find(tree, n => n.props?.role === 'dialog')[0];
      assert.equal(card.props.id, 'calendar-card');
      const cardHtml = renderToStaticMarkup(card);
      assert.ok(cardHtml.includes('Aria Ocean') && cardHtml.includes(t.checkIn) && cardHtml.includes(t.checkOut), locale + ': tarjeta con casa y fechas');
      assert.ok(cardHtml.includes(t.airbnbGuest) && cardHtml.includes(t.airbnbNameUnknown), locale + ': Airbnb sin nombre lo dice');
      // Mes: selector para saltar y «Hoy» (apagado en el mes actual).
      const picker = find(tree, n => n.type === 'select')[0];
      assert.equal(picker.props.value, '2026-12'); picker.props.onChange({ target: { value: '2027-02' } });
      tree = render(); assert.equal(find(tree, n => n.type === 'button' && /^2027-02-\d{2} · /.test(n.props['aria-label'] || '')).length, 56, locale + ': febrero 2027, 28 días × 2 casas');
      assert.equal(find(tree, n => n.props?.role === 'dialog').length, 0, locale + ': cambiar de mes cierra la tarjeta');
    }
    // El botón Sincronizar ya no usa rojo/rosa.
    assert.ok(!/bg-rose-|text-rose-/.test(fs.readFileSync('apps/web/src/components/CalendarBoard.tsx', 'utf8')));
    console.log('OK calendario multi-casa: una fila por casa, tramos por mes, noches ocupadas, barras solo visuales, leyenda corta, aviso de sincronización con Reintentar (solo sus casas, sin URL) es/en/fr.');
  } finally { memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
