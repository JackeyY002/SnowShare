import {editExpense} from './cloud-fixture.mjs';
// Both screens see the same saved purchase. A stale refund cannot survive a
// change to its source or another credit, even if the roster did not change.
import {execFileSync} from 'node:child_process';
import {run,url,assert,device,click,action,close,register,newBook,expense,save,modalClosed,fit,shot,
  ready,inspect,latest,bookId,net} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
import {demoState} from '../dist/ledger.js';
import {seedBooks} from './seed-books.mjs';
const before=BUILD_VERSION.version==='2.5.0';
const credit=async(p,amount,index)=>{
  await editExpense(p,'[data-edit-expense]');await click(p,'#record-refund');
  await p.fill('#expense-amount',amount);await p.selectOption('#expense-payer',{index:index+1});
};
await run(async()=>{
  for(const mode of ['correction','refund','delete','different']){
    const a=await device('owner-'+mode,390),b=await device('peer-'+mode,320);
    await a.goto(url);await register(a,'安');await newBook(a,'退款时有人更新','博、晨');
    await expense(a,'300','房费',0);await save(a);
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link');await close(a);
    await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');await ready(b);
    await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);const base=await latest(a,id);
    await b.setViewportSize({width:320,height:440});await b.evaluate(()=>document.documentElement.style.fontSize='200%');
    await credit(b,'60',1);await fit(b);
    if(mode==='correction')await shot(b,'refund-large');
    if(mode==='refund'){await credit(a,'12',0);await save(a);}
    if(mode==='correction'){
      await editExpense(a,'[data-edit-expense]');await a.fill('#expense-amount','240');await save(a);
    }
    if(mode==='delete'){
      await editExpense(a,'[data-edit-expense]');await click(a,'[data-delete-expense]');await click(a,'#confirm-button');await modalClosed(a);
    }
    if(mode==='different'){await expense(a,'12.02','加油',0);await save(a);}
    const current=await latest(a,id);
    await click(b,'.save-expense');await ready(b);
    const blocked=await b.isVisible('#form-error.visible');
    const fresh=await latest(a,id);
    console.log(mode,'draft blocked',blocked,'refund count',fresh.expenses.filter(e=>e.kind==='refund').length);
    if(mode==='different'){
      await modalClosed(b);assert.equal(fresh.expenses.length,3);assert.deepEqual(fresh.expenses[0],base.expenses[0]);
      assert.equal(fresh.expenses[2].refundOf,base.expenses[0].id);assert.equal(fresh.expenses[2].amount,6000);
    }else if(!before){
      assert(blocked);assert.match(await b.innerText('#form-error'),/退款|原支出/);
      assert.equal(await b.inputValue('#expense-amount'),'60');assert.deepEqual(fresh.expenses,current.expenses);
    }
    await inspect(a);await inspect(b);for(const p of [a,b])await p.context().close();
  }
  const t=demoState().trips[0], original=t.expenses[0];
  const members=['10','2','3'].map((id,i)=>({id,name:['安','博','晨'][i]}));
  const source={...t,me:'10',members,expenses:[{...original,payer:'10',amount:2,shares:{2:1,10:1}}]};
  await seedBooks('integer',1,source);
  const legacy=execFileSync('git',['show','cd4d6be:dist/entry.js'],{encoding:'utf8'});
  for(const old of [true,false]){
    const p=await device('integer');
    if(old)await p.route('**/entry.js*',r=>r.fulfill({contentType:'text/javascript',body:legacy}));
    await p.goto(url);await p.waitForSelector('.journey');const id=await bookId(p);
    await latest(p,id);await action(p,'add-expense');await p.fill('#expense-amount','0.03');await p.fill('#expense-title','停车');
    await click(p,'#same-people');await click(p,'.save-expense');
    if(old){
      await p.waitForSelector('#form-error.visible');
      p.once('dialog',d=>d.accept());await close(p);await modalClosed(p);
      await editExpense(p,'[data-edit-expense]');assert(!await p.locator('#record-refund').count());
      console.log('BEFORE legacy integer IDs rejected, mixed entry module has no refund shortcut');
    }else{
      await modalClosed(p);
      const fresh=await latest(p,id);assert.equal(fresh.expenses.length,2);
      assert.deepEqual(fresh.expenses[1].shares,{2:2,10:1});
      await editExpense(p,'[data-edit-expense="'+fresh.expenses[1].id+'"]');await click(p,'#record-refund');
      await p.fill('#expense-amount','0.03');await p.selectOption('#expense-payer','10');await save(p);
      await net(p,[1,-1,0]);
      const check=await latest(p,id);assert.deepEqual(check.expenses[1].shares,check.expenses[2].shares);
      console.log('PASS integer IDs and canonical cents, 3 cents reversed exactly');
    }
    await inspect(p);await p.context().close();
  }
});
