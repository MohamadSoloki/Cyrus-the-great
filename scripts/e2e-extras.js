// Global search, threads, link previews, synced drafts and scheduled messages.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-extras.js
const { chromium } = require('playwright');
const B = 'http://127.0.0.1:8787';
const ok = (name, pass, info = '') => { console.log(pass ? 'PASS' : 'FAIL', name, info); if (!pass) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const mk = async () => { const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(B); return p; };
  const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, method, body]);
  const [A, Bo] = [await mk(), await mk()];
  for (const [i, p] of [A, Bo].entries()) await api(p, '/register', 'POST', { handle: ['alice', 'bobby'][i], name: ['Alice', 'Bobby'][i], password: 'testpass-12345' });
  const sp = (await api(A, '/spaces', 'POST', { name: 'Team' })).j.space_id;
  await api(Bo, '/spaces/join', 'POST', { code: (await api(A, `/spaces/${sp}/invite`, 'POST', {})).j.code });
  const room = (await api(A, '/home')).j.rooms.find(r => r.space_id === sp).id;
  const dm = (await api(A, '/direct', 'POST', { handle: 'bobby' })).j.room_id;
  for (const p of [A, Bo]) { await p.reload(); await p.waitForSelector('#workspace:not([hidden])'); await p.waitForFunction(() => e2e.status === 'ready'); }
  const open = async (p, id) => { await p.evaluate(id => openRoom(id), id); await p.waitForSelector('#thread:not([hidden])'); await p.waitForTimeout(300); };
  const send = async (p, text) => { await p.fill('#compose-text', text); await p.press('#compose-text', 'Enter'); };
  await open(A, room); await open(Bo, room);

  // global search
  await send(A, 'quarterly budget review');
  await A.waitForSelector('text=quarterly budget review');
  const dmPost = await api(A, `/rooms/${dm}/messages`, 'POST', { content: 'budget dinner on friday', nonce: 'a'.repeat(32) });
  await A.click('#search-button'); await A.selectOption('select[aria-label="Search where"]', 'all');
  await A.fill('#dialog-content input[type=search]', 'budget'); await A.click('#dialog-content button[type=submit]');
  await A.waitForSelector('.search-result >> nth=1');
  ok('search across conversations', (await A.locator('.search-result').count()) === 2, dmPost.s);
  await A.locator('.search-result', { hasText: 'dinner' }).click();
  await A.waitForFunction(id => current?.room.id === id, dm);
  ok('result opens its conversation', true);
  await open(A, room);

  // threads
  const root = await A.evaluate(() => [...current.items.values()].at(-1).id);
  await Bo.waitForSelector('text=quarterly budget review');
  await Bo.evaluate(id => setContext('reply', current.items.get(id)), root);
  await send(Bo, 'looks fine to me');
  await A.waitForSelector('.thread-link', { timeout: 6000 }).then(() => ok('reply count appears', true), () => ok('reply count appears', false));
  ok('count text', (await A.textContent('.thread-link')) === '1 reply');
  await A.click('.thread-link');
  await A.waitForSelector('.thread-reply');
  ok('thread lists the reply', (await A.textContent('.thread-reply')).includes('looks fine to me'));
  await A.fill('.thread-form textarea', 'thanks, merging'); await A.click('.thread-form button[type=submit]');
  await Bo.waitForSelector('text=thanks, merging', { timeout: 6000 }).then(() => ok('thread reply reaches others', true), () => ok('thread reply reaches others', false));
  await Bo.waitForFunction(() => document.querySelector('.thread-link')?.textContent === '2 replies', null, { timeout: 6000 }).then(() => ok('count updates live', true), () => ok('count updates live', false));

  // link previews
  for (const url of ['http://127.0.0.1:8787/', 'https://localhost/', 'http://169.254.169.254/latest', 'ftp://example.org/', 'http://user:pw@example.org/']) {
    const r = await api(A, `/preview?url=${encodeURIComponent(url)}`);
    ok(`preview refuses ${url}`, r.s === 204, String(r.s));
  }
  await A.route('**/api/preview*', route => route.fulfill({ json: { title: 'Example title', description: 'Example text', site: 'example.org' } }));
  await send(A, 'read https://example.org/article please');
  await A.waitForSelector('.link-card', { timeout: 5000 }).then(() => ok('link card renders', true), () => ok('link card renders', false));
  ok('card has title and site', /Example title/.test(await A.textContent('.link-card')) && /example.org/.test(await A.textContent('.link-card')));
  await A.unroute('**/api/preview*');

  // drafts follow you to another device
  await A.fill('#compose-text', 'unfinished thought');
  await A.waitForTimeout(1500);
  ok('draft saved on server', (await api(A, `/rooms/${room}/draft`)).j.content === 'unfinished thought');
  const A2 = await mk();
  await api(A2, '/login', 'POST', { handle: 'alice', password: 'testpass-12345' });
  await A2.reload(); await A2.waitForSelector('#workspace:not([hidden])');
  await open(A2, room);
  await A2.waitForFunction(() => document.getElementById('compose-text').value === 'unfinished thought', null, { timeout: 5000 }).then(() => ok('draft appears on the other device', true), () => ok('draft appears on the other device', false));
  await A.press('#compose-text', 'Enter');
  await A.waitForTimeout(400);
  ok('sending clears the draft', (await api(A, `/rooms/${room}/draft`)).j.content === '');

  // scheduled messages: delivery by the server
  const due = Math.floor(Date.now() / 1000) + 12;
  const made = await api(A, `/rooms/${room}/scheduled`, 'POST', { content: 'from the future', send_at: due });
  ok('schedule accepted', made.s === 200, JSON.stringify(made.j));
  ok('too-soon time rejected', (await api(A, `/rooms/${room}/scheduled`, 'POST', { content: 'x', send_at: due - 10 })).s === 400);
  await Bo.waitForSelector('text=from the future', { timeout: 40000 }).then(() => ok('scheduled message delivered', true), () => ok('scheduled message delivered', false));
  ok('delivered ones leave the list', (await api(A, '/scheduled')).j.length === 0);

  // scheduling through the dialog, listing and cancelling
  await A.fill('#compose-text', 'see you tomorrow'); await A.click('#schedule-button');
  await A.click('#dialog-content button[type=submit]');
  await A.waitForTimeout(500);
  ok('dialog schedules and clears the box', (await api(A, '/scheduled')).j.length === 1 && (await A.inputValue('#compose-text')) === '');
  await A.click('#details-button').catch(() => {});
  if (await A.getAttribute('#details-button', 'aria-expanded') !== 'true') await A.click('#details-button');
  await A.click('text=Scheduled messages'); await A.waitForSelector('#dialog-content >> text=see you tomorrow');
  await A.click('#dialog-content >> text=Cancel');
  await A.waitForTimeout(400);
  ok('cancel removes it', (await api(A, '/scheduled')).j.length === 0);
  await A.click('#dialog-close');

  // scheduling in an encrypted chat stores ciphertext
  await open(A, dm);
  await A.waitForFunction(() => document.getElementById('lock-button').textContent === '🔒', null, { timeout: 12000 });
  await A.fill('#compose-text', 'secret plan'); await A.click('#schedule-button'); await A.click('#dialog-content button[type=submit]');
  await A.waitForTimeout(500);
  const queued = (await api(A, '/scheduled')).j;
  ok('encrypted chat schedules ciphertext', queued.length === 1 && queued[0].content.startsWith('e2e1:'), queued[0]?.content?.slice(0, 12));
  const draftEncrypted = await api(A, `/rooms/${dm}/draft`);
  await A.fill('#compose-text', 'encrypted draft'); await A.waitForTimeout(1500);
  ok('encrypted chats do not sync drafts', (await api(A, `/rooms/${dm}/draft`)).j.content === draftEncrypted.j.content);
  for (const p of [A, Bo, A2]) ok('no page errors', p.errors.length === 0, p.errors.join('|'));
  await b.close();
})();
