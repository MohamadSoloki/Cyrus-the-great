// Presence, instant unread signalling and desktop notifications.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-presence.js
const { chromium } = require('playwright');
const B = 'http://127.0.0.1:8787';
const ok = (name, pass, info = '') => { console.log(pass ? 'PASS' : 'FAIL', name, info); if (!pass) process.exitCode = 1; };
const stub = () => {
  window.__notes = [];
  class N { constructor(title, o = {}) { window.__notes.push({ title, body: o.body, tag: o.tag }); } close() {} addEventListener() {} static requestPermission() { return Promise.resolve('granted'); } }
  N.permission = 'granted';
  window.Notification = N;
};
(async () => {
  const b = await chromium.launch();
  const mk = async (withStub = false) => { const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); if (withStub) await p.addInitScript(stub); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const A = await mk(), Bo = await mk(), C = await mk(true);
  const names = ['alice', 'bobby', 'carol'];
  for (const [i, p] of [A, Bo, C].entries()) await api(p, '/register', 'POST', { handle: names[i], name: names[i][0].toUpperCase() + names[i].slice(1), password: 'testpass-12345' });
  const sp = (await api(A, '/spaces', 'POST', { name: 'Team' })).j.space_id;
  await api(A, `/spaces/${sp}/rooms`, 'POST', { name: 'ideas' });
  const inv = (await api(A, `/spaces/${sp}/invite`, 'POST', {})).j; await api(Bo, '/spaces/join', 'POST', { code: inv.code }); await api(C, '/spaces/join', 'POST', { code: (await api(A, `/spaces/${sp}/invite`, 'POST', {})).j.code });
  const rooms = (await api(A, '/home')).j.rooms.filter(r => r.space_id === sp && !r.voice);
  const dm = (await api(A, '/direct', 'POST', { handle: 'carol' })).j; const dmRoom = dm.room_id ?? dm.id;
  await C.evaluate(() => localStorage.setItem('cyrus.notify', 'true'));
  for (const p of [A, Bo, C]) { await p.reload(); await p.waitForSelector('#workspace:not([hidden])'); }
  const post = (p, room, content) => p.evaluate(async ([room, content]) => { const r = await fetch(`/api/rooms/${room}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, nonce: crypto.randomUUID().replaceAll('-', '') }) }); return r.status; }, [room, content]);
  const presenceOf = async (p, id) => (await api(p, '/home')).j.presence[id];

  // Carol sits in a community room so the DM stays unread
  await C.click('#space-list button'); await C.waitForTimeout(400); await C.click('#room-list button >> nth=0'); await C.waitForSelector('#thread:not([hidden])');

  // presence via API
  const carolId = (await api(C, '/home')).j.user.id;
  ok('carol seen online by alice', (await presenceOf(A, carolId))?.status === 'online');
  ok('picker rejects bad status', (await api(C, '/presence', 'PUT', { status: 'away' })).s === 400);

  // status picker UI
  await C.click('#settings-button'); await C.click('text=Status & alerts');
  await C.fill('input[aria-label="Status note"]', 'at the café');
  await C.check('input[name=status][value=dnd]');
  await C.waitForTimeout(500);
  const dnd = await presenceOf(A, carolId);
  ok('dnd + note visible to alice', dnd?.status === 'dnd' && dnd.note === 'at the café', JSON.stringify(dnd));
  await C.keyboard.press('Escape');

  // DM list dot (Alice, home view)
  await A.reload(); await A.waitForSelector('#workspace:not([hidden])'); await A.click('#home-button'); await A.waitForSelector('.dm-row .presence-dot');
  ok('alice dm dot shows dnd', (await A.getAttribute('.dm-row .presence-dot', 'data-status')) === 'dnd');

  // DND: no notification
  await post(A, dmRoom, 'quiet please'); await C.waitForTimeout(10000);
  ok('dnd suppresses notification', (await C.evaluate(() => window.__notes.length)) === 0);
  ok('title shows unread', (await C.title()).startsWith('(1)'), await C.title());

  // back online: notification on next message
  await api(C, '/presence', 'PUT', { status: 'online', note: '' });
  await post(A, dmRoom, 'hello carol'); await C.waitForTimeout(10000);
  const notes = await C.evaluate(() => window.__notes);
  ok('notification shown', notes.length === 1 && notes[0].title === 'Alice' && notes[0].body === 'hello carol', JSON.stringify(notes));

  // invisible
  await api(C, '/presence', 'PUT', { status: 'invisible', note: 'x' });
  const inv2 = await presenceOf(A, carolId);
  ok('invisible shows offline to others', inv2.status === 'offline' && inv2.note === '', JSON.stringify(inv2));
  ok('invisible shows to self', (await presenceOf(C, carolId)).status === 'invisible');

  // instant unread for a user with another room open
  await Bo.click('#space-list button'); await Bo.waitForTimeout(400);
  await Bo.click('#room-list button >> nth=0'); await Bo.waitForSelector('#thread:not([hidden])');
  const openId = await Bo.evaluate(() => current.room.id);
  const other = rooms.find(r => r.id !== openId).id;
  await post(A, other, 'ping elsewhere');
  await Bo.waitForSelector('#room-list .badge', { timeout: 3000 }).then(() => ok('instant unread badge', true), () => ok('instant unread badge', false));

  // mute
  await Bo.click('#mute-button');
  ok('mute toggles', (await Bo.getAttribute('#mute-button', 'aria-pressed')) === 'true' && (await Bo.evaluate(() => localStorage.getItem('cyrus.muted'))) === JSON.stringify([openId]));
  for (const p of [A, Bo, C]) ok('no page errors', p.errors.length === 0, p.errors.join('|'));
  await b.close();
})();
