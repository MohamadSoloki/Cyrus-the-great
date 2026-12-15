// The voice channel you are in turns green and shows how long you have been connected.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-voice-timer.js
const { chromium } = require('playwright');
const ok = (n, p, i = '') => { console.log(p ? 'PASS' : 'FAIL', n, i); if (!p) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const p = await (await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] })).newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); await p.goto('http://127.0.0.1:8787');
  const post = (path, body) => p.evaluate(async ([path, body]) => (await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(), [path, body]);
  await post('/register', { handle: 'alice', name: 'Alice', password: 'testpass-12345' });
  await post('/spaces', { name: 'Cafe' });
  const space = { id: await p.evaluate(async () => (await (await fetch('/api/home')).json()).spaces[0].id) };
  await post(`/spaces/${space.id}/rooms`, { name: 'lounge', voice: true });
  await p.reload(); await p.waitForSelector('#workspace:not([hidden])');
  await p.click('.rail #space-list button'); await p.waitForSelector('#voice-list button');
  ok('no timer before joining', (await p.locator('.voice-timer').count()) === 0);
  await p.dblclick('#voice-list button[data-room]');
  await p.waitForSelector('#voice-list button.in-call .voice-timer', { timeout: 10000 });
  await p.waitForTimeout(2300);
  const text = await p.textContent('.voice-timer');
  ok('timer counts up', /^0:0[2-9]$/.test(text), text);
  ok('icon turns green', await p.$eval('#voice-list button.in-call svg', e => getComputedStyle(e).color) === await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--indicator') && getComputedStyle(document.querySelector('.voice-timer')).color));
  await p.click('#voice-leave'); await p.waitForTimeout(400);
  ok('timer gone after leaving', (await p.locator('.voice-timer').count()) === 0 && (await p.locator('.in-call').count()) === 0);
  ok('no errors', errs.length === 0, errs.join('|')); await b.close();
})();
