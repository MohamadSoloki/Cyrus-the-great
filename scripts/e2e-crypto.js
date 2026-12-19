// End-to-end encrypted direct messages.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-crypto.js
const { chromium } = require('playwright');
const B = 'http://127.0.0.1:8787';
const ok = (name, pass, info = '') => { console.log(pass ? 'PASS' : 'FAIL', name, info); if (!pass) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const mk = async () => { const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const [A, Bo, C] = [await mk(), await mk(), await mk()];
  const names = ['alice', 'bobby', 'carol'];
  for (const [i, p] of [A, Bo, C].entries()) await api(p, '/register', 'POST', { handle: names[i], name: names[i][0].toUpperCase() + names[i].slice(1), password: 'testpass-12345' });
  const dmAB = (await api(A, '/direct', 'POST', { handle: 'bobby' })).j.room_id;
  const dmAC = (await api(A, '/direct', 'POST', { handle: 'carol' })).j.room_id;
  for (const p of [A, Bo]) { await p.reload(); await p.waitForSelector('#workspace:not([hidden])'); await p.waitForFunction(() => e2e.status === 'ready'); }
  const open = async (p, id) => { await p.evaluate(id => openRoom(id), id); await p.waitForSelector('#thread:not([hidden])'); await p.waitForTimeout(300); };
  const send = async (p, text) => { await p.fill('#compose-text', text); await p.press('#compose-text', 'Enter'); };
  const raw = (p, room) => p.evaluate(async room => (await (await fetch(`/api/rooms/${room}/history`)).json()).messages.map(m => m.content), room);
  await open(A, dmAB); await open(Bo, dmAB); await A.waitForTimeout(500);
  await A.waitForFunction(() => document.getElementById('lock-button').textContent === '🔒', null, { timeout: 12000 }).catch(() => {}); ok('lock shows encrypted', (await A.textContent('#lock-button')) === '🔒');
  ok('placeholder says encrypted', /encrypted/.test(await A.getAttribute('#compose-text', 'placeholder')));

  await send(A, 'meet at the secret café at 7');
  await Bo.waitForSelector('text=meet at the secret café at 7', { timeout: 6000 }).then(() => ok('recipient reads the text', true), () => ok('recipient reads the text', false));
  ok('sender sees the text', await A.isVisible('text=meet at the secret café at 7'));
  const stored = await raw(A, dmAB);
  ok('server stores only ciphertext', stored.length === 1 && stored[0].startsWith('e2e1:') && !stored[0].includes('secret'), stored[0]?.slice(0, 30));

  // safety numbers match
  const number = async p => { await p.click('#lock-button'); const t = await p.textContent('.safety-number'); await p.click('#dialog-close'); return t; };
  const [na, nb] = [await number(A), await number(Bo)];
  ok('safety numbers match', na === nb && /^\d{5}( \d{5}){5}$/.test(na), `${na} | ${nb}`);

  // reply, edit, search, pin, list preview, forward hidden
  const first = await A.evaluate(() => [...current.items.values()][0].id);
  await Bo.evaluate(id => setContext('reply', current.items.get(id)), first);
  await send(Bo, 'see you there');
  await A.waitForSelector('text=see you there', { timeout: 6000 });
  ok('reply preview shows text', (await A.textContent('.reply-preview')).includes('secret café'), await A.textContent('.reply-preview'));
  await A.evaluate(id => setContext('edit', current.items.get(id)), first);
  await A.fill('#compose-text', 'meet at the secret café at 8'); await A.press('#compose-text', 'Enter');
  await Bo.waitForSelector('text=at 8', { timeout: 6000 }).then(() => ok('edit arrives decrypted', true), () => ok('edit arrives decrypted', false));
  await api(A, `/rooms/${dmAB}/messages/${first}/pin`, 'POST', { pinned: true });
  await A.evaluate(() => sync(current)); await A.waitForTimeout(500);
  ok('pin bar shows text', (await A.textContent('#pin-preview')).includes('at 8'), await A.textContent('#pin-preview'));
  ok('forward is hidden', (await A.locator('button[aria-label="Forward message"]').count()) === 0);
  await A.click('#search-button'); await A.fill('#dialog-content input[type=search], #dialog-content input', 'secret'); await A.click('#dialog-content button[type=submit]');
  await A.waitForSelector('.search-result').then(() => ok('search finds encrypted text', true), () => ok('search finds encrypted text', false));
  await A.click('#dialog-close');
  await A.click('#home-button'); await A.evaluate(() => refreshHome());
  await A.waitForTimeout(500);
  ok('list preview shows text', (await A.textContent('.dm-row .dm-preview')).includes('see you there'), await A.textContent('.dm-row .dm-preview'));

  // a person without a key gets plain messages and an honest label
  await open(A, dmAC);
  ok('lock shows not encrypted', (await A.textContent('#lock-button')) === '🔓');
  await send(A, 'hello carol');
  await A.waitForSelector('text=hello carol');
  ok('plain fallback stores text', (await raw(A, dmAC))[0] === 'hello carol');

  // Signing in with the password locks the key and stores it on the server (an older key is locked on its next sign-in).
  const signIn = async (p, handle) => { await p.fill('#auth-form [name=handle]', handle); await p.fill('#auth-form [name=password]', 'testpass-12345'); await p.click('#auth-submit'); await p.waitForSelector('#workspace:not([hidden])'); };
  await api(A, '/logout', 'POST', {}); await A.reload(); await A.waitForSelector('#auth:not([hidden])'); await signIn(A, 'alice');
  await A.waitForFunction(() => e2e.status === 'ready');
  const own = (await api(A, `/keys/${(await api(A, '/home')).j.user.id}`)).j;
  ok('server keeps the key only in locked form', own.wrapped?.startsWith('cyrus-key1:') && !own.wrapped.includes('kty') && !JSON.stringify(own).includes('"d"'), own.wrapped?.slice(0, 16));
  ok('other people never get the locked key', (await api(Bo, `/keys/${(await api(A, '/home')).j.user.id}`)).j.wrapped === null);

  // a device with only a cookie (no password typed) cannot open the key
  const E = await mk();
  await api(E, '/login', 'POST', { handle: 'alice', password: 'testpass-12345' });
  await E.reload(); await E.waitForSelector('#workspace:not([hidden])'); await E.waitForFunction(() => e2e.status === 'locked');
  await open(E, dmAB);
  ok('cookie-only device is locked', (await E.textContent('#lock-button')) === '🔑');
  await send(E, 'should not send');
  await E.waitForSelector('#composer-error:not(:empty)');
  ok('locked device cannot send', /encryption key/.test(await E.textContent('#composer-error')));
  ok('locked device sees a label, not ciphertext', (await E.textContent('#messages')).includes('Encrypted message') && !(await E.textContent('#messages')).includes('e2e1:'));

  // second device: signing in with the password unlocks everything
  const D = await mk();
  await signIn(D, 'alice');
  await D.waitForFunction(() => e2e.status === 'ready');
  await D.evaluate(id => openRoom(id), dmAB);
  await D.waitForTimeout(1200);
  ok('new device reads history after sign-in', await D.isVisible('text=meet at the secret café at 8'));
  await D.reload(); await D.waitForSelector('#workspace:not([hidden])'); await D.waitForFunction(() => e2e.status === 'ready');
  ok('key stays on the device after reload', true);

  // reset: the other side must accept the new key before sending
  await A.evaluate(() => e2eGenerate(true));
  await Bo.reload(); await Bo.waitForSelector('#workspace:not([hidden])'); await Bo.waitForFunction(() => e2e.status === 'ready');
  await open(Bo, dmAB);
  ok('changed key is flagged', (await Bo.textContent('#lock-button')) === '⚠️');
  await send(Bo, 'blocked?');
  await Bo.waitForSelector('#composer-error:not(:empty)');
  ok('send blocked until accepted', /key changed/.test(await Bo.textContent('#composer-error')));
  await Bo.click('#lock-button'); await Bo.click('text=Accept new key');
  await Bo.waitForTimeout(300);
  ok('accepting restores encryption', (await Bo.textContent('#lock-button')) === '🔒');
  await Bo.fill('#compose-text', 'after reset'); await Bo.press('#compose-text', 'Enter');
  await A.evaluate(id => openRoom(id), dmAB).catch(() => {});
  await A.evaluate(() => sync(current)); 
  await A.waitForSelector('text=after reset', { timeout: 6000 }).then(() => ok('new key works both ways', true), () => ok('new key works both ways', false));
  for (const p of [A, Bo, C, D, E]) ok('no page errors', p.errors.length === 0, p.errors.join('|'));
  await b.close();
})();
