// The voice dock under the room list: status, and camera, share, mute and deafen buttons that follow you between rooms.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-voice-dock.js [screenshot.png]
const { chromium } = require('playwright');
const ok = (n, p, i = '') => { console.log(p ? 'PASS' : 'FAIL', n, i); if (!p) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const p = await (await b.newContext({ viewport: { width: 900, height: 620 }, permissions: ['microphone'] })).newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); await p.goto('http://127.0.0.1:8787');
  const post = (path, body) => p.evaluate(async ([path, body]) => (await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(), [path, body]);
  await post('/register', { handle: 'alice', name: 'Alice', password: 'testpass-12345' });
  await post('/spaces', { name: 'Cafe' });
  const id = await p.evaluate(async () => (await (await fetch('/api/home')).json()).spaces[0].id);
  await post(`/spaces/${id}/rooms`, { name: 'lounge', voice: true });
  await p.reload(); await p.waitForSelector('#workspace:not([hidden])');
  await p.click('.rail #space-list button'); await p.waitForSelector('#voice-list button');
  ok('dock hidden before joining', await p.isHidden('#voice-dock'));
  await p.dblclick('#voice-list button'); await p.waitForSelector('#dock-mute:not([disabled])', { timeout: 10000 });
  ok('shows state and room', (await p.textContent('#voice-dock-state')) === 'Voice connected' && (await p.textContent('#voice-dock-label')) === 'lounge / Cafe', await p.textContent('#voice-dock-label'));
  ok('four buttons in order', await p.$$eval('.voice-dock-actions .dock-action', els => els.map(e => e.id).join()) === 'dock-camera,dock-share,dock-mute,dock-deafen');
  await p.click('#dock-mute'); await p.waitForTimeout(400);
  ok('mute button mutes', (await p.getAttribute('#dock-mute', 'aria-pressed')) === 'true' && (await p.getAttribute('#voice-mute', 'aria-pressed')) === 'true');
  await p.click('#dock-deafen'); await p.waitForTimeout(300);
  ok('deafen button deafens', (await p.getAttribute('#dock-deafen', 'aria-pressed')) === 'true');
  await p.click('.channels .nav-list button >> text=general'); await p.waitForTimeout(400);
  ok('still works from another room', (await p.isVisible('#dock-deafen')) && (await p.getAttribute('#dock-deafen', 'aria-pressed')) === 'true');
  await p.click('#dock-deafen'); await p.waitForTimeout(300);
  ok('deafen toggles off from another room', (await p.getAttribute('#dock-deafen', 'aria-pressed')) === 'false');
  if (process.argv[2]) await p.screenshot({ path: process.argv[2], clip: { x: 0, y: 400, width: 320, height: 220 } });
  await p.click('#voice-dock-leave'); await p.waitForTimeout(300);
  ok('dock hides after leaving', await p.isHidden('#voice-dock'));
  ok('no errors', errs.length === 0, errs.join('|')); await b.close();
})();
