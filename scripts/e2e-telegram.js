// The Telegram-style layout: one chat list with folders, bubbles, a call bar on top, and the Discord layout still intact.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-telegram.js
const { chromium } = require('playwright');
const ok = (n, p, i = '') => { console.log(p ? 'PASS' : 'FAIL', n, i); if (!p) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const mk = async (w = 1280, h = 800, extra = {}) => { const p = await (await b.newContext({ viewport: { width: w, height: h }, permissions: ['microphone'], ...extra })).newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto('http://127.0.0.1:8787'); return p; };
  const api = (p, path, body, method = 'POST') => p.evaluate(async ([path, body, method]) => (await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json().catch(() => ({})), [path, body, method]);
  const send = (p, room, content) => p.evaluate(async ([room, content]) => { await fetch(`/api/rooms/${room}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, nonce: crypto.randomUUID() }) }); }, [room, content]);
  const A = await mk(), B = await mk();
  await api(A, '/register', { handle: 'alice', name: 'Alice', password: 'testpass-12345' });
  await api(B, '/register', { handle: 'bobby', name: 'Bobby', password: 'testpass-12345' });
  const sp = (await api(A, '/spaces', { name: 'Cafe' })).space_id;
  await api(A, `/spaces/${sp}/rooms`, { name: 'lounge', voice: true });
  await api(A, '/direct', { handle: 'bobby' });
  await A.reload(); await A.waitForSelector('#workspace:not([hidden])');
  const home = await api(A, '/home', null, 'GET');
  const dm = home.rooms.find(r => !r.space_id), general = home.rooms.find(r => r.space_id && !r.voice);
  await send(B, dm.id, 'hello from bobby'); await send(A, dm.id, 'hello from alice'); await send(A, general.id, 'cafe news');
  ok('discord layout is the default', (await A.getAttribute('html', 'data-layout')) === 'discord' && await A.isVisible('.rail') && await A.isHidden('#tg-folders'));
  // Choose the layout in Settings > Appearance.
  await A.click('#settings-button'); await A.getByText('Appearance', { exact: true }).first().click();
  await A.getByText('Telegram style').first().click(); await A.keyboard.press('Escape');
  ok('layout switches without reload', (await A.getAttribute('html', 'data-layout')) === 'telegram' && await A.isHidden('.rail') && await A.isVisible('#tg-folders'));
  await A.reload(); await A.waitForSelector('#workspace:not([hidden])'); await A.waitForSelector('#tg-list .dm-row');
  ok('choice survives reload', (await A.getAttribute('html', 'data-layout')) === 'telegram');
  const names = await A.$$eval('#tg-list .dm-row .dm-top .nav-label', els => els.map(e => e.textContent));
  ok('one list holds direct chats and community rooms', names.some(n => n === 'Bobby') && names.includes('# general') && names.includes('lounge'), names.join('|'));
  await A.click('#tg-folders button >> text=Direct'); await A.waitForTimeout(200);
  ok('Direct folder shows only direct chats', await A.$$eval('#tg-list .dm-row', els => els.length) === 1);
  await A.click('#tg-folders button >> text=Cafe'); await A.waitForTimeout(200);
  ok('community folder shows its rooms', await A.$$eval('#tg-list .dm-row', els => els.length) === 2);
  await A.click('#tg-folders button >> text=All'); await A.locator('#tg-list .dm-row', { hasText: 'Bobby' }).click(); await A.waitForSelector('.message.own');
  const own = await A.$eval('.message.own .message-body', e => e.getBoundingClientRect().left), other = await A.$eval('.message:not(.own) .message-body', e => e.getBoundingClientRect().left);
  ok('own bubble sits right of the other', own > other, `${own} > ${other}`);
  // Call bar on top, visible beside a chat, with mute and deafen.
  await A.locator('#tg-list .dm-row', { hasText: 'lounge' }).click(); await A.click('#voice-join-muted');
  await A.waitForSelector('#dock-mute:not([disabled])', { timeout: 10000 });
  await A.locator('#tg-list .dm-row', { hasText: 'Bobby' }).click(); await A.waitForTimeout(300);
  ok('desktop: call box sits under the chat list like Discord and is visible in another chat', await A.$eval('#voice-dock', e => Boolean(e.closest('.sidebar-bottom'))) && await A.isVisible('#voice-dock'));
  ok('call box shows the room', (await A.textContent('#voice-dock-label')).includes('lounge'));
  await A.click('#dock-share-settings'); await A.waitForSelector('#dialog[open] select');
  ok('gear on the share button opens screen share settings', (await A.textContent('#dialog-title')) === 'Screen share settings' && await A.$$eval('#dialog select', e => e.length) === 2);
  await A.selectOption('#dialog select >> nth=0', '720');
  ok('choosing a resolution is saved', await A.evaluate(() => localStorage.getItem('cyrus.voice.quality')) === '720');
  await A.keyboard.press('Escape');
  const pressed = id => A.getAttribute(id, 'aria-pressed');
  const muted = await pressed('#dock-mute');
  await A.click('#dock-mute');
  await A.waitForFunction(was => document.getElementById('dock-mute').getAttribute('aria-pressed') !== was, muted, { timeout: 8000 }).catch(() => {});
  ok('call bar mute button toggles the microphone', (await pressed('#dock-mute')) !== muted, `${muted} -> ${await pressed('#dock-mute')}`);
  await A.click('#dock-deafen');
  await A.waitForFunction(() => document.getElementById('dock-deafen').getAttribute('aria-pressed') === 'true', null, { timeout: 8000 }).catch(() => {});
  ok('call bar deafen button deafens', (await pressed('#dock-deafen')) === 'true');
  await A.click('#voice-dock-leave'); await A.waitForTimeout(300);
  ok('leaving hides the call bar', await A.isHidden('#voice-dock'));
  // Back to Discord: nothing was removed.
  await A.click('#settings-button'); await A.getByText('Appearance', { exact: true }).first().click();
  await A.getByText('Discord style').first().click(); await A.keyboard.press('Escape');
  ok('discord layout returns intact', await A.isVisible('.rail') && await A.isHidden('#tg-folders') && await A.isVisible('#direct-list'));
  // Phone: the chat list opens over the chat and the back button returns to it.
  const M = await mk(390, 800, { isMobile: true, hasTouch: true });
  await api(M, '/login', { handle: 'alice', password: 'testpass-12345' });
  await M.evaluate(() => localStorage.setItem('cyrus.appearance.v2', JSON.stringify({ theme: 'dark', layout: 'telegram' })));
  await M.reload(); await M.waitForSelector('#workspace:not([hidden])'); await M.waitForTimeout(500);
  await M.click('#nav-toggle'); await M.waitForSelector('#sidebar.open #tg-list .dm-row');
  const width = await M.$eval('#sidebar', e => e.getBoundingClientRect().width);
  ok('phone chat list fills the screen', Math.abs(width - 390) < 2, String(width));
  await M.locator('#tg-list .dm-row', { hasText: 'Bobby' }).click(); await M.waitForTimeout(400);
  ok('opening a chat closes the list', await M.isHidden('#sidebar.open') || !(await M.$('#sidebar.open')));
  ok('phone: call box goes across the top', await M.evaluate(() => document.getElementById('voice-dock').parentElement.id === 'workspace'));
  for (const p of [A, B, M]) ok('no page errors', !p.errors.length, p.errors.join('; '));
  await b.close();
})();
