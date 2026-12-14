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
    // 4) WhatsApp a la administradora (Property.ownerId) cuando bloquea o aparta otra persona; nunca deshace el bloqueo.
    global.fetch = nativeFetch;
    const blockRoute = load('apps/web/src/app/api/properties/[id]/calendar-blocks/route.ts');
    const holdRoute = load('apps/web/src/app/api/panel/vender/apartar/route.ts');
    const post = (data, headers = {}) => new Request('http://localhost/test', { method: 'POST', headers: { 'Content-Type': 'application/json', referer: 'http://localhost/es/panel', ...headers }, body: JSON.stringify(data) });
    const future = d => `${new Date().getFullYear() + 2}-03-${String(d).padStart(2, '0')}`;
    const block = async (user, start, end) => { setSession({ user: { id: user } }); const r = await blockRoute.POST(post({ startDate: future(start), endDate: future(end) }), { params: Promise.resolve({ id: 'pa' }) }); assert.equal(r.status, 201); return (await r.json()).ownerNotice; };
    memory.prepare('UPDATE Property SET whatsapp = ? WHERE id = ?').run('5213312345678', 'pa');
    const notice = await block('admin', 1, 3);
    assert.ok(notice.startsWith('https://wa.me/5213312345678?text='), 'wa.me al WhatsApp de la casa');
    const text = decodeURIComponent(notice.split('text=')[1]);
    assert.ok(text.includes('https://www.airbnb.mx/multicalendar/987') && text.includes('pa') && !text.includes('TOKENSECRETO'), text);
    assert.equal(await block('a', 4, 6), null, 'La administradora no se avisa a sí misma');
    memory.prepare('UPDATE Property SET whatsapp = NULL WHERE id = ?').run('pa');
    assert.equal(await block('admin', 7, 9), null, 'Sin WhatsApp de contacto, sin aviso');
    memory.prepare('UPDATE Property SET whatsapp = ? WHERE id = ?').run('5213312345678', 'pa');
    memory.prepare('UPDATE IcalFeed SET url = ? WHERE id = ?').run('https://calendar.google.com/x.ics', 'fa');
    assert.equal(await block('admin', 10, 12), null, 'Sin iCal de Airbnb, sin aviso');
    memory.prepare('UPDATE IcalFeed SET url = ? WHERE id = ?').run('https://www.airbnb.mx/calendar/ical/987.ics?s=TOKENSECRETO', 'fa');
    assert.equal(memory.prepare("SELECT count(*) n FROM BlockDate WHERE propertyId = 'pa'").get().n, 4, 'Los cuatro bloqueos quedaron');
    // Apartado: el aviso viaja junto al resultado.
    setSession({ user: { id: 'admin' } });
    const held = await holdRoute.POST(post({ propertyId: 'pa', start: future(20), end: future(22), guests: 2, name: 'Cliente' }, { 'x-forwarded-for': '10.9.9.9' }));
    assert.equal(held.status, 201);
    const heldBody = await held.json();
    assert.ok(heldBody.blockId && heldBody.ownerNotice?.startsWith('https://wa.me/5213312345678?text='), JSON.stringify(heldBody));
    // El tablero pinta el botón con el enlace que devolvió el servidor.
    locale = 'es'; hooks = {};
    const t = JSON.parse(fs.readFileSync('apps/web/messages/es.json', 'utf8')).occupationCalendar;
    global.fetch = async () => new Response(JSON.stringify({ success: true, ownerNotice: notice }), { status: 201 });
    const render = () => { index = 0; return Board({ propiedades: [{ id: 'pa', slug: 'pa', title: 'Casa', airbnbCalendarHref: null }], bookings: [] }); };
    const dayButton = d => find(render(), n => n.type === 'button' && n.props['aria-label']?.startsWith(day(d) + ' ·'))[0];
    dayButton(20).props.onClick(); dayButton(22).props.onClick();
    await find(render(), n => n.type === 'button' && n.props.onClick?.name === 'save')[0].props.onClick();
    const wa = find(render(), n => n.type === 'a' && n.props.href === notice);
    assert.equal(wa.length, 1); assert.ok(JSON.stringify(wa[0].props.children).includes(t.airbnbNotifyOwner));
    console.log('OK aviso Airbnb al bloquear: enlace solo con el número del anuncio (sin token), por casa, es/en/fr; WhatsApp a la administradora al bloquear o apartar otra persona.');
  } finally { global.fetch = nativeFetch; memory.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
