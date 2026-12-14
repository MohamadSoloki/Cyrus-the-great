// Voice-channel member hover, click for profile, and the right-click menu.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-usermenu.js
const { chromium } = require('playwright');
const ok=(n,p,i='')=>{console.log(p?'PASS':'FAIL',n,i);if(!p)process.exitCode=1};
(async()=>{const b=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
const mk=async()=>{const c=await b.newContext({viewport:{width:1280,height:800}});await c.grantPermissions(['microphone']);const p=await c.newPage();p.errors=[];p.on('pageerror',e=>p.errors.push(e.message));await p.goto('http://127.0.0.1:8787');return p};
const [A,B]=[await mk(),await mk()];
const api=(p,path,body,method='POST')=>p.evaluate(async([path,body,method])=>{const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return r.json().catch(()=>null)},[path,body,method]);
await api(A,'/register',{handle:'alice',name:'Alice',password:'testpass-12345'});
await api(B,'/register',{handle:'bobby',name:'Bobby',password:'testpass-12345'});
const sp=(await api(A,'/spaces',{name:'Team'})).space_id;
await api(A,`/spaces/${sp}/rooms`,{name:'Lounge',topic:'t',voice:true});
await api(B,'/spaces/join',{code:(await api(A,`/spaces/${sp}/invite`,{})).code});
for(const p of [A,B]){await p.reload();await p.waitForSelector('#workspace:not([hidden])');await p.evaluate(id=>openSpace(id),sp);await p.waitForSelector('#voice-list button');}
await B.dblclick('#voice-list > * button, #voice-list button');
await A.waitForSelector('.voice-member',{timeout:12000});
// hover style
const before=await A.$eval('.voice-member',e=>getComputedStyle(e).backgroundColor);
await A.hover('.voice-member');await A.waitForTimeout(200);
const after=await A.$eval('.voice-member',e=>getComputedStyle(e).backgroundColor);
ok('hover changes background',before!==after,before+' -> '+after);
// right click on Bobby as owner
await A.click('.voice-member',{button:'right'});
await A.waitForSelector('.context-menu');
const items=await A.$$eval('.context-menu [role=menuitem]',e=>e.map(x=>x.textContent));
ok('owner menu',JSON.stringify(items)==='["Profile","Mention","Message","Roles and permissions"]',items.join('|'));
ok('volume slider',(await A.locator('.menu-volume input').count())===1);
await A.fill('.menu-volume input','30');await A.$eval('.menu-volume input',e=>e.dispatchEvent(new Event('input')));
ok('volume saved',(await A.evaluate(()=>JSON.stringify(voiceVolumes)))!=='{}');
await A.keyboard.press('Escape');
ok('Escape closes',(await A.locator('.context-menu').count())===0);
// mention
await A.click('.voice-member',{button:'right'});await A.click('text=Mention');
await A.waitForFunction(()=>document.getElementById('compose-text').value.includes('@bobby'));
ok('mention fills composer',true);
// roles
await A.click('.voice-member',{button:'right'});await A.click('text=Roles and permissions');
await A.waitForSelector('#dialog-content select');ok('roles dialog opens',true);
await A.click('#dialog-close');
// left click opens profile
await A.click('.voice-member');await A.waitForSelector('#dialog[open]');ok('click opens profile',(await A.textContent('#dialog-content')).includes('Bobby'));
await A.click('#dialog-close');
// member sees no manage item
await B.waitForSelector('.voice-member');
const names=await B.$$eval('.voice-member',e=>e.map(x=>x.textContent));
await B.click('.voice-member',{button:'right'});await B.waitForSelector('.context-menu');
const mine=await B.$$eval('.context-menu [role=menuitem]',e=>e.map(x=>x.textContent));
ok('self menu',JSON.stringify(mine)==='["Profile","Mention","Edit profile"]',names.join()+' :: '+mine.join('|'));
for(const p of [A,B])ok('no errors',p.errors.length===0,p.errors.join('|'));
await b.close();})();
