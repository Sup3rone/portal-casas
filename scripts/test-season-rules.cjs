// T-6269 (V11 de la diseñadora): tarifa fija primero y tarifas de temporada con varios rangos.
// Reglas puras (lib/season-rules.ts), acciones del servidor sobre SQLite en memoria (permisos, transacción de edición,
// choques de prioridad, borrar la tarifa entera, tarifa fija) y que el motor de cotización (lib/stay-quote.ts) cobre
// la temporada en todos sus rangos —último día incluido— y vuelva a la tarifa fija fuera de ellos.
const assert = require('node:assert/strict');
const { load, req, memory, setSession, setLocale } = require('./test-property-access.cjs');
const { renderToStaticMarkup } = req('react-dom/server');

const rules = load('apps/web/src/lib/season-rules.ts');
const { quoteStay, stayNights } = load('apps/web/src/lib/stay-quote.ts');
const actions = load('apps/web/src/app/[locale]/admin/tarifas/actions.ts');
const PanelRates = load('apps/web/src/app/[locale]/panel/tarifas/page.tsx').default;

const form = (fields, ranges = [['2027-01-12', '2027-01-15'], ['2027-02-09', '2027-02-12']]) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ propertyId: 'pa', name: 'Puentes', priority: '1', weekdayPrice: '5000', weekendPrice: '6000', returnTo: '/panel/tarifas', ...fields })) {
    if (value !== null) data.set(key, value);
  }
  for (const [start, end] of ranges) { data.append('startDate', start); data.append('endDate', end); }
  return data;
};
const rows = propertyId => memory.prepare('SELECT * FROM "SeasonRate" WHERE "propertyId" = ? ORDER BY "startDate"').all(propertyId);
const redirectError = key => error => error.message.startsWith('redirect: /es/panel/tarifas?error=' + key);

(async () => {
  // --- Reglas puras ---
  const base = { name: 'X', priority: 0, weekdayPrice: 1, weekendPrice: 1 };
  assert.equal(rules.validateSeason({ ...base, ranges: [] }), 'tariffNoRanges');
  assert.equal(rules.validateSeason({ ...base, ranges: [{ start: '2027-02-30', end: '2027-03-02' }] }), 'tariffStart');
  assert.equal(rules.validateSeason({ ...base, ranges: [{ start: '2027-03-02', end: '2027-03-02' }] }), 'tariffRange');
  assert.equal(rules.validateSeason({ ...base, priority: 1.5, ranges: [{ start: '2027-03-01', end: '2027-03-02' }] }), 'tariffPriority');
  assert.equal(rules.validateSeason({ ...base, weekdayPrice: 99.5, ranges: [{ start: '2027-03-01', end: '2027-03-02' }] }), 'tariffWeekday');
  // Rangos de la misma tarifa: encimados se rechazan (extremos incluidos); contiguos al día siguiente, válidos.
  assert.equal(rules.validateSeason({ ...base, ranges: [{ start: '2027-03-01', end: '2027-03-05' }, { start: '2027-03-05', end: '2027-03-08' }] }), 'tariffOverlapSelf');
  assert.equal(rules.validateSeason({ ...base, ranges: [{ start: '2027-03-01', end: '2027-03-05' }, { start: '2027-03-06', end: '2027-03-08' }] }), null);
  assert.equal(rules.validateSeason({ ...base, ranges: Array.from({ length: 25 }, (_, i) => ({ start: `2027-01-${String(i + 1).padStart(2, '0')}`, end: `2027-01-${String(i + 1).padStart(2, '0')}` })) }), 'tariffTooManyRanges');
  // Cruce de año dentro de un rango.
  assert.equal(rules.validateSeason({ ...base, ranges: [{ start: '2026-12-20', end: '2027-01-06' }] }), null);
  const grouped = rules.groupSeasons([
    { id: 'r2', groupId: 'g', propertyId: 'p', name: 'A', startDate: '2027-02-01', endDate: '2027-02-03', weekdayPrice: 1, weekendPrice: 2, priority: 0 },
    { id: 'r1', groupId: 'g', propertyId: 'p', name: 'A', startDate: '2027-01-01', endDate: '2027-01-03', weekdayPrice: 1, weekendPrice: 2, priority: 0 },
    { id: 'legacy', groupId: null, propertyId: 'p', name: 'A', startDate: '2027-03-01', endDate: '2027-03-03', weekdayPrice: 1, weekendPrice: 2, priority: 0 },
  ]);
  // Mismo nombre NO fusiona: la fila sin groupId (anterior a T-6269) es su propia tarifa.
  assert.deepEqual(grouped.map(rule => [rule.groupId, rule.ranges.map(range => range.id)]), [['g', ['r1', 'r2']], ['legacy', ['legacy']]]);
  const conflict = rules.seasonConflicts({ priority: 0, ranges: [{ start: '2027-01-03', end: '2027-01-04' }] }, grouped);
  assert.equal(conflict.error, 'tariffSamePriority');
  assert.equal(rules.seasonConflicts({ priority: 2, ranges: [{ start: '2027-01-03', end: '2027-01-04' }] }, grouped).error, null);

  // --- Acciones ---
  setLocale('es');
  memory.prepare('DELETE FROM "SeasonRate"').run();
  setSession({ user: { id: 'a' } });
  await actions.addTarifa(form({}));
  let saved = rows('pa');
  assert.equal(saved.length, 2, 'una tarifa, dos rangos = dos filas');
  assert.ok(saved[0].groupId && saved.every(row => row.groupId === saved[0].groupId && row.name === 'Puentes' && row.weekdayPrice === 5000 && row.priority === 1));
  const groupId = saved[0].groupId;

  // Casa ajena: 404, sin escribir.
  await assert.rejects(() => actions.addTarifa(form({ propertyId: 'pb' })), error => error.status === 404);
  assert.equal(rows('pb').length, 0);
  // Editar una tarifa de otra casa usando su groupId: 404.
  await assert.rejects(() => actions.addTarifa(form({ propertyId: 'hidden', groupId })), error => error.status === 404);

  // Misma prioridad y días en común con otra tarifa: se rechaza sin escribir. Prioridad distinta: se guarda.
  await assert.rejects(() => actions.addTarifa(form({ name: 'Choque' }, [['2027-01-14', '2027-01-20']])), redirectError('tariffSamePriority'));
  assert.equal(rows('pa').length, 2);
  await actions.addTarifa(form({ name: 'Enero alto', priority: '5' }, [['2027-01-14', '2027-01-20']]));
  assert.equal(rows('pa').length, 3);
  // Rangos encimados dentro de la misma tarifa.
  await assert.rejects(() => actions.addTarifa(form({ name: 'Mal' }, [['2027-05-01', '2027-05-05'], ['2027-05-04', '2027-05-08']])), redirectError('tariffOverlapSelf'));

  // Editar: reemplaza todos los rangos de la tarifa (uno menos, otro nuevo) y conserva el groupId.
  await actions.addTarifa(form({ groupId, weekdayPrice: '5200' }, [['2027-02-09', '2027-02-12'], ['2027-03-20', '2027-03-23']]));
  saved = rows('pa').filter(row => row.groupId === groupId);
  assert.deepEqual(saved.map(row => [row.startDate, row.endDate, row.weekdayPrice]), [['2027-02-09', '2027-02-12', 5200], ['2027-03-20', '2027-03-23', 5200]]);
  // Editarse a sí misma no choca con sus propios rangos anteriores.
  await actions.addTarifa(form({ groupId }, [['2027-02-09', '2027-02-12']]));
  assert.equal(rows('pa').filter(row => row.groupId === groupId).length, 1);

  // Una fila anterior a T-6269 (sin groupId) se edita como su propia tarifa.
  memory.prepare('INSERT INTO "SeasonRate" ("id", "propertyId", "name", "startDate", "endDate", "weekdayPrice", "weekendPrice", "priority") VALUES (?,?,?,?,?,?,?,?)')
    .run('legacy', 'pa', 'Navidad', '2027-12-20', '2028-01-02', 7000, 8000, 3);
  await actions.addTarifa(form({ groupId: 'legacy', name: 'Navidad', priority: '3', weekdayPrice: '7000', weekendPrice: '8000' }, [['2027-12-20', '2028-01-02'], ['2028-04-01', '2028-04-03']]));
  const legacy = rows('pa').filter(row => row.groupId === 'legacy' || row.id === 'legacy');
  assert.equal(legacy.length, 2);
  assert.ok(legacy.every(row => row.groupId === 'legacy' && row.weekendPrice === 8000));

  // Página: una casa a la vez, tarifa fija antes que temporadas, todos los rangos y el aviso de cruce.
  memory.prepare('UPDATE "Property" SET "baseWeekdayPrice" = 3000, "baseWeekendPrice" = 3400, "titleEs" = id').run();
  const html = renderToStaticMarkup(await PanelRates({ searchParams: Promise.resolve({ propiedad: 'pa' }) }));
  assert.ok(html.indexOf('Tarifa fija') > -1 && html.indexOf('Tarifa fija') < html.indexOf('Tarifas por temporada'), 'tarifa fija primero');
  assert.ok(html.includes('value="3000"') && html.includes('value="3400"'));
  assert.ok(html.includes('Puentes') && html.includes('Enero alto') && html.includes('2 rangos'));
  // La casa de otro colaborador en la URL no se muestra: cae a la primera propia.
  const foreign = renderToStaticMarkup(await PanelRates({ searchParams: Promise.resolve({ propiedad: 'pb' }) }));
  assert.ok(!foreign.includes('value="pb"'));
  // Modo edición: el formulario trae los rangos de la tarifa.
  const edit = renderToStaticMarkup(await PanelRates({ searchParams: Promise.resolve({ propiedad: 'pa', editar: 'legacy' }) }));
  assert.ok(edit.includes('Editar tarifa de temporada') && edit.includes('value="2028-04-01"') && edit.includes('name="groupId" value="legacy"'));

  // Borrar: se va la tarifa completa (todos sus rangos), por id de cualquiera de sus filas.
  const delForm = id => { const data = new FormData(); data.set('id', id); data.set('returnTo', '/panel/tarifas'); return data; };
  const anyLegacyRow = rows('pa').find(row => row.groupId === 'legacy' && row.id !== 'legacy');
  await actions.deleteTarifa(delForm(anyLegacyRow.id));
  assert.equal(rows('pa').filter(row => row.groupId === 'legacy').length, 0);
  memory.prepare('INSERT INTO "SeasonRate" ("id", "propertyId", "name", "startDate", "endDate", "weekdayPrice", "weekendPrice", "priority") VALUES (?,?,?,?,?,?,?,?)')
    .run('ajena', 'pb', 'Ajena', '2027-01-01', '2027-01-03', 1, 1, 0);
  await assert.rejects(() => actions.deleteTarifa(delForm('ajena')), error => error.status === 404);
  assert.equal(rows('pb').length, 1);

  // Tarifa fija: escribe los precios base de la casa; vacío = sin precio; ajena 404; inválido no escribe.
  const fixed = fields => { const data = new FormData(); for (const [k, v] of Object.entries({ propertyId: 'pa', returnTo: '/panel/tarifas', ...fields })) data.set(k, v); return data; };
  await actions.saveBasePrices(fixed({ baseWeekdayPrice: '3000', baseWeekendPrice: '' }));
  assert.deepEqual({ ...memory.prepare('SELECT "baseWeekdayPrice" AS w, "baseWeekendPrice" AS e FROM "Property" WHERE id = ?').get('pa') }, { w: 3000, e: null });
  await assert.rejects(() => actions.saveBasePrices(fixed({ baseWeekdayPrice: '-5', baseWeekendPrice: '1' })), redirectError('tariffWeekday'));
  await assert.rejects(() => actions.saveBasePrices(fixed({ propertyId: 'pb', baseWeekdayPrice: '1', baseWeekendPrice: '1' })), error => error.status === 404);
  assert.equal(memory.prepare('SELECT "baseWeekdayPrice" AS w FROM "Property" WHERE id = ?').get('pa').w, 3000);

  // --- Motor de cotización: lee las filas tal cual (sin cambios en stay-quote.ts) ---
  await actions.addTarifa(form({ groupId }));
  assert.ok(renderToStaticMarkup(await PanelRates({ searchParams: Promise.resolve({ propiedad: 'pa' }) })).includes('Se cruza con: Puentes'), 'aviso de cruce con prioridad distinta');
  const seasons = rows('pa').map(row => ({ name: row.name, start: row.startDate, end: row.endDate, weekday: row.weekdayPrice, weekend: row.weekendPrice, priority: row.priority }));
  const pricing = { base: { weekday: 3000, weekend: 3400 }, seasons };
  const price = date => stayNights(date, new Date(Date.parse(date + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10), pricing)[0];
  assert.equal(price('2027-01-12').price, 5000, 'primer rango, martes');
  assert.equal(price('2027-02-10').price, 5000, 'segundo rango, miércoles');
  assert.equal(price('2027-02-12').price, 5000, 'el último día del rango se cobra a precio de temporada (regla de producción)');
  assert.equal(price('2027-02-13').price, 3400, 'fuera del rango vuelve a la tarifa fija (sábado = fin de semana)');
  assert.equal(price('2027-01-16').price, 6000, 'sábado dentro de «Enero alto»');
  assert.equal(price('2027-01-14').season, 'Enero alto', 'prioridad mayor gana en el cruce');
  assert.equal(quoteStay('2027-02-09', '2027-02-14', pricing).total, 5000 + 5000 + 5000 + 5000 + 3400);
  // Revisión de dinero: la ficha (rangos sueltos, se propagan al grupo) usa las mismas reglas que el editor nuevo.
  const { resourceInput } = load('apps/web/src/lib/panel-validation.ts');
  const rate = { name: 'Alta', startDate: '2027-01-01', endDate: '2027-01-05', weekdayPrice: 1000, weekendPrice: 1200, priority: 5 };
  assert.equal(resourceInput('rates', rate).weekdayPrice, 1000);
  for (const bad of [{ weekdayPrice: 0 }, { weekendPrice: 0 }, { priority: 1001 }, { priority: -1001 }])
    assert.throws(() => resourceInput('rates', { ...rate, ...bad }), error => error.message === 'validation', JSON.stringify(bad));
  assert.equal(resourceInput('rates', { ...rate, priority: 1000 }).priority, 1000);
  console.log('OK V11 tarifas: reglas, rangos múltiples, choques de prioridad, edición atómica, borrado completo, tarifa fija y motor de cotización.');
})().catch(error => { console.error(error); process.exitCode = 1; });
