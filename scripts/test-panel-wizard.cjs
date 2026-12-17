// T-5707: «Crear propiedad» por pasos (PropertyWizard + data-step en PropertyForm) y totales de «Mis referidores».
const assert = require('node:assert/strict'), fs = require('node:fs');
const { load, req, memory, setSession, mockModule } = require('./test-property-access.cjs');
const React = req('react'), { renderToStaticMarkup } = req('react-dom/server'), { createTranslator, NextIntlClientProvider } = req('next-intl');
const messages = JSON.parse(fs.readFileSync('apps/web/messages/es.json', 'utf8'));
const t = createTranslator({ locale: 'es', messages, namespace: 'panel' });

// 1) Cada campo del alta pertenece a su paso (el envoltorio oculta los demás; el formulario es el mismo).
const PropertyForm = load('apps/web/src/components/panel/PropertyForm.tsx').default;
const formHtml = renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale: 'es', messages, timeZone: 'UTC' }, React.createElement(PropertyForm, { formId: 'new-property' })));
assert.ok(formHtml.includes('<form id="new-property"'), 'formId en el <form>');
const stepOf = name => { const at = formHtml.indexOf(`name="${name}"`); assert.ok(at > 0, name); const before = formHtml.slice(0, at); return before.slice(before.lastIndexOf('data-step="') + 11).split('"')[0]; };
const expected = { rentalType: '1', titleEs: '1', titleEn: '1', titleFr: '1', descEs: '1', descEn: '1', descFr: '1', address: '2', state: '2', destinationCity: '2',
  maxGuests: '3', bedrooms: '3', bathrooms: '3', baseWeekdayPrice: '3', baseWeekendPrice: '3', cleaningPrice: '3', contactName: '5', whatsapp: '5', cleaningWhatsapp: '5', contactEmail: '5', icalUrl: '6' };
for (const [name, step] of Object.entries(expected)) assert.equal(stepOf(name), step, name);
for (const [name, lang] of [['titleEs', 'es'], ['descEn', 'en'], ['titleFr', 'fr']]) { const before = formHtml.slice(0, formHtml.indexOf(`name="${name}"`)); assert.ok(before.slice(before.lastIndexOf('<label')).includes(`data-lang="${lang}"`), name); }
assert.ok(formHtml.includes('data-form-save'), 'el botón propio del formulario se puede ocultar en el asistente');
assert.match(fs.readFileSync('apps/web/src/app/[locale]/panel/propiedades/[id]/page.tsx', 'utf8'), /<PropertyForm(?![^>]*formId)/, 'la edición no usa el asistente');

// 2) T-6269 (V5): apartados seguidos con índice. El mismo PropertyForm (sectioned) pinta los seis apartados en orden,
// con encabezado en negritas; el apartado 4 trae «Subir fotos» (guarda el borrador y abre la pestaña Fotos).
let rentalType = 'nocturna';
const RentalType = load('apps/web/src/components/panel/PropertyRentalType.tsx').default;
const SectionedForm = load('apps/web/src/components/panel/PropertyForm.tsx').default;
const sectioned = () => renderToStaticMarkup(React.createElement(NextIntlClientProvider, { locale: 'es', messages, timeZone: 'UTC' }, React.createElement(RentalType, { initial: rentalType }, React.createElement(SectionedForm, { formId: 'new-property', sectioned: true }))));
let formPage = sectioned();
const headings = [...formPage.matchAll(/<h2 id="new-property-step-(\d)-title"[^>]*class="([^"]*)"[^>]*>(.*?)<\/h2>/g)];
assert.deepEqual(headings.map(match => match[1]), ['1', '2', '3', '4', '5', '6'], 'seis apartados en orden');
assert.ok(headings.every(match => match[2].includes('font-bold')), 'encabezados en negritas');
assert.ok(headings[1][3].startsWith('2. ' + t('wizardSteps.location')));
for (const [name, step] of Object.entries(expected)) {
  const at = formPage.indexOf(`name="${name}"`), before = formPage.slice(0, at);
  assert.equal(before.slice(before.lastIndexOf('data-step-section="') + 19).split('"')[0], step, 'apartado de ' + name);
}
const upload = formPage.match(/<button type="button"[^>]*>(?:(?!<\/button>).)*<\/button>/g).find(html => html.includes(t('uploadPhotos')));
assert.ok(upload && formPage.indexOf(t('uploadPhotos')) > formPage.indexOf('data-step-section="4"') && formPage.indexOf(t('uploadPhotos')) < formPage.indexOf('data-step-section="5"'), 'Subir fotos en el apartado 4');
assert.ok(!formPage.includes('data-form-save'), 'sin el botón propio del formulario');
assert.match(fs.readFileSync('apps/web/src/components/panel/PropertyForm.tsx', 'utf8'), /\$\{toPhotos \? '#fotos' : ''\}/, 'tras guardar con «Subir fotos» abre #fotos');
assert.match(fs.readFileSync('apps/web/src/app/[locale]/panel/propiedades/[id]/page.tsx', 'utf8'), /id="fotos" data-tab-panel="photos"/, 'la ficha tiene el ancla #fotos en la pestaña Fotos');
rentalType = 'anual'; formPage = sectioned();
assert.ok(formPage.includes(t('wizardCalendarAnnual')) && !formPage.includes('name="icalUrl"'), 'renta anual: aviso en lugar del calendario');
rentalType = 'nocturna';

// El índice: un botón por apartado, uno activo, Guardar borrador y Crear envían el mismo formulario, sin Siguiente.
let states = [], index = 0;
const root = { current: { scrollIntoView() {} } };
mockModule('react', { ...React, useState(initial) { const slot = index++; if (!(slot in states)) states[slot] = initial; return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }]; }, useRef: () => root, useEffect() {} });
mockModule('next-intl', { useTranslations: ns => createTranslator({ locale: 'es', messages, namespace: ns }) });
mockModule('@/i18n/navigation', { Link: ({ href, children, ...props }) => React.createElement('a', { ...props, href: '/es' + href }, children) });
const Wizard = load('apps/web/src/components/panel/PropertyWizard.tsx').default;
global.requestAnimationFrame = callback => callback();
const scrolled = [], focused = [];
global.document = { getElementById: id => ({ scrollIntoView: () => scrolled.push(id), querySelector: () => ({ focus: () => focused.push(id) }) }) };
global.window = { matchMedia: () => ({ matches: true }) };
const render = () => { index = 0; return Wizard({ formId: 'new-property', children: React.createElement('form', { id: 'new-property' }) }); };
const html = () => renderToStaticMarkup(render());
let page = html();
assert.ok(page.includes('data-current-step="1"') && page.includes('data-lang="es"') && page.includes('name="wizard-lang"'));
assert.equal((page.match(/aria-current="step"/g) || []).length, 1);
assert.equal((page.match(/aria-controls="new-property-step-\d"/g) || []).length, 6);
assert.equal((page.match(/form="new-property"/g) || []).length, 2, 'Guardar borrador y Crear envían el mismo formulario');
assert.ok(page.includes(t('wizardTop')) && !page.includes('Siguiente'), 'Volver al inicio en vez de Siguiente');
const buttons = () => { const all = []; const walk = node => { if (!node || typeof node !== 'object') return; if (node.type === 'button') all.push(node); React.Children.toArray(node.props?.children).forEach(walk); }; walk(render()); return all; };
// Tocar el apartado 3 del índice: lo marca activo, desplaza a su sección y enfoca su encabezado.
buttons().find(button => button.props['aria-controls'] === 'new-property-step-3').props.onClick();
assert.equal(states[0], 3); assert.deepEqual(scrolled, ['new-property-step-3']); assert.deepEqual(focused, ['new-property-step-3']);
// Al guardar falta el título en inglés (idioma oculto): se abre ese idioma, se marca su apartado y se señala.
const field = { reported: 0, reportValidity() { this.reported++; }, closest: sel => sel === '[data-step]' ? { dataset: { step: '1' } } : sel === '[data-lang]' ? { dataset: { lang: 'en' } } : null };
let prevented = false;
render().props.onInvalidCapture({ target: field, preventDefault() { prevented = true; } });
assert.equal(states[0], 1); assert.equal(states[1], 'en'); assert.ok(prevented); assert.equal(field.reported, 1);
// Campo de otro apartado sin idioma: el navegador lo señala solo (no se impide), el índice marca su apartado.
prevented = false;
render().props.onInvalidCapture({ target: { closest: sel => sel === '[data-step]' ? { dataset: { step: '5' } } : null }, preventDefault() { prevented = true; } });
assert.equal(states[0], 5); assert.equal(prevented, false);
delete global.document; delete global.window;

(async () => { try {
  // 3) Referidores: consultas referidas solo de casas propias para el dueño; ADMIN cuenta todas.
  const { listPartners } = load('apps/web/src/lib/referrals.ts');
  memory.prepare(`INSERT INTO "Partner" (id, name, "commissionPercent", active, "ownerId") VALUES ('pt', 'Ana QA', '12.50', 1, 'a')`).run();
  memory.prepare(`UPDATE "Message" SET "referredByPartnerId" = 'pt'`).run();
  const own = (await listPartners({ id: 'a', role: 'COLLABORATOR' })).find(row => row.id === 'pt');
  assert.equal(own.inquiryCount, 1, 'el dueño solo cuenta consultas de sus casas (ma, no mb)');
  const all = (await listPartners({ id: 'admin', role: 'ADMIN' })).find(row => row.id === 'pt');
  assert.equal(all.inquiryCount, 2);
  assert.equal(own.linkCode, null);
  setSession({ user: { id: 'a' } });
  console.log('OK asistente de alta (pasos, validación, salto al campo, idiomas, fotos, renta anual) y totales de referidores acotados.');
} finally { memory.close(); } })().catch(error => { console.error(error); process.exitCode = 1; });
