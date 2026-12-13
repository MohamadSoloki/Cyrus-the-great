// Group chats and calls from direct messages.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-groups.js
const { chromium } = require('playwright');
const B = 'http://127.0.0.1:8787';
const ok = (name, pass, info = '') => { console.log(pass ? 'PASS' : 'FAIL', name, info); if (!pass) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const mk = async () => { const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] }); const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const [A, Bo, C, D] = [await mk(), await mk(), await mk(), await mk()];
  const names = ['alice', 'bobby', 'carol', 'dave1'];
  for (const [i, p] of [A, Bo, C, D].entries()) await api(p, '/register', 'POST', { handle: names[i], name: names[i][0].toUpperCase() + names[i].slice(1), password: 'testpass-12345' });
  for (const p of [A, Bo, C, D]) { await p.reload(); await p.waitForSelector('#workspace:not([hidden])'); await p.click('#home-button'); }

  // create group through the dialog
  await A.click('#group-button');
  await A.fill('#dialog-content input[name=name]', 'Crew'); await A.fill('#dialog-content input[name=handles]', 'bobby, @carol');
  await A.click('#dialog-content button[type=submit]');
  await A.waitForSelector('#thread:not([hidden])');
  ok('group opens', (await A.textContent('#thread-name')) === 'Crew' && (await A.textContent('#thread-context')) === 'Group');
  const room = await A.evaluate(() => current.room.id);
  await A.fill('#compose-text', 'welcome crew'); await A.press('#compose-text', 'Enter');
  await Bo.waitForSelector('.dm-row .badge', { timeout: 12000 }).then(() => ok('member sees unread', true), () => ok('member sees unread', false));
  ok('member sees group in list', (await Bo.textContent('.dm-row .nav-label')) === 'Crew');
  ok('outsider cannot read', (await api(D, `/rooms/${room}/history`)).s === 404);
  ok('outsider cannot join call', await D.evaluate(r => new Promise(res => { const w = new WebSocket(`ws://${location.host}/api/rooms/${r}/voice`); w.onclose = () => res(true); w.onopen = () => setTimeout(() => res(false), 500); }), room));

  // details: people list, add, leave
  await A.click('#details-button').catch(() => {});
  if (await A.getAttribute('#details-button', 'aria-expanded') !== 'true') await A.click('#details-button');
  await A.waitForSelector('text=People · 3');
  ok('people listed', true);
  await A.click('text=Add person'); await A.fill('#dialog-content input[name=handle]', 'dave1'); await A.click('#dialog-content button[type=submit]');
  await A.waitForSelector('text=People · 4');
  await D.waitForSelector('.dm-row', { timeout: 12000 }).then(() => ok('added person sees group', true), () => ok('added person sees group', false));
  ok('added person reads history', (await api(D, `/rooms/${room}/history`)).s === 200);
  await C.click('.dm-row'); await C.waitForSelector('#thread:not([hidden])');
  if (await C.getAttribute('#details-button', 'aria-expanded') !== 'true') await C.click('#details-button');
  await C.click('text=Leave group'); await C.click('#dialog-content button[type=submit]');
  await C.waitForSelector('.dm-row', { state: 'detached', timeout: 4000 }).then(() => ok('leaver loses group', true), () => ok('leaver loses group', false));
  ok('leaver cannot read', (await api(C, `/rooms/${room}/history`)).s === 404);
  ok('group add rejects unknown handle', (await api(A, `/rooms/${room}/people`, 'POST', { handle: 'nobody1' })).s === 404);

  // call from a direct message
  const dm = (await api(A, '/direct', 'POST', { handle: 'bobby' })).j.room_id;
  await A.reload(); await A.waitForSelector('#workspace:not([hidden])'); await A.click('#home-button');
  await Bo.reload(); await Bo.waitForSelector('#workspace:not([hidden])'); await Bo.click('#home-button');
  await A.evaluate(id => openRoom(id), dm); await Bo.evaluate(id => openRoom(id), dm);
  await A.waitForSelector('#call-button:not([hidden])');
  ok('stage hidden before a call', await Bo.isHidden('#voice-stage'));
  await A.click('#call-button');
  await A.waitForSelector('#voice-session:not([hidden])');
  ok('timeline stays visible in a call', await A.isVisible('#timeline') && await A.isVisible('#composer'));
  await Bo.waitForSelector('#voice-stage:not([hidden])', { timeout: 5000 }).then(() => ok('callee sees the call', true), () => ok('callee sees the call', false));
  ok('callee sees who is calling', /Alice is in a call/.test(await Bo.textContent('#voice-room-title')), await Bo.textContent('#voice-room-title'));
  await Bo.click('#voice-join-mic');
  await Bo.waitForSelector('#voice-session:not([hidden])');
  await A.waitForTimeout(4000);
  const peers = await Promise.all([A, Bo].map(p => p.evaluate(() => voiceCall?.peers.size)));
  ok('both connected', peers[0] === 1 && peers[1] === 1, peers.join());
  await A.screenshot({ path: process.env.SHOT || '/tmp/call.png' });
  await A.click('#voice-leave'); await Bo.click('#voice-leave');
  await Bo.waitForSelector('#voice-stage', { state: 'hidden', timeout: 5000 }).then(() => ok('stage closes after call', true), () => ok('stage closes after call', false));
  for (const p of [A, Bo, C, D]) ok('no page errors', p.errors.length === 0, p.errors.join('|'));
  await b.close();
})();
