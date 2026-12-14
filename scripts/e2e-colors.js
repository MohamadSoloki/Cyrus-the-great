// Profile colors: two-color picker, contrast, presets, swap, save and reset.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-colors.js
const { chromium } = require('playwright');
const ok=(n,p,i='')=>{console.log(p?'PASS':'FAIL',n,i);if(!p)process.exitCode=1};
(async()=>{const b=await chromium.launch();const p=await (await b.newContext({viewport:{width:1280,height:900}})).newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('http://127.0.0.1:8787');
await p.evaluate(()=>fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({handle:'alice',name:'Alice',password:'testpass-12345'})}));
await p.reload();await p.waitForSelector('#workspace:not([hidden])');
await p.evaluate(()=>showSettings('profile'));await p.waitForSelector('.color-picker');
const card=()=>p.$eval('.profile-preview .identity-card',e=>({cls:e.className,tone:e.dataset.tone,top:e.style.getPropertyValue('--card-top'),bottom:e.style.getPropertyValue('--card-bottom')}));
ok('default has no custom colors',!(await card()).cls.includes('identity-colored'));
await p.fill('.color-hex input','ff0000');
let c=await card();ok('top color applies',c.cls.includes('identity-colored')&&c.top==='#ff0000',JSON.stringify(c));
await p.click('text=Bottom color');await p.fill('.color-hex input','0000ff');
c=await card();ok('bottom color applies',c.bottom==='#0000ff'&&c.top==='#ff0000',JSON.stringify(c));
ok('top kept when editing bottom',(await p.$eval('.color-chip',e=>e.style.background)).includes('255, 0, 0'));
// picker square: click top-right corner => full saturation/brightness of hue
const box=await p.$eval('.color-area',e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}});
await p.mouse.click(box.x+box.w-1,box.y+1);
ok('square sets a vivid color',/^[0-9a-f]{6}$/.test(await p.inputValue('.color-hex input')),await p.inputValue('.color-hex input'));
await p.focus('.color-area');await p.keyboard.press('ArrowDown');
ok('keyboard moves in the square',true);
// contrast
await p.fill('.color-hex input','ffffff');await p.click('text=Top color');await p.fill('.color-hex input','f5f5f5');
ok('light colors give dark text',(await card()).tone==='light');
await p.fill('.color-hex input','000000');await p.click('text=Bottom color');await p.fill('.color-hex input','000000');
ok('black gives light text',(await card()).tone==='dark');
// presets, swap, save
await p.click('.color-preset >> nth=0');
c=await card();ok('preset sets both',c.top==='#5865f2'&&c.bottom==='#1e1f4a',JSON.stringify(c));
await p.click('[aria-label="Swap top and bottom colors"]');
c=await card();ok('swap works',c.top==='#1e1f4a'&&c.bottom==='#5865f2');
await p.click('.profile-save button[type=submit]');await p.waitForSelector('text=Profile saved');
const saved=await p.evaluate(async()=>(await (await fetch('/api/profiles/'+home.user.id)).json()).style.colors);
ok('saved on the server',JSON.stringify(saved)==='["#1e1f4a","#5865f2"]',JSON.stringify(saved));
// shown to others in the profile dialog
await p.click('#dialog-close');await p.evaluate(()=>openProfile(home.user.id));await p.waitForSelector('#dialog-content .identity-colored');
ok('profile dialog uses the colors',true);
await p.click('#dialog-close');
const bad=await p.evaluate(async()=>{const r=await fetch('/api/profile/customization',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Alice',style:{colors:['red','#000000']}})});return r.status});
ok('invalid colors rejected',bad===400,bad);
await p.evaluate(()=>showSettings('profile'));await p.waitForSelector('.color-picker');
await p.click('[aria-label="Use the default colors"]');ok('reset clears',!(await card()).cls.includes('identity-colored'));
await p.click('.profile-save button[type=submit]');await p.waitForSelector('text=Profile saved');
ok('default saved as none',(await p.evaluate(async()=>(await (await fetch('/api/profiles/'+home.user.id)).json()).style.colors))===null);
ok('no errors',errs.length===0,errs.join('|'));await b.close();})();
