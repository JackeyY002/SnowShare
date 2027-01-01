// A stalled or failed review must still be recoverable by the rightful
// account holder. Exercise the original home, open ledger and empty account.
import {assert,run,url,device,action,click,ready,close,modalClosed,inspect} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';

const gate=()=>{let release;const promise=new Promise(resolve=>release=resolve);return {promise,release};};
const turn=async p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const waitSeen=gate=>Promise.race([gate.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('no request')),6000).unref())]);
await run(async()=>{
  for(const mode of ['home','ledger','empty']){
    const user='return-'+mode;
    await seedBooks(user,mode==='empty'?0:1);
    const p=await device(user,390);
    await p.goto(url);await p.waitForSelector('#journeys');await ready(p);
    if(mode==='ledger'){await click(p,'.journey');await p.waitForSelector('#expenses-region');}
    await action(p,'account');await action(p,'delete-account');
    await p.waitForSelector(mode==='empty'?'#empty-review':'[data-review]');
    const old=await p.locator(mode==='empty'?'#confirm-button':'[data-review]').first().elementHandle();
    let index=0,deletes=0,restored=false;
    p.on('request',r=>{if(r.method()==='DELETE')deletes++;});
    const sent=gate(),finish=gate(),retry=gate(),reject=gate();
    await p.route(url+'api/books',async r=>{
      const order=++index;
      if(order===1){
        const res=await r.fetch();assert(res.ok());sent.release();
        await finish.promise;return r.fulfill({response:res});
      }
      if(!restored){
        retry.release();await reject.promise;
        return r.fulfill({status:503,json:{error:'暂时不可用'}});
      }
      return r.fallback();
    });
    try{
      await turn(p);await waitSeen(sent);
      await p.waitForSelector('[data-exit-retry]');await turn(p);
      await close(p);await modalClosed(p);
      await p.waitForSelector('#app [data-action=refresh-books]');
      finish.release();await waitSeen(retry);
      const safe=async()=>{
        assert.equal(await p.locator('.profile-button,.journey,.ledger,#confirm-button,[data-review]').count(),0);
        assert(!/雪季 1/.test(await p.innerText('body')));
        assert.equal(deletes,0);
      };
      await safe();
      const failed=p.waitForResponse(r=>r.url()===url+'api/books' && r.status()===503);
      reject.release();await failed;await p.waitForSelector('#app [data-action=refresh-books]');
      await old.evaluate(e=>e.click());await ready(p);await safe();
      console.log(mode,'directory reads during disruption',index,'delete requests',deletes);
      restored=true;
      await action(p,'refresh-books');
      await p.waitForSelector(mode==='ledger'?'#expenses-region':'#journeys');
      if(mode==='home')await p.waitForSelector('.journey');
      assert.equal(deletes,0);
      await action(p,'account');await action(p,'delete-account');
      if(mode==='empty'){
        await p.waitForSelector('#empty-review');
        assert(await p.locator('.modal-foot [data-action=close-modal]').evaluate(el=>document.activeElement===el));
        await old.evaluate(el=>el.click());await ready(p);assert.equal(deletes,0);
        await click(p,'.modal-foot [data-action=close-modal]');await modalClosed(p);
      } else {
        await click(p,'[data-review]');await p.waitForSelector('.exit-guide');
        assert((await p.innerText('#app')).includes('雪季 1'));
      }
      assert.equal(deletes,0);await inspect(p);
      console.log('PASS',mode,'older read ignored, 503, recover, old control inactive, delete requests',deletes);
    } finally {
      finish.release();reject.release();await p.context().close();
    }
  }
});
