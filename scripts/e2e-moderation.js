// Moderation (timeout, ban), rate limits and the automatic backup.
// Start a server on an empty data directory D (cyrus --data-dir D --no-open), then: DATA=D node scripts/e2e-moderation.js
const { chromium } = require('playwright');
const fs = require('fs');
const B = 'http://127.0.0.1:8787';
const ok = (name, pass, info = '') => { console.log(pass ? 'PASS' : 'FAIL', name, info); if (!pass) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const mk = async () => { const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const [A, Bo, C] = [await mk(), await mk(), await mk()];
  const names = ['alice', 'bobby', 'carol'];
  for (const [i, p] of [A, Bo, C].entries()) await api(p, '/register', 'POST', { handle: names[i], name: names[i][0].toUpperCase() + names[i].slice(1), password: 'testpass-12345' });
  const sp = (await api(A, '/spaces', 'POST', { name: 'Team' })).j.space_id;
  const code = async () => (await api(A, `/spaces/${sp}/invite`, 'POST', {})).j.code;
  for (const p of [Bo, C]) await api(p, '/spaces/join', 'POST', { code: await code() });
  const ids = {}; for (const [i, p] of [A, Bo, C].entries()) ids[names[i]] = (await api(p, '/home')).j.user.id;
  await api(A, `/spaces/${sp}/members/${ids.carol}`, 'PATCH', { role: 'moderator' });
  const room = (await api(A, '/home')).j.rooms.find(r => r.space_id === sp).id;
  const post = (p, content) => p.evaluate(async ([room, content]) => { const r = await fetch(`/api/rooms/${room}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, nonce: crypto.randomUUID().replaceAll('-', '') }) }); return { s: r.status, j: await r.json().catch(() => null) }; }, [room, content]);

  // moderator times out a member through the UI
  await C.reload(); await C.waitForSelector('#workspace:not([hidden])'); await C.click('#space-list button'); await C.waitForTimeout(400);
  await C.click('#room-list button >> nth=0'); await C.waitForSelector('#thread:not([hidden])');
  if (await C.getAttribute('#details-button', 'aria-expanded') !== 'true') await C.click('#details-button');
  await C.click('button[aria-label="Manage Bobby"]');
  await C.click('text=Timeout');
  await C.selectOption('#dialog-content select[name=minutes]', '60'); await C.click('#dialog-content button[type=submit]');
  await C.waitForSelector('text=member · timed out');
  ok('timeout shows in roster', true);
  const blocked = await post(Bo, 'am I muted?');
  ok('timed out member cannot post', blocked.s === 403, JSON.stringify(blocked));
  ok('timed out member can still read', (await api(Bo, `/rooms/${room}/history`)).s === 200);
  ok('member cannot time out others', (await api(Bo, `/spaces/${sp}/members/${ids.carol}/timeout`, 'POST', { minutes: 5 })).s === 403);
  ok('moderator cannot time out the owner', (await api(C, `/spaces/${sp}/members/${ids.alice}/timeout`, 'POST', { minutes: 5 })).s === 403);
  await api(C, `/spaces/${sp}/members/${ids.bobby}/timeout`, 'POST', { minutes: 0 });
  ok('lifting the timeout restores posting', (await post(Bo, 'back')).s === 200);

  // ban through the UI, rejoin blocked, unban through the UI
  await C.click('button[aria-label="Manage Bobby"]'); await C.click('#dialog-content >> text=Ban'); await C.click('#dialog-content button[type=submit]');
  await C.waitForSelector('button[aria-label="Manage Bobby"]', { state: 'detached' });
  ok('ban removes access', (await api(Bo, `/rooms/${room}/history`)).s === 404);
  ok('banned user cannot rejoin', (await api(Bo, '/spaces/join', 'POST', { code: await code() })).s === 403);
  ok('banned list is hidden from outsiders', (await api(Bo, `/spaces/${sp}/bans`)).s === 404);
  await A.reload(); await A.waitForSelector('#workspace:not([hidden])'); await A.click('#space-list button'); await A.waitForTimeout(400);
  await A.click('#room-list button >> nth=0'); await A.waitForSelector('#thread:not([hidden])');
  if (await A.getAttribute('#details-button', 'aria-expanded') !== 'true') await A.click('#details-button');
  await A.click('text=Banned people'); await A.waitForSelector('#dialog-content >> text=@bobby');
  await A.click('#dialog-content >> text=Unban');
  await A.waitForSelector('text=Nobody is banned', { timeout: 100 }).catch(() => {});
  ok('unban lets them rejoin', (await api(Bo, '/spaces/join', 'POST', { code: await code() })).s === 200);

  // rate limits
  let last = 0; for (let i = 0; i < 12; i++) last = (await api(Bo, '/login', 'POST', { handle: 'carol', password: 'wrong-password-1' })).s;
  ok('login attempts are limited per handle', last === 429, String(last));
  ok('the real password is blocked too while limited', (await api(Bo, '/login', 'POST', { handle: 'carol', password: 'testpass-12345' })).s === 429);
  let codes = []; for (let i = 0; i < 22; i++) codes.push((await post(A, `burst ${i}`)).s);
  ok('message bursts are limited', codes.slice(0, 20).every(s => s === 200) && codes[21] === 429, codes.join());
  let reg = []; for (let i = 0; i < 4; i++) reg.push((await api(A, '/register', 'POST', { handle: `extra${i}`, name: 'Extra', password: 'testpass-12345' })).s);
  ok('registrations are limited per address', reg[3] === 429 || reg[2] === 429, reg.join());

  // backup
  if (process.env.DATA) {
    const files = fs.existsSync(`${process.env.DATA}/backups`) ? fs.readdirSync(`${process.env.DATA}/backups`) : [];
    ok('backup written at start', files.length === 1 && /^cyrus-\d{8}\.sqlite3$/.test(files[0]), files.join());
  }
  for (const p of [A, Bo, C]) ok('no page errors', p.errors.length === 0, p.errors.join('|'));
  await b.close();
})();
