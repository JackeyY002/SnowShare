// Two synthetic sessions for the same account. Only one has v1 local data.
// Pause the second copy while the other browser changes the first one.
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {run,assert,url,device,db,register,action,click,modalClosed,ready,close,
  latest,expense,save,fit,shot,newBook} from './cloud-fixture.mjs';
import {demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.26';
setTimeout(()=>{console.error('FAIL migration deadline');process.exit(2);},105000).unref();
const ledger='snowshare-ledger-v1',secret='snowshare-invite-v1:';
const pause=()=>{let signal;return {wait:new Promise(r=>{signal=r;}),signal:()=>signal()};};
const copyNames=['旧车费','旧房费'];
const local=async(p,room)=>p.evaluate(([a,b])=>[localStorage.getItem(a),localStorage.getItem(b)],[ledger,secret+room]);
const loaded=async q=>{await q.reload();await q.waitForSelector('#journeys');await ready(q);};
const cards=async q=>{await loaded(q);return q.locator('.journey').count();};
await run(async()=>{
  for(const mode of before?['deleted','changed','shared','other']:['deleted','changed','shared','other','interrupted','background','offline','edited-local','changed-key','expired','fork']){
    const handle='move'+mode,p=await device(handle,320),q=await device(handle,390);
    const data=demoState(),one=data.trips[0];one.name=copyNames[0];
    data.trips.push({...structuredClone(one),id:'second',name:copyNames[1]});
    const room=randomUUID(),value='d'.repeat(64),hash=createHash('sha256').update(value).digest('hex');
    one.sync={room};const prior=sharedData(one);
    if(mode==='fork')prior.name='共享中的另一版';
    db.prepare('INSERT INTO shared_trips VALUES(?,?,?,?,?,?)').bind(room,hash,hash,3,JSON.stringify(prior),1).run();
    const source=[JSON.stringify(data),JSON.stringify({owner:value})];
    await p.goto(url);await p.waitForSelector('#account-form');
    await p.evaluate(([a,b,raw,token])=>{localStorage.setItem(a,raw);localStorage.setItem(b,token);},
      [ledger,secret+room,...source]);
    await register(p,'安');await action(p,'migrate');await q.goto(url);await q.waitForSelector('#journeys');
    const mid=pause(),release=pause(),last=pause(),deliver=pause(),ids=[];
    const guarded=['background','offline','edited-local','changed-key','expired'].includes(mode);
    let directory=0,copied=false,block=true;const count=mode==='fork'?3:2;
    await p.route('**/api/books/*',async r=>{
      const req=r.request();
      if(req.method()==='POST'){
        ids.push(req.url().split('/').at(-1));
        if(ids.length===count){mid.signal();await release.wait;}
      }
      if(req.method()==='GET'&&ids.length===count)copied=true;
      return r.fallback();
    });
    await p.route('**/api/books',async r=>{
      if(!copied||!block)return r.fallback();
      directory++;
      if(mode==='interrupted')return r.fulfill({status:503,json:{error:'云端核对暂时不可用'}});
      if(guarded){const held=await r.fetch();assert(held.ok());last.signal();await deliver.wait;return r.fulfill({response:held});}
      return r.fallback();
    });
    await p.locator('#migrate-now').click();await mid.wait;
    const target=ids[mode==='fork'?1:0];
    const original=await latest(q,target);assert.equal(original.sync.revision,1);assert(!original.sync.shared);
    if(mode==='deleted'||mode==='fork'){
      await action(q,'edit-trip');await action(q,'delete-trip');await click(q,'#confirm-button');await modalClosed(q);
    }
    if(mode==='changed'){await expense(q,'7.25','另页记录',null);await save(q);}
    if(mode==='shared'){await action(q,'share');await click(q,'#start-share');await q.waitForSelector('#invite-link');await close(q);}
    if(mode==='other'){await loaded(q);await newBook(q,'不相干的旅程','丁');}
    release.signal();
    if(guarded){
      await last.wait;
      if(mode==='background')await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      if(mode==='offline')await p.evaluate(()=>{dispatchEvent(new Event('offline'));dispatchEvent(new Event('online'));});
      if(mode==='edited-local'){
        source[0]=JSON.stringify({...data,active:'second'});
        await p.evaluate(([k,v])=>localStorage.setItem(k,v),[ledger,source[0]]);
      }
      if(mode==='changed-key'){
        source[1]=JSON.stringify({invite:'e'.repeat(64)});
        await p.evaluate(([k,v])=>localStorage.setItem(k,v),[secret+room,source[1]]);
      }
      if(mode==='expired')await p.evaluate(()=>dispatchEvent(new Event('session-ended')));
      deliver.signal();
    }
    await ready(p);block=false;
    const amount=await cards(q);
    assert.equal(amount,count+(mode==='other'?1:(mode==='deleted'||mode==='fork')?-1:0));
    const existing=mode==='deleted'||mode==='fork'?null:await latest(q,target);
    if(mode==='changed')assert.equal(existing.expenses.at(-1).amount,725);
    if(mode==='shared')assert(existing.sync.shared);
    if(before||mode==='other'){
      assert.deepEqual(await local(p,room),[null,null]);await modalClosed(p);
      console.log(before?'BEFORE':'PASS',mode,'old sources removed, cloud trips',amount,'target present',!!existing);
    }else {
      assert.deepEqual(await local(p,room),source);
      assert(directory>=1);
      if(mode!=='expired'){
        await p.waitForSelector('#form-error.visible');assert.match(await p.innerText('#form-error'),/保留/);
        assert(!await p.innerText('#migration-progress'));await fit(p);
        if(mode==='deleted'||mode==='fork'){
          await shot(p,'migration-'+mode);
          const downloaded=p.waitForEvent('download');await action(p,'export-raw');
          const file=await downloaded;const raw=await readFile(await file.path(),'utf8');assert(!raw.includes(value));
          assert.deepEqual(JSON.parse(raw).trips.map(t=>t.name),copyNames);
        }
        if(mode==='edited-local'||mode==='changed-key'){
          let downloads=0;p.on('download',()=>downloads++);await action(p,'export-raw');
          assert.match(await p.innerText('#form-error'),/更改|修改|变化/);assert.equal(downloads,0);
        }else {
          await click(p,'#migrate-now');
          if(guarded||mode==='interrupted'){
            await modalClosed(p);assert.deepEqual(await local(p,room),[null,null]);
          }else{
            await p.waitForSelector('#form-error.visible');assert.match(await p.innerText('#form-error'),/备份/);
            assert.deepEqual(await local(p,room),source);
          }
          assert.equal(await cards(q),amount);
          if(existing)assert.deepEqual(await latest(q,target),existing);
          assert.equal(new Set(ids).size,count);
        }
      }
      console.log('PASS',mode,'ledger and credential retained while unchecked, no overwrite or extra ID',amount);
    }
    await p.context().close();await q.context().close();
  }
});
