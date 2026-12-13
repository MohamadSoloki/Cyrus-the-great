// End-to-end check of the Telegram-style messaging features.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-chat.js
const { chromium } = require('playwright');
const B = 'http://127.0.0.1:8787';
const args = ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required'];
const ok = (name, pass, info = '') => console.log(pass ? 'PASS' : 'FAIL', name, info);
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ args });
  const mk = async () => { const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] }); const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const [A, Bo, C] = [await mk(), await mk(), await mk()];
  const names = ['alice', 'bobby', 'carol'];
  for (const [i, p] of [A, Bo, C].entries()) { const r = await api(p, '/register', 'POST', { handle: names[i], name: names[i][0].toUpperCase() + names[i].slice(1), password: 'testpass-12345' }); if (r.s >= 300) console.log('register', r.s, r.j); }
  const sp = (await api(A, '/spaces', 'POST', { name: 'Team' })).j.space_id;
  const gen = (await api(A, `/spaces/${sp}/rooms`, 'POST', { name: 'ideas' })).j;
  for (const p of [Bo]) { const inv = (await api(A, `/spaces/${sp}/invite`, 'POST', {})).j; await api(p, '/spaces/join', 'POST', { code: inv.code }); }
  const home = (await api(A, '/home')).j; const rooms = home.rooms.filter(r => r.space_id === sp && !r.voice);
  const R1 = rooms[0].id, R2 = (rooms[1] || rooms[0]).id;
  const dm = (await api(A, '/direct', 'POST', { handle: 'carol' })).j; console.log('dm', JSON.stringify(dm));
  for (const p of [A, Bo, C]) { await p.reload(); await p.waitForSelector('#workspace:not([hidden])'); }
  // server-level checks via API
  const post = (p, room, content, extra = {}) => p.evaluate(async ([room, content, extra]) => { const r = await fetch(`/api/rooms/${room}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, nonce: crypto.randomUUID().replaceAll('-', ''), ...extra }) }); return { s: r.status, j: await r.json() }; }, [room, content, extra]);
  // open ideas room in Bob, DM in Carol
  await Bo.click('#space-list button'); await Bo.waitForTimeout(400);
  await Bo.click(`#room-list button >> nth=0`); await Bo.waitForSelector('#thread:not([hidden])');
  // 1. unread counts + preview
  const dmRoom = dm.room_id ?? dm.id;
  await post(A, dmRoom, 'hello carol one'); await post(A, dmRoom, 'hello carol two'); await post(A, dmRoom, 'hello carol three');
  await C.waitForSelector('.dm-row .badge', { timeout: 15000 });
  const dmRow = await C.evaluate(() => document.querySelector('.dm-row').innerText.replace(/\n/g, ' | '));
  console.log(dmRow);
  ok('DM row shows preview, time and unread count 3', /hello carol three/.test(dmRow) && /\b3\b/.test(dmRow));
  await C.click('.dm-row'); await C.waitForSelector('#messages .message'); await C.waitForTimeout(1200);
  await C.waitForFunction(() => !document.querySelector('.dm-row .badge'), null, { timeout: 8000 }).then(() => ok('badge clears after reading', true), () => ok('badge clears after reading', false));
  // 2. mentions in room
  await post(A, R1, 'hey @bobby look at this'); await post(A, R1, 'plain message');
  await Bo.waitForSelector('#messages .message', { timeout: 10000 });
  await Bo.waitForFunction(() => document.querySelectorAll('#messages .message').length >= 2, null, { timeout: 8000 });
  ok('mention highlighted for bob', await Bo.evaluate(() => !!document.querySelector('#messages .message.mentioned .mention-tag.me')));
  // 3. reactions via UI
  const row = Bo.locator('#messages .message', { hasText: 'plain message' });
  await row.hover(); await row.locator('button[aria-label="Add reaction"]').click();
  await Bo.waitForSelector('.reaction-picker');
  await Bo.click('.reaction-picker .emoji-button >> nth=5'); await Bo.waitForSelector('.reaction-chip');
  await Bo.locator('#messages .message', { hasText: 'plain message' }).hover();
  await Bo.locator('#messages .message', { hasText: 'plain message' }).locator('button[aria-label="Add reaction"]').click();
  await Bo.click('.reaction-picker .emoji-button >> nth=6'); await Bo.waitForFunction(() => document.querySelectorAll('.reaction-chip').length === 2);
  ok('two different reactions by one user', true);
  await Bo.click('.reaction-chip >> nth=0'); await Bo.waitForFunction(() => document.querySelectorAll('.reaction-chip').length === 1);
  ok('click chip removes own reaction', true);
  // alice sees reaction + pin permissions
  const hist = (await api(A, `/rooms/${R1}/history`)).j.messages; const plain = hist.find(m => m.content === 'plain message');
  ok('alice sees reaction from bob', plain.reactions.length === 1 && plain.reactions[0].mine === false && plain.reactions[0].count === 1, JSON.stringify(plain.reactions));
  ok('bad emoji rejected', (await api(Bo, `/rooms/${R1}/messages/${plain.id}/react`, 'POST', { emoji: 'x', on: true })).s === 400);
  ok('old like route still works', (await api(Bo, `/rooms/${R1}/messages/${plain.id}/like`, 'POST', { liked: true })).s === 204);
  // 4. pin
  ok('member cannot pin in community', (await api(Bo, `/rooms/${R1}/messages/${plain.id}/pin`, 'POST', { pinned: true })).s === 403);
  await A.click('#space-list button'); await A.waitForTimeout(300); await A.click('#room-list button >> nth=0'); await A.waitForSelector('#messages .message >> nth=1');
  const arow = A.locator('#messages .message', { hasText: 'plain message' }); await arow.hover(); await arow.locator('button[aria-label="Pin message"]').click();
  await A.waitForSelector('#pin-bar:not([hidden])'); 
  ok('pin bar shows pinned text', (await A.textContent('#pin-preview')) === 'plain message');
  await Bo.waitForSelector('#pin-bar:not([hidden])', { timeout: 8000 }); ok('pin bar appears live for bob', true);
  await A.click('#pin-jump'); ok('jump to pin marks message', await A.evaluate(() => !!document.querySelector('.message.mark')));
  const arow2 = A.locator('#messages .message', { hasText: 'plain message' }); await arow2.hover(); await arow2.locator('button[aria-label="Unpin message"]').click();
  await A.waitForSelector('#pin-bar', { state: 'hidden' }); ok('unpin hides bar', true);
  // 5. forward
  const frow = A.locator('#messages .message', { hasText: 'hey @bobby' }); await frow.hover(); await frow.locator('button[aria-label="Forward message"]').click();
  await A.waitForSelector('.forward-row'); await A.locator('.forward-row', { hasText: 'Carol' }).click();
  await C.waitForFunction(() => /Forwarded from Alice/.test(document.body.innerText), null, { timeout: 10000 }).then(() => ok('forwarded message arrives in DM with origin', true), () => ok('forwarded message arrives in DM with origin', false));
  // 6. typing
  await A.fill('#compose-text', 'typing now'); await A.press('#compose-text', 'End'); await A.keyboard.type('!');
  await Bo.waitForFunction(() => /Alice is typing/.test(document.getElementById('typing-note').textContent), null, { timeout: 6000 }).then(() => ok('typing indicator visible', true), () => ok('typing indicator visible', false, 'no note'));
  await Bo.waitForFunction(() => document.getElementById('typing-note').textContent === '', null, { timeout: 9000 }).then(() => ok('typing indicator expires', true), () => ok('typing indicator expires', false));
  // 7. mention autocomplete
  await Bo.fill('#compose-text', ''); await Bo.click('#compose-text'); await Bo.keyboard.type('hi @ali');
  await Bo.waitForSelector('.mention-row', { timeout: 5000 }).then(() => ok('mention menu appears', true), () => ok('mention menu appears', false));
  await Bo.keyboard.press('Enter');
  ok('mention inserted', (await Bo.inputValue('#compose-text')) === 'hi @alice ');
  await Bo.keyboard.press('Enter'); await Bo.waitForFunction(() => /hi @alice/.test(document.getElementById('messages').innerText));
  await A.waitForFunction(() => document.querySelector('#messages .message.mentioned'), null, { timeout: 8000 }).then(() => ok('alice mention highlighted', true), () => ok('alice mention highlighted', false));
  // 8. voice message
  await Bo.click('#record-button'); await Bo.waitForSelector('#recording:not([hidden])'); await sleep(2200);
  await Bo.click('#recording-send');
  await Bo.waitForSelector('.voice-player', { timeout: 15000 }).then(() => ok('voice message appears with player', true), () => ok('voice message appears with player', false));
  await sleep(1000);
  const vm = await Bo.evaluate(async () => { const r = await fetch('/api/rooms/' + current.room.id + '/history'); const j = await r.json(); return j.messages.filter(m => m.file?.voice_seconds).map(m => [m.id, m.file.voice_seconds, m.file.name]); });
  console.log('voice', JSON.stringify(vm)); ok('voice_seconds stored', vm.length === 1 && vm[0][1] >= 2);
  await A.waitForSelector('.voice-player', { timeout: 10000 });
  await A.click('.voice-play'); await sleep(1200);
  const played = await A.evaluate(() => voiceState.audio && voiceState.audio.currentTime > 0 && !voiceState.audio.paused);
  ok('voice playback runs', played);
  const track = await A.locator('.voice-track').first().boundingBox();
  await A.mouse.click(track.x + track.width * 0.9, track.y + track.height / 2); await sleep(300);
  ok('clicking the voice track seeks', await A.evaluate(() => voiceState.audio.currentTime > voiceState.audio.duration * 0.6));
  const mime = await A.evaluate(async () => { const r = await fetch(`/api/rooms/${voiceState.key.split(':')[0]}/messages/${voiceState.key.split(':')[1]}/file?preview=true`); return r.headers.get('content-type'); });
  ok('audio served inline with audio type', /^audio\//.test(mime), mime);
  ok('non-audio voice upload rejected', await A.evaluate(async (room) => { const f = new FormData(); f.append('message', JSON.stringify({ content: '', nonce: crypto.randomUUID().replaceAll('-', ''), voice_seconds: 3 })); f.append('file', new File(['not audio'], 'x.webm')); return (await fetch(`/api/rooms/${room}/messages/file`, { method: 'POST', body: f })).status === 400; }, R1));
  // forward voice
  const vrow = A.locator('#messages .message', { has: A.locator('.voice-player') }); await vrow.hover(); await vrow.locator('button[aria-label="Forward message"]').click();
  await A.waitForSelector('.forward-row'); await A.locator('.forward-row', { hasText: 'Carol' }).click();
  await sleep(1000);
  const cv = await api(C, `/rooms/${dmRoom}/history`); ok('voice forward keeps duration', cv.j.messages.some(m => m.file?.voice_seconds >= 2 && m.forwarded));
  // list preview for voice
  const h2 = (await api(C, '/home')).j; const last = h2.rooms.find(r => r.id === dmRoom).last; ok('list preview kind voice', last.kind === 'voice', JSON.stringify(last));
  // errors
  for (const [n, p] of [['A', A], ['B', Bo], ['C', C]]) ok('no page errors ' + n, p.errors.length === 0, p.errors.join(';'));
  await b.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
