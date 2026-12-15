// Design layer: Persian font loads and applies, Persian lines align right, details use action rows.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-design.js
const { chromium } = require('playwright');
const ok = (n, p, i = '') => { console.log(p ? 'PASS' : 'FAIL', n, i); if (!p) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:8787');
  const post = (path, body) => p.evaluate(async ([path, body]) => (await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(), [path, body]);
  await post('/register', { handle: 'alice', name: 'Alice', password: 'testpass-12345' });
  const space = await post('/spaces', { name: 'Cafe' });
  await p.reload(); await p.waitForSelector('#workspace:not([hidden])');
  await p.click('.rail #space-list button'); await p.click('.channels .nav-list button');
  await p.waitForSelector('#thread:not([hidden])');
  const room = await p.evaluate(() => current.room.id);
  await post(`/rooms/${room}/messages`, { content: 'سلام به همه', nonce: crypto.randomUUID ? await p.evaluate(() => crypto.randomUUID()) : '' });
  await post(`/rooms/${room}/messages`, { content: 'hello all', nonce: await p.evaluate(() => crypto.randomUUID()) });
  await p.evaluate(() => sync(current)); await p.waitForSelector('.message-copy >> text=hello all');
  const lineStart = async text => p.evaluate(t => { const el = [...document.querySelectorAll('.message-copy')].find(e => e.textContent.includes(t)); const r = document.createRange(); r.selectNodeContents(el); const box = el.getBoundingClientRect(); const text = r.getBoundingClientRect(); return { left: text.left - box.left, right: box.right - text.right }; }, text);
  const fa = await lineStart('سلام'), en = await lineStart('hello');
  ok('Persian line aligns right', fa.right < fa.left, JSON.stringify(fa));
  ok('English line aligns left', en.left < en.right, JSON.stringify(en));
  ok('Vazirmatn loaded', await p.evaluate(async () => { await document.fonts.load('16px Vazirmatn', 'سلام'); return document.fonts.check('16px Vazirmatn', 'سلام'); }));
  await p.waitForSelector('.details .action-row'); ok('details use action rows', (await p.locator('.details .action-row').count()) >= 3);
  ok('members listed after actions', await p.evaluate(() => { const h = [...document.querySelectorAll('.details h3')].map(e => e.textContent); return h.at(-1).startsWith('Members'); }));
  ok('no errors', errs.length === 0, errs.join('|')); await b.close();
})();
