// A lost create response must be reconciled even if the new book fills the account.
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,device,action,click,ready,inspect,shot,modalClosed} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
const before=BUILD_VERSION.version==='2.2.5';
await run(async()=>{
  for(const mode of ['lost-final','no-read','edited','unsent','deleted']){
    const initial=mode==='lost-final'?99:1;
    const call=await seedBooks(mode,initial);
    const p=await device(mode,390);
    await p.goto(url);await p.waitForSelector('.journey');await ready(p);
    await action(p,'new-trip');await p.fill('#trip-name','最后一趟');
    await p.fill('#trip-members','晨、博');
    let posts=0,candidate,abortRead=false;
    await p.route('**/api/books/*',async r=>{
      const req=r.request();
      if(req.method()==='POST'){
        posts++;
        if(posts===1){
          candidate=req.url().split('/').at(-1);
          if(mode==='unsent')return r.abort();
          if(mode==='no-read' || mode==='deleted'){
            abortRead=true;return r.continue();
          }
          assert((await r.fetch()).ok());return r.abort();
        }
      }
      if(req.method()==='GET' && abortRead){abortRead=false;return r.abort();}
      return r.fallback();
    });
    await click(p,'#create-trip');await p.waitForSelector('#form-error.visible');
    assert.equal(posts,1);
    const path='books/'+candidate;
    if(mode==='deleted')await call(path,'DELETE',{revision:1});
    if(mode==='edited')await p.fill('#trip-name','重试改名');
    if(mode==='unsent')await p.fill('#trip-name','未送达的更正');
    const response=p.waitForResponse(r=>r.url()===url+'api/books');
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await response;
    if(initial===99)await p.waitForFunction(()=>document.body.innerText.includes('92'));
    await click(p,'#create-trip');
    const fail=()=>p.innerText('#form-error');
    if(mode==='lost-final'||mode==='edited'){
      console.log(mode,'blocked on retry',await p.isVisible('#form-error.visible'),posts,'POSTs');
      await shot(p,mode);
      if(before) {
        assert.match(await fail(),mode==='edited'?/变化/:/100/);
        assert.equal((await call('books')).books.length,initial+1);
        await p.context().close();continue;
      }
    }
    if(mode==='deleted'){
      assert.equal((await call('books')).books.length,initial);
      if(!before){
        assert.equal(posts,1);assert.match(await fail(),/不在|已删除/);
      }
    }else{
      if(mode==='edited'){
        assert.match(await fail(),/已创建|已建/);
        assert.equal(await p.inputValue('#trip-name'),'重试改名');
        assert.match(await p.innerText('#create-trip'),/打开/);
        await click(p,'#create-trip');
      }
      await modalClosed(p);await p.waitForSelector('#expenses-region');
      const trip=(await call(path)).trip;
      assert.equal(trip.name,mode==='unsent'?'未送达的更正':'最后一趟');
      assert.deepEqual(trip.members.map(m=>m.name),['安','晨','博']);
      assert.equal((await call('books')).books.length,initial+1);
      if(!before)assert.equal(posts,mode==='unsent'?2:1);
      if(initial===99){
        await p.reload();await p.waitForSelector('.journey');await action(p,'new-trip');
        await p.fill('#trip-name','第 101 趟');await click(p,'#create-trip');
        assert.match(await fail(),/100/);assert.equal(posts,1);
      }
    }
    await inspect(p);await p.context().close();
    console.log('PASS',mode,'book count and ID checked, POSTs',posts);
  }
});
