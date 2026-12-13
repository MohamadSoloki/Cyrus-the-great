// Find people by phone number, including the Android contact-list bridge (faked here).
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-contacts.js
const { chromium } = require('playwright');
const B = 'http://127.0.0.1:8787';
const ok = (name, pass, info = '') => { console.log(pass ? 'PASS' : 'FAIL', name, info); if (!pass) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const mk = async () => { const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const [A, Bo, C] = [await mk(), await mk(), await mk()];
  for (const [i, p] of [A, Bo, C].entries()) await api(p, '/register', 'POST', { handle: ['alice', 'bobby', 'carol'][i], name: ['Alice', 'Bobby', 'Carol'][i], password: 'testpass-12345' });
  for (const p of [A, Bo, C]) { await p.reload(); await p.waitForSelector('#workspace:not([hidden])'); }

  // Alice adds her number through the dialog (local format + country code)
  await A.click('#contact-button'); await A.click('text=My number');
  await A.fill('input[name=cc]', '98'); await A.fill('input[name=phone]', '0912 123 4567');
  await A.click('#dialog-content button[type=submit]');
  await A.waitForSelector('.toast, [role=status]', { timeout: 3000 }).catch(() => {});
  ok('number saved hashed', (await api(A, '/phone')).j.set === true);

  // Bobby cannot take the same number, and bad numbers are rejected
  ok('duplicate number refused', (await api(Bo, '/phone', 'PUT', { phone: '+98 912 123 4567' })).s === 409);
  ok('local number without + refused', (await api(Bo, '/phone', 'PUT', { phone: '09121234567' })).s === 400);
  await api(Bo, '/phone', 'PUT', { phone: '+4915112345678', discoverable: false });
  ok('batch limit', (await api(Bo, '/contacts/match', 'POST', { numbers: Array(3001).fill('+98912') })).s === 400);

  // Carol searches by hand with the Iranian local format
  await C.evaluate(() => localStorage.setItem('cyrus.cc', '98'));
  await C.click('#contact-button');
  await C.fill('input[name=phone]', '09121234567'); await C.click('#dialog-content button:has-text("Search")');
  await C.waitForSelector('.contact-row');
  ok('Carol finds Alice', (await C.textContent('.contact-row')).includes('@alice'));
  await C.click('.contact-row button');
  await C.waitForFunction(() => current?.room.peer_id, null, { timeout: 5000 }).then(() => ok('Message opens the chat', true), () => ok('Message opens the chat', false));

  // hidden numbers and your own number match nothing
  ok('hidden number not found', (await api(C, '/contacts/match', 'POST', { numbers: ['+4915112345678'] })).j.length === 0);
  ok('own number not found', (await api(A, '/contacts/match', 'POST', { numbers: ['+989121234567'] })).j.length === 0);

  // Android bridge: fake CyrusAndroid answering with a contact list
  const D = await mk();
  await api(D, '/register', 'POST', { handle: 'dave', name: 'Dave', password: 'testpass-12345' });
  await D.addInitScript(() => { window.CyrusAndroid = { request() { setTimeout(() => window.onCyrusContacts(JSON.stringify([{ name: 'Ali from work', number: '0912 123 4567' }, { name: 'Nobody', number: '+19995550100' }])), 50); } }; });
  await D.evaluate(() => localStorage.setItem('cyrus.cc', '98'));
  await D.reload(); await D.waitForSelector('#workspace:not([hidden])');
  await D.click('#contact-button'); await D.click('text=Check my contacts');
  await D.waitForSelector('.contact-row');
  const row = await D.textContent('.contact-row');
  ok('contact list match shows the contact name', row.includes('Alice') && row.includes('Ali from work'), row);
  ok('only registered contacts listed', (await D.locator('.contact-row').count()) === 1);
  await D.evaluate(() => window.onCyrusContacts('{"error":"denied"}'));
  await D.waitForSelector('#dialog-content .form-error:not(:empty)');
  ok('denied permission explained', (await D.textContent('#dialog-content .form-error')).includes('permission'));

  // removing the number
  await api(A, '/phone', 'PUT', { phone: null });
  ok('removed number no longer found', (await api(D, '/contacts/match', 'POST', { numbers: ['+989121234567'] })).j.length === 0);
  for (const p of [A, Bo, C, D]) ok('no page errors', p.errors.length === 0, p.errors.join('|'));
  await b.close();
})();
