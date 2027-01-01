// The group still has $10 outstanding after another device has recorded $20.
// The selected text in a manual copy panel must not invite a second $30 payment.
import {assert,run,url,click,action,close,device,inspect,latest,bookId,ready,net,payment,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.8';
const base=demoState().trips[0];
const sample={...base,members:[{id:'p1',name:'安'},{id:'p2',name:'晨'}],me:'p1',transfers:[],
  expenses:[{...base.expenses[0],amount:6000,title:'支出',payer:'p1',shares:{p1:3000,p2:3000}}]};
const foreground=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const poll=async(p,code)=>{
  const seen=p.waitForResponse(r=>r.url()===url+'api/books' && r.status()===code);
  await foreground(p);await seen;await p.waitForFunction(()=>!!document.querySelector('#modal[open]'));
};
await run(async()=>{
  for(const kind of ['personal','group'])for(const path of ['offline','failed','delayed','permission']){
    const user=kind+path;
    await seedBooks(user,1,sample);
    const a=await device(user,320),b=await device(user,390);
    await a.goto(url);await a.waitForSelector('.journey');const id=await bookId(a);
    await click(a,'.journey');await net(a,[3000,-3000]);
    await b.goto(url);await click(b,'.journey');await net(b,[3000,-3000]);
    const personal=kind==='personal';
    const field=personal?'#personal-copy':'#settlement-text';
    const trigger=personal?'#copy-bill':'[data-action=copy-settlement]';
    const pending=path==='delayed'||path==='permission';
    const start=async()=>{
      if(personal)await click(a,'[data-bill=p2]');
      await a.locator(trigger).click();
    };
    await a.evaluate(delay=>{
      navigator.clipboard.copy='untouched';
      navigator.clipboard.writeText=async()=>{
        if(delay)await new Promise(resolve=>window.deny=resolve);
        throw new DOMException('denied','NotAllowedError');
      };
    },pending);
    await start();
    if(pending) await a.waitForFunction(()=>!!window.deny);
    else {
      await a.waitForSelector(field);
      assert((await a.inputValue(field)).includes('$30.00'));
      const select=await a.locator(field).evaluate(f=>{
        f.setSelectionRange(2,7);return [f.selectionStart,f.selectionEnd];
      });
      await poll(a,200);
      await a.waitForSelector(field+':enabled');
      assert.deepEqual(await a.locator(field).evaluate(f=>[f.selectionStart,f.selectionEnd]),select);
      assert(!(await a.isDisabled(field)));
      assert((await a.inputValue(field)).includes('$30.00'));
    }
    if(path==='offline' && !before){
      // Resume without a changed version. An old directory read must not
      // unlock copying when it arrives after the next foreground signal.
      let first,second;
      const seen1=new Promise(ok=>first=ok),seen2=new Promise(ok=>second=ok);
      let allow1,allow2;
      const done1=new Promise(ok=>allow1=ok),done2=new Promise(ok=>allow2=ok);
      let reads=0;
      await a.route(url+'api/books',async r=>{
        const n=++reads;
        if(n>2)return r.fallback();
        const response=await r.fetch();
        (n===1?first:second)();await (n===1?done1:done2);await r.fulfill({response});
      });
      const bounded=q=>Promise.race([q,new Promise((_,no)=>setTimeout(()=>no(Error('no directory read')),6000).unref())]);
      try {
        await foreground(a);await bounded(seen1);
        await foreground(a);allow1();await bounded(seen2);
        assert(await a.isDisabled(field));assert.equal(await a.inputValue(field),'');
      } finally {allow1();allow2();}
      await a.waitForSelector(field+':enabled');
      assert.deepEqual(await a.locator(field).evaluate(f=>[f.selectionStart,f.selectionEnd]),[2,7]);
      assert((await a.inputValue(field)).includes('$30.00'));
      await a.unroute(url+'api/books');
      console.log(kind,'old foreground response ignored, selection restored');
    }
    if(path==='failed')await a.route(url+'api/books',r=>r.fulfill({status:503,json:{error:'暂时不可用'}}));
    if(path==='offline'||path==='delayed'){
      await a.context().setOffline(true);
      await a.waitForFunction(()=>!navigator.onLine);
    }
    await payment(b,'20');await net(b,[1000,-1000]);
    if(path==='failed'){
      await poll(a,503);await a.waitForSelector('#sync-warning:not([hidden])',{state:'attached'});
    }
    if(pending){
      await a.evaluate(()=>window.deny());await ready(a);
    }
    const active=await a.locator(field).evaluateAll(els=>els.some(f=>f.closest('dialog[open]') && !f.disabled && f.value.includes('$30.00')));
    const warning=await a.locator('#edit-warning:visible').count();
    console.log(kind,path,'stale $30 available',active,'warning',warning);
    await shot(a,'manual-'+kind+'-'+path);
    assert.equal(active,before);
    assert.equal(await a.evaluate(()=>navigator.clipboard.copy),'untouched');
    if(!before && pending) assert.equal(await a.locator(field).count(),0);
    if(!before && !pending){
      assert.equal(await a.inputValue(field),'');assert(await a.isDisabled(field));assert.equal(warning,1);
    }
    if(path==='failed')await a.unroute(url+'api/books');
    if(!pending && !before){
      if(path==='offline')await a.context().setOffline(false);
      await poll(a,200);
      await a.waitForFunction(()=>document.querySelector('#edit-warning')?.textContent.includes('已过期'));
      await a.waitForSelector('#edit-warning:visible');assert.equal(await a.inputValue(field),'');
      await close(a);
    } else if(path==='delayed'||path==='offline')await a.context().setOffline(false);
    const fresh=await latest(a,id);assert.equal(fresh.transfers.length,1);assert.equal(fresh.transfers[0].amount,2000);
    await net(a,[1000,-1000]);
    await a.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('blocked');};});
    await start();await a.waitForSelector(field);
    const lines=(await a.inputValue(field)).split('\n');
    assert((personal?lines[1]:lines.find(line=>line.includes('支付给'))).includes('$10.00'));
    await fit(a);await inspect(a);await inspect(b);
    for(const p of [a,b])await p.context().close();
  }
});
