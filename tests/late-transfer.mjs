// One actual payment, recorded first by its recipient. The payer has already
// refreshed before using the independent manual recording path.
import {run,url,device,register,click,action,close,expense,save,newBook,bookId,latest,net,
  fit,inspect,assert,payment,shot,modalClosed,ready} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.6';
async function setup(key){
  const a=await device('own-'+key,390),b=await device('friend-'+key,360);
  await a.goto(url);await register(a,'安');await newBook(a,'一张回单','博、晨、丁');
  await expense(a,'80','停车',0,[0,1]);await save(a);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await a.reload();await a.waitForSelector('.journey');
  const id=await bookId(a);const t=await latest(a,id);
  assert.equal(t.expenses.length,1);assert.equal(t.transfers.length,0);
  return {a,b,id,original:t.expenses[0],people:t.members.map(m=>m.id)};
}
const manual=async(p,from,to,amount)=>{
  await action(p,'transfer');await p.selectOption('#paid-by',{index:from});
  await p.selectOption('#paid-to',{index:to});await p.fill('#transfer-amount',amount);
  await click(p,'#confirm-button');await ready(p);
};
const done=async(a,b)=>{for(const p of [a,b]){await inspect(p);await p.context().close();}};
const clear=[0,0,0,0],over=[-4000,4000,0,0];
await run(async()=>{
  for(const kind of ['existing','twice','different','reverse','next-day','older','stale','lost']){
    const {a,b,id,original,people}=await setup(kind);
    if(['next-day','older'].includes(kind)){
      await a.clock.setFixedTime(new Date('2026-12-29T17:00:00Z'));
      await b.clock.setFixedTime(new Date(kind==='next-day'?'2026-12-30T17:00:00Z':'2026-12-31T17:00:00Z'));
    }
    await net(a,[4000,-4000,0,0]);await payment(a);await net(a,clear);
    const paid=await latest(b,id);await net(b,clear);
    assert.equal(paid.transfers.length,1);const first=paid.transfers[0];
    assert.deepEqual([first.from,first.to,first.amount],[people[1],people[0],4000]);
    let puts=0;
    await b.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      puts++;
      if(kind==='lost' && puts===1){assert((await r.fetch()).ok());return r.abort();}
      return r.fallback();
    });
    const reverse=kind==='reverse';
    await manual(b,reverse?0:1,reverse?1:0,kind==='different'?'40.01':'40');
    if(before){
      await modalClosed(b);await net(b,over);
      console.log('BEFORE refreshed payer enters receipt again, owner now owes 4000 cents, writes',puts);
      await done(a,b);break;
    }
    if(['different','reverse','older'].includes(kind)){
      await modalClosed(b);
      const t=await latest(b,id);assert.equal(t.transfers.length,2);assert.equal(puts,1);
      await net(b,reverse?[4000,-4000,0,0]:kind==='different'?[-4001,4001,0,0]:over);
      console.log('PASS distinct manual receipt',kind);await done(a,b);continue;
    }
    await b.waitForSelector('#compare-existing');assert.equal(puts,0);await fit(b);
    const text=await b.innerText('#modal');
    assert(text.includes('博') && text.includes('安') && text.includes(first.date));
    if(kind==='existing'){
      await shot(b,'late-payment');
      await b.keyboard.press('Escape');assert.equal(await b.inputValue('#transfer-amount'),'40');
      await click(b,'#confirm-button');await b.waitForSelector('#compare-existing');
    }
    if(kind==='stale'){
      await click(a,'[data-undo-transfer]');await click(a,'#confirm-button');await modalClosed(a);
      await click(b,'#compare-both');await b.waitForSelector('#form-error.visible');
      const t=await latest(a,id);assert.equal(t.transfers.length,0);assert.deepEqual(t.expenses,[original]);
      assert.equal(await b.inputValue('#transfer-amount'),'40');console.log('PASS revoked during prior receipt check');
      await done(a,b);continue;
    }
    const twice=['twice','lost'].includes(kind);
    await click(b,twice?'#compare-both':'#compare-existing');
    if(kind==='lost'){await b.waitForSelector('#form-error.visible');await click(b,'#confirm-button');}
    await modalClosed(b);assert.equal(puts,twice?1:0);
    const t=await latest(a,id);assert.deepEqual(t.expenses,[original]);assert.deepEqual(t.transfers[0],first);
    assert.equal(t.transfers.length,twice?2:1);await net(a,twice?over:clear);
    console.log('PASS',kind,'manual entries',puts,'total receipts',t.transfers.length);
    await done(a,b);
  }
});
