// T-5712: ficha «Editar» por pestañas (PropertyTabs). Todo sigue montado; solo cambia qué bloque se ve.
const assert = require('node:assert/strict'), fs = require('node:fs');
const { load, req, mockModule } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { createTranslator } = req('next-intl');
const messages = JSON.parse(fs.readFileSync('apps/web/messages/es.json', 'utf8'));
const t = createTranslator({ locale: 'es', messages, namespace: 'panel' });

// 1) Cada editor vive en su pestaña dentro de la página (fuente: el orden y los proveedores no cambian).
const source = fs.readFileSync('apps/web/src/app/[locale]/panel/propiedades/[id]/page.tsx', 'utf8');
const panelOf = component => { const at = source.indexOf(`<${component}`); assert.ok(at > 0, component); const before = source.slice(0, at); return before.slice(before.lastIndexOf('data-tab-panel="') + 16).split('"')[0]; };
for (const [component, tab] of [['PropertyForm', 'details'], ['PropertyPresentationEditor', 'details'], ['ResourceEditor propertyId={id} resource="rates"', 'rates'],
  ['AvailabilityEditor', 'rates'], ['IcalFeedsEditor', 'rates'], ['SectionSlider', 'photos'], ['ResourceEditor propertyId={id} resource="media"', 'photos'], ['PropertySectionsEditor', 'sections']])
  assert.equal(panelOf(component), tab, component);
assert.ok(source.indexOf('<PropertyRentalType') < source.indexOf('data-tab-panel="details"') && source.indexOf('</PropertyRentalType>') > source.indexOf('</RentalTypeResources>'), 'Datos y Tarifas comparten el tipo de renta');
assert.ok(source.includes('<AnnualOnly>'), 'Renta anual: aviso en la pestaña de tarifas');

// 2) El componente: 4 pestañas, una activa, clic cambia, campo inválido abre su pestaña.
let states = [], index = 0;
mockModule('react', { ...React, useState(initial) { const slot = index++; if (!(slot in states)) states[slot] = initial; return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }]; }, useRef: () => ({ current: null }), useEffect() {} });
mockModule('next-intl', { useTranslations: ns => createTranslator({ locale: 'es', messages, namespace: ns }) });
const Tabs = load('apps/web/src/components/panel/PropertyTabs.tsx').default;
const render = () => { index = 0; return Tabs({ children: React.createElement('div', { 'data-tab-panel': 'details' }) }); };
const buttons = () => { const all = []; const walk = node => { if (!node || typeof node !== 'object') return; if (node.type === 'button') all.push(node); React.Children.toArray(node.props?.children).forEach(walk); }; walk(render()); return all; };
let html = renderToStaticMarkup(render());
assert.ok(html.includes('data-current-tab="details"'));
assert.equal(buttons().length, 4);
for (const name of ['details', 'photos', 'rates', 'sections']) assert.ok(html.includes(`>${t(`editTab.${name}`)}</button>`), name);
assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
buttons().find(button => button.props.children === t('editTab.rates')).props.onClick();
assert.equal(states[0], 'rates'); assert.ok(renderToStaticMarkup(render()).includes('data-current-tab="rates"'));
render().props.onInvalidCapture({ target: { closest: () => ({ dataset: { tabPanel: 'details' } }) } });
assert.equal(states[0], 'details', 'Un dato obligatorio de Datos abre Datos');

// 3) Los textos existen en los tres idiomas.
for (const locale of ['es', 'en', 'fr']) {
  const panel = JSON.parse(fs.readFileSync(`apps/web/messages/${locale}.json`, 'utf8')).panel;
  assert.ok(panel.editTabs && panel.editRatesAnnual && ['details', 'photos', 'rates', 'sections'].every(name => panel.editTab[name]), locale);
}
console.log('OK ficha por pestañas: cada editor en su pestaña, una activa, clic y campo inválido cambian de pestaña, textos es/en/fr.');
