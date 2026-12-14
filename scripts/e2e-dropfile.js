// Dragging a file onto the window attaches it to the open conversation.
// Start a server on an empty data directory (cyrus --data-dir <empty> --no-open), then: node scripts/e2e-dropfile.js
const { chromium } = require('playwright');
const ok=(n,p,i='')=>{console.log(p?'PASS':'FAIL',n,i);if(!p)process.exitCode=1};
(async()=>{const b=await chromium.launch();const p=await (await b.newContext({viewport:{width:1200,height:800}})).newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('http://127.0.0.1:8787');
const api=(path,body)=>p.evaluate(async([path,body])=>(await fetch('/api'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json(),[path,body]);
await api('/register',{handle:'alice',name:'Alice',password:'testpass-12345'});
const sp=(await api('/spaces',{name:'Team'})).space_id;
await api(`/spaces/${sp}/rooms`,{name:'Lounge',topic:'t',voice:true});
await p.reload();await p.waitForSelector('#workspace:not([hidden])');await p.evaluate(id=>openSpace(id),sp);
await p.waitForSelector('#thread:not([hidden])');
const fire=(type,files)=>p.evaluate(([type,files])=>{const dt=new DataTransfer();for(const f of files)dt.items.add(new File([new Uint8Array(f.size)],f.name,{type:f.type}));const e=new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true});document.body.dispatchEvent(e);return e.defaultPrevented},[type,files]);
ok('dragenter cancelled (no navigation)',await fire('dragenter',[{name:'film.mkv',size:10,type:'video/x-matroska'}]));
ok('overlay shows room',await p.isVisible('#drop-overlay')&&(await p.textContent('#drop-overlay-name')).includes('general'),await p.textContent('#drop-overlay-name'));
ok('dragover cancelled',await fire('dragover',[{name:'film.mkv',size:10,type:'video/x-matroska'}]));
await fire('drop',[{name:'film.mkv',size:10,type:'video/x-matroska'}]);
await p.waitForSelector('#attachment-draft:not([hidden])');
ok('file attached to open chat',(await p.textContent('#attachment-draft-name'))==='film.mkv');
ok('overlay hidden after drop',!(await p.isVisible('#drop-overlay')));
// send it
await p.click('#composer button[type=submit]');await p.waitForSelector('.attachment-card');
ok('sent as attachment',(await p.textContent('.attachment-card')).includes('film.mkv'));
// too big
await fire('drop',[{name:'big.mkv',size:17*1024*1024,type:'video/x-matroska'}]);
await p.waitForFunction(()=>document.getElementById('composer-error').textContent.includes('16 MiB'));ok('too large refused with a message',true);
// several files
await p.evaluate(()=>{drafts.clear();refreshComposer()});
await fire('drop',[{name:'a.txt',size:5,type:'text/plain'},{name:'b.txt',size:5,type:'text/plain'}]);
await p.waitForSelector('#attachment-draft:not([hidden])');ok('first of several is used',(await p.textContent('#attachment-draft-name'))==='a.txt');
// voice room: no attach, still no navigation
await p.evaluate(()=>{const r=home.rooms.find(x=>x.voice);openRoom(r.id)});await p.waitForFunction(()=>current?.room.voice);
const prevented=await fire('drop',[{name:'x.txt',size:5,type:'text/plain'}]);
ok('voice room drop cancelled and explained',prevented&&await p.isVisible('.toast'));
// non-file drags ignored
ok('text drags untouched',!(await p.evaluate(()=>{const dt=new DataTransfer();dt.setData('text/plain','hi');const e=new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true});document.body.dispatchEvent(e);return e.defaultPrevented})));
ok('no errors',errs.length===0,errs.join('|'));await b.close();})();
