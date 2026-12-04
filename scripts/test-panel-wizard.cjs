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

// 2) El asistente: pasos, validación por paso, salto al paso del campo que falta y botones finales.
let states = [], index = 0, rentalType = 'nocturna';
const root = { current: null };
mockModule('react', { ...React, useState(initial) { const slot = index++; if (!(slot in states)) states[slot] = initial; return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }]; }, useRef: () => root });
mockModule('next-intl', { useTranslations: ns => createTranslator({ locale: 'es', messages, namespace: ns }) });
mockModule('@/i18n/navigation', { Link: ({ href, children, ...props }) => React.createElement('a', { ...props, href: '/es' + href }, children) });
mockModule('./PropertyRentalType', { usePropertyRentalType: () => ({ rentalType }) });
const Wizard = load('apps/web/src/components/panel/PropertyWizard.tsx').default;
global.requestAnimationFrame = callback => callback();
const render = () => { index = 0; return Wizard({ formId: 'new-property', children: React.createElement('form', { id: 'new-property' }) }); };
const html = () => renderToStaticMarkup(render());
let page = html();
assert.ok(page.includes('data-current-step="1"') && page.includes('data-lang="es"'));
assert.ok(page.includes(t('wizardStep', { step: 1, total: 6 })) && page.includes(t('wizardNext', { step: t('wizardSteps.location') })));
assert.equal((page.match(/aria-current="step"/g) || []).length, 1);
assert.ok(page.includes('name="wizard-lang"') && !page.includes(`>${t('wizardCreate')}</button>`), 'sin botón Crear antes del último paso');
assert.equal((page.match(/form="new-property"/g) || []).length, 1, 'Guardar borrador envía el mismo formulario');

const field = (step, valid, extra = {}) => ({ checkValidity: () => valid, reported: 0, reportValidity() { this.reported++; return valid; }, closest: sel => sel === '[data-step]' ? { dataset: { step: String(step) } } : null, dataset: {}, ...extra });
const button = label => { const all = []; const walk = node => { if (!node || typeof node !== 'object') return; if (node.type === 'button') all.push(node); React.Children.toArray(node.props?.children).forEach(walk); }; walk(render()); return all.find(b => renderToStaticMarkup(React.createElement('span', null, b.props.children)).includes(label)); };
// Siguiente con un campo inválido: no avanza y lo señala.
const bad = field(1, false); root.current = { querySelectorAll: () => [bad], querySelector: () => null };
button(t('wizardNext', { step: t('wizardSteps.location') })).props.onClick();
assert.equal(states[0], 1); assert.equal(bad.reported, 1);
// Válido: avanza.
root.current = { querySelectorAll: () => [field(1, true)], querySelector: () => null };
button(t('wizardNext', { step: t('wizardSteps.location') })).props.onClick();
assert.equal(states[0], 2);
// Al guardar falta un dato del paso 1 (en inglés): se abre ese paso y ese idioma.
let prevented = false; const missing = field(1, false, { closest: sel => sel === '[data-step]' ? { dataset: { step: '1' } } : sel === '[data-lang]' ? { dataset: { lang: 'en' } } : null });
render().props.onInvalidCapture({ target: missing, preventDefault() { prevented = true; } });
assert.equal(states[0], 1); assert.equal(states[1], 'en'); assert.ok(prevented); assert.equal(missing.reported, 1);
// Paso 4 (fotos): aviso de que se suben en la ficha. Paso 6: botón Crear; renta anual: aviso.
states[0] = 4; assert.ok(html().includes(t('wizardPhotosHint')));
states[0] = 6; rentalType = 'anual'; page = html();
assert.ok(page.includes(`>${t('wizardCreate')}</button>`) && page.includes(t('wizardCalendarAnnual')));
assert.equal((page.match(/form="new-property"/g) || []).length, 2);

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
