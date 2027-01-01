// After exactly half the debt was paid, the live remaining suggestion can
// look just like the payment both friends see on a single bank receipt.
import {assert,run,url,device,register,newBook,expense,save,action,click,close,bookId,latest,
  net,payment,modalClosed,inspect,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.9';
await run(async()=>{
  for(const mode of ['one','second','changed','lost','small']){
    const a=await device('receiver-'+mode,390),b=await device('payer-'+mode,390);
    await a.goto(url);await register(a,'安');await newBook(a,'余款相同','博');
    await expense(a,'160','住宿',0);await save(a);
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link');await close(a);
    await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');await a.reload();await a.waitForSelector('.journey');
    const id=await bookId(a);await latest(a,id);
    await net(a,[8000,-8000]);await payment(a,'40');await net(a,[4000,-4000]);
    const first=await latest(b,id);assert.deepEqual(first.transfers.map(r=>r.amount),[4000]);
    await net(b,[4000,-4000]);
    let puts=0;
    await b.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      puts++;
      if(mode==='lost' && puts===1){assert((await r.fetch()).ok());return r.abort();}
      return r.fallback();
    });
    await click(b,'[data-settle]');assert.equal(await b.inputValue('#transfer-amount'),'40.00');
    if(mode==='small')await b.fill('#transfer-amount','12.35');
    await click(b,'#confirm-button');
    if(before){
      await modalClosed(b);await net(b,[0,0]);assert.equal(puts,1);
      console.log('BEFORE one half-payment recorded twice via current suggestion, falsely settled');break;
    }
    if(mode!=='small'){
      await b.waitForSelector('#compare-existing');assert.equal(puts,0);
      if(mode==='one')await shot(b,'confirm-equal-remainder');
      if(mode==='changed'){
        await payment(a,'5');
        await click(b,'#compare-both');await b.waitForSelector('#form-error.visible');
        assert.equal(puts,0);assert.match(await b.innerText('#form-error'),/变化|核对/);
        await net(a,[3500,-3500]);console.log('PASS changed suggestion blocked');continue;
      }
      await click(b,mode==='one'?'#compare-existing':'#compare-both');
      if(mode==='lost'){await b.waitForSelector('#form-error.visible');await click(b,'#confirm-button');}
    }
    await modalClosed(b);
    const fresh=await latest(a,id);
    assert.deepEqual(fresh.transfers[0],first.transfers[0]);assert.deepEqual(fresh.expenses,first.expenses);
    const count=mode==='one'?0:1;
    assert.equal(puts,count);assert.equal(fresh.transfers.length,count+1);
    await net(a,mode==='one'?[4000,-4000]:mode==='small'?[2765,-2765]:[0,0]);
    console.log('PASS',mode,'new writes',count,'paid amounts',fresh.transfers.map(r=>r.amount));
    for(const p of [a,b]){await inspect(p);await p.context().close();}
  }
});
