// T-6269 (V10 de la diseñadora): calendario del panel = un mes completo por casa, con precio por noche.
// Precios con la misma regla que la cotización (stay-quote: temporada inclusiva, fin de semana sáb-dom, prioridad);
// «Sin tarifa» cuando no hay precio (nunca 0); renta anual sin precio; ocupados con su etiqueta; lectura de precios
// limitada a las casas de quien mira.
const assert = require('node:assert/strict'), fs = require('node:fs');
const { load, req, memory, setSession } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { NextIntlClientProvider } = req('next-intl');
const messages = JSON.parse(fs.readFileSync('apps/web/messages/es.json', 'utf8'));
const t = key => messages.occupationCalendar[key];
const CalendarBoard = load('apps/web/src/components/CalendarBoard.tsx').default;
const { calendarPricing } = load('apps/web/src/lib/calendar-pricing.ts');

(async () => {
  // Precios: solo casas propias; renta anual = null.
  memory.prepare('DELETE FROM "SeasonRate"').run();
  memory.prepare('UPDATE "Property" SET "baseWeekdayPrice" = 2800, "baseWeekendPrice" = 3400, "rentalType" = \'nocturna\'').run();
  memory.prepare('UPDATE "Property" SET "rentalType" = \'anual\' WHERE id = \'hidden\'').run();
  const insert = memory.prepare('INSERT INTO "SeasonRate" ("id", "groupId", "propertyId", "name", "startDate", "endDate", "weekdayPrice", "weekendPrice", "priority") VALUES (?,?,?,?,?,?,?,?,?)');
  insert.run('s1', 'g', 'pa', 'Puentes', '2027-01-12', '2027-01-15', 5000, 6000, 1);
  insert.run('s2', 'g', 'pa', 'Puentes', '2027-02-09', '2027-02-12', 5000, 6000, 1);
  insert.run('s3', null, 'pb', 'Ajena', '2027-01-01', '2027-01-31', 9999, 9999, 9);
  setSession({ user: { id: 'a' } });
  const pricing = await calendarPricing({ id: 'a', role: 'COLLABORATOR' });
  assert.deepEqual(Object.keys(pricing).sort(), ['hidden', 'pa'], 'solo las casas del colaborador');
  assert.equal(pricing.hidden, null, 'renta anual sin precio por noche');
  assert.equal(pricing.pa.seasons.length, 2);

  // Vista mensual de enero 2027 para pa: 12–15 a precio de temporada (15 incluido), 16 y 17 tarifa fija de fin de semana.
  const RealDate = Date;
  global.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : ['2027-01-05T12:00:00'])); } static now() { return new RealDate('2027-01-05T12:00:00').getTime(); } };
  const propiedades = [{ id: 'pa', slug: 'pa', title: 'Casa Laurel', state: 'Jalisco', destinationCity: 'Guadalajara' }, { id: 'hidden', slug: 'hidden', title: 'Anual' }];
  const bookings = [{ id: 'b1', propertyId: 'pa', start: '2027-01-20', end: '2027-01-23', source: 'manual', guestName: 'Jorge', guestSource: 'manual', manualBlock: false, ownBlock: false }];
  const render = (props = {}) => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale: 'es', messages, timeZone: 'America/Mexico_City' },
    React.createElement(CalendarBoard, { propiedades, bookings, layout: 'month', pricing: { ...pricing, pa: { ...pricing.pa, base: { weekday: 2800, weekend: 3400 } } }, ...props })));
  let html = render();
  global.Date = RealDate;
  const cell = day => { const at = html.indexOf(`data-calendar-day="pa|${day}"`); assert.ok(at > 0, day); return html.slice(at, html.indexOf('</button>', at)); };
  assert.ok(html.includes(t('chooseProperty')) && html.includes('aria-pressed="true"'), 'selector de casa con la primera elegida');
  assert.equal((html.match(/<section aria-labelledby="month-/g) || []).length, 3, 'tres meses al abrir');
  assert.ok(html.includes('Enero de 2027') || html.includes('enero de 2027'), 'enero 2027 primero');
  assert.match(cell('2027-01-12'), /\$5,000/, 'martes en temporada');
  assert.match(cell('2027-01-15'), /\$5,000/, 'último día de la temporada incluido');
  assert.match(cell('2027-01-16'), /\$3,400/, 'sábado fuera de temporada = tarifa fija de fin de semana');
  assert.match(cell('2027-01-18'), /\$2,800/, 'lunes = tarifa fija entre semana');
  assert.ok(cell('2027-01-21').includes('Jorge') && !/\$\d/.test(cell('2027-01-21')), 'día ocupado: quién, sin precio');
  assert.match(cell('2027-01-23'), /\$/, 'el día de salida queda libre');
  assert.ok(html.includes(t('moreMonths')), 'botón de respaldo para cargar más meses');
  // Lunes primero: enero 2027 empieza en viernes = 4 huecos antes del día 1.
  const firstMonth = html.slice(html.indexOf('<section aria-labelledby="month-'), html.indexOf('</section>'));
  assert.equal((firstMonth.match(/<div aria-hidden="true"><\/div>/g) || []).length, 4);
  // Sin tarifa: nunca 0.
  html = render({ pricing: { pa: { base: { weekday: null, weekend: null }, seasons: [] } } });
  assert.ok(html.includes(t('noRate')) && !html.includes('$0'));
  console.log('OK V10 calendario mensual: tres meses, lunes primero, precio por noche con la regla de cotización, sin tarifa ≠ 0, ocupados sin precio, solo casas propias.');
})().catch(error => { console.error(error); process.exitCode = 1; });
