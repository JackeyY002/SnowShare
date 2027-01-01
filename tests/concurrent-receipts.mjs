// Same car, same gas receipt. A name is optional and the app must let
// people decide whether there really were two equal expenses.
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,device,action,click,register,newBook,expense,save,close,
  inspect,latest,bookId,fit,shot,net,modalClosed,ready} from './cloud-fixture.mjs';
const before=BUILD_VERSION.version==='2.2.7';
await run(async()=>{
  for(const choice of (before?['same']:['same','both','edit','retry','retry-both','different'])){
    const a=await device('host-'+choice,390),b=await device('payer-'+choice,320);
    await a.goto(url);await register(a,'安');await newBook(a,'两辆车','博、晨');
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link');await close(a);
    await b.goto(link);await register(b,'博');
    await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');
    await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);
    await latest(a,id);
    await expense(a,'84.01','加油',0);await expense(b,'84.01',choice==='different'?'首晚房费':'加油',0);
    await save(a);const first=(await latest(a,id)).expenses[0];
    await click(b,'.save-expense');
    if(!before&&choice!=='different'){
      await b.waitForSelector('#compare-existing');await fit(b);
      const details=await b.innerText('#modal');
      for(const word of ['加油','这次输入','84.01','安'])assert(details.includes(word));
      assert.equal((await latest(a,id)).expenses.length,1);
      await shot(b,'compare-expense');
      if(choice==='edit'){
        await b.keyboard.press('Escape');
        await b.waitForSelector('#expense-title');
        assert.equal(await b.inputValue('#expense-amount'),'84.01');
        assert.equal(await b.inputValue('#expense-payer'),first.payer);
        assert.equal(await b.locator('input[name=participant]:checked').count(),3);
        await b.fill('#expense-title','返程高速');await save(b);
      }else if(choice.startsWith('retry')){
        await b.context().setOffline(true);await click(b,'#compare-existing');
        await b.waitForSelector('#form-error.visible');assert.equal(await b.inputValue('#expense-amount'),'84.01');
        await b.context().setOffline(false);await click(b,'.save-expense');
        await b.waitForSelector('#compare-existing');await click(b,choice==='retry'?'#compare-existing':'#compare-both');
      }else await click(b,choice==='same'?'#compare-existing':'#compare-both');
    }
    await modalClosed(b);await ready(b);
    const two=before||['both','different','edit','retry-both'].includes(choice);
    for(const p of [a,b]){
      const t=await latest(p,id);
      assert.deepEqual(t.expenses[0],first);
      assert.equal(t.expenses.length,two?2:1);
      assert.equal(new Set(t.expenses.map(e=>e.id)).size,t.expenses.length);
      for(const row of t.expenses) {
        assert.equal(row.amount,8401);
        assert.deepEqual(Object.values(row.shares),[2801,2800,2800]);
      }
      if(choice==='edit')assert.equal(t.expenses[1].title,'返程高速');
      await net(p,two?[11200,-5600,-5600]:[5600,-2800,-2800]);await inspect(p);
    }
    console.log(before?'BEFORE silent double':'PASS',choice,two?16802:8401,'cents');
    await a.context().close();await b.context().close();
  }
});
