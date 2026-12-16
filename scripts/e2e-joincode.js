// Closed registration: start a server with CYRUS_JOIN_CODE=friends-only-1 on an empty data directory, then: node scripts/e2e-joincode.js
const { chromium } = require('playwright');
const ok = (n, p, i = '') => { console.log(p ? 'PASS' : 'FAIL', n, i); if (!p) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext()).newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); await p.goto('http://127.0.0.1:8787'); await p.waitForSelector('#auth:not([hidden])');
  ok('health reports the code is needed', (await p.evaluate(async () => (await (await fetch('/health')).json()).join_code)) === true);
  ok('field hidden on sign in', await p.isHidden('#join-field'));
  await p.click('#register-tab'); await p.waitForSelector('#join-field:not([hidden])');
  const fill = async code => { await p.fill('[name=name]', 'Alice'); await p.fill('[name=handle]', 'alice'); await p.fill('[name=password]', 'testpass-12345'); await p.fill('[name=join_code]', code); await p.click('#auth-submit'); };
  await fill('wrong-code-1'); await p.waitForFunction(() => document.querySelector('#auth-error').textContent.includes('join code'));
  ok('wrong code is refused', true);
  await fill('friends-only-1'); await p.waitForSelector('#workspace:not([hidden])');
  ok('right code creates the account', true);
  ok('no errors', errs.length === 0, errs.join('|')); await b.close();
})();
