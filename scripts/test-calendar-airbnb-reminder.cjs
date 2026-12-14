// Aviso al bloquear: Airbnb tarda ~3 h en leer el calendario del portal, así que se ofrece abrir el calendario de esa
// casa en Airbnb. El enlace sale del iCal de Airbnb ya conectado y nunca lleva su token. SQLite en memoria; sin red.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, memory, req, mockModule, setSession } = require('./test-property-access.cjs');
const React = req('react');
let hooks = {}, index = 0, locale = 'es';
mockModule('react', { ...React, useState(initial) {
  const slot = index++;
  if (!(slot in hooks)) hooks[slot] = typeof initial === 'function' ? initial() : initial;
  return [hooks[slot], value => { hooks[slot] = typeof value === 'function' ? value(hooks[slot]) : value; }];
} });
mockModule('next-intl', { useLocale: () => locale, useTranslations: namespace => req('next-intl').createTranslator({ locale, namespace,
  messages: JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')), onError: error => { throw error; } }) });
mockModule('@/i18n/navigation', { useRouter: () => ({ refresh() {} }) });
const { default: Board } = load('apps/web/src/components/CalendarBoard.tsx');
const { occupationCalendar, airbnbCalendarHref } = load('apps/web/src/lib/occupation-calendar.ts');
const find = (node, predicate, out = []) => { if (!node || typeof node !== 'object') return out; if (predicate(node)) out.push(node); for (const child of [node.props?.children].flat(Infinity)) find(child, predicate, out); return out; };

(async () => {
  const nativeFetch = global.fetch;
  try {
    // 1) Del iCal de Airbnb al calendario del anuncio: solo el número, sin token.
    assert.equal(airbnbCalendarHref('https://www.airbnb.mx/calendar/ical/123456.ics?s=SECRETO'), 'https://www.airbnb.mx/multicalendar/123456');
    assert.equal(airbnbCalendarHref('webcal://WWW.AIRBNB.COM/calendar/ical/42.ics'), 'https://www.airbnb.com/multicalendar/42');
    assert.equal(airbnbCalendarHref('https://www.airbnb.com.mx/calendar/ical/7.ics?s=x'), 'https://www.airbnb.com.mx/multicalendar/7');
    for (const url of ['https://calendar.google.com/x.ics', 'https://evil.example/airbnb.mx/calendar/ical/1.ics', 'https://www.airbnb.mx.evil.example/calendar/ical/1.ics', 'https://www.airbnb.mx/calendar/ical/abc.ics', 'fa'])
      assert.equal(airbnbCalendarHref(url), null, url);

    // 2) El cargador lo agrega por casa y no manda la URL del feed ni su token al navegador.
    memory.prepare('UPDATE IcalFeed SET url = ? WHERE id = ?').run('https://www.airbnb.mx/calendar/ical/987.ics?s=TOKENSECRETO', 'fa');
    setSession({ user: { id: 'a' } });
    const data = await occupationCalendar({ id: 'a', role: 'COLLABORATOR' }, 'es');
    assert.equal(data.propiedades.find(p => p.id === 'pa').airbnbCalendarHref, 'https://www.airbnb.mx/multicalendar/987');
    assert.ok(data.propiedades.filter(p => p.id !== 'pa').every(p => p.airbnbCalendarHref === null));
    assert.ok(!JSON.stringify(data).includes('TOKENSECRETO'), 'El token del iCal no viaja');

    // 3) Guardar un bloqueo muestra el aviso con el enlace solo en la casa que tiene Airbnb conectado.
    global.fetch = async () => new Response('{}', { status: 201 });
    const year = new Date().getFullYear(), month = String(new Date().getMonth() + 1).padStart(2, '0');
    const day = d => `${year}-${month}-${String(d).padStart(2, '0')}`;
    for (locale of ['es', 'en', 'fr']) {
      const t = JSON.parse(fs.readFileSync('apps/web/messages/' + locale + '.json', 'utf8')).occupationCalendar;
      for (const href of ['https://www.airbnb.mx/multicalendar/987', null]) {
        hooks = {};
        const propiedades = [{ id: 'pa', slug: 'pa', title: 'Casa', airbnbCalendarHref: href }];
        const render = () => { index = 0; return Board({ propiedades, bookings: [] }); };
        const dayButton = d => find(render(), n => n.type === 'button' && n.props['aria-label']?.startsWith(day(d) + ' ·'))[0];
        dayButton(20).props.onClick(); dayButton(22).props.onClick();
        await find(render(), n => n.type === 'button' && n.props.onClick?.name === 'save')[0].props.onClick();
        const links = find(render(), n => n.type === 'a' && n.props.href === href);
        const text = JSON.stringify(find(render(), n => n.props?.role === 'status').map(n => n.props.children));
        if (href) {
          assert.equal(links.length, 1, locale + ': enlace a Airbnb');
          assert.equal(links[0].props.target, '_blank'); assert.equal(links[0].props.rel, 'noopener noreferrer');
          assert.ok(text.includes(t.airbnbDelay) && text.includes(t.saved), locale + ': aviso del retraso');
          // Elegir otro día lo quita.
          dayButton(25).props.onClick();
          assert.ok(!JSON.stringify(find(render(), n => n.props?.role === 'status').map(n => n.props.children)).includes(t.airbnbDelay));
        } else assert.ok(!text.includes(t.airbnbDelay) && text.includes(t.saved), locale + ': sin Airbnb, sin aviso');
      }
    }
    console.log('OK aviso Airbnb al bloquear: enlace solo con el número del anuncio (sin token), por casa, es/en/fr.');
  } finally { global.fetch = nativeFetch; memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
