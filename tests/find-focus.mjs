import {editExpense} from './cloud-fixture.mjs';
// Focus should follow a long filtered list without moving to a distant, unrelated row.
import {run,assert,url,device,click,modalClosed,ready,shot,inspect,save} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.2';
const base=demoState().trips[0];
const expenses=Array.from({length:180},(_,i)=>({...base.expenses[0],id:'cost'+i,title:i%2?'加油':'餐费'}));
await run(async()=>{
  await seedBooks('focus',1,{...base,expenses});const p=await device('focus',390);
  await p.goto(url);await p.waitForSelector('.journey');await click(p,'.journey');
  await click(p,'#find-expenses');await p.fill('#expense-query','加油');await p.keyboard.press('Enter');
  for(const [source,action,next] of [[91,'delete',89],[89,'edit',87],[1,'delete',3]]){
    const target=p.locator('[data-edit-expense=cost'+source+']');
    await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await target.focus();
    await p.keyboard.press('Enter');await editExpense(p);await p.waitForSelector('#expense-amount');
    if(action==='delete'){
      await click(p,'[data-delete-expense]');await click(p,'#confirm-button');
    }else{
      await p.fill('#expense-title','停车');await save(p);
    }
    await modalClosed(p);await ready(p);
    await p.waitForFunction(()=>document.activeElement?.matches('.expense-row:not([hidden])'));
    const focus=await p.evaluate(()=>{
      const row=document.activeElement,r=row.getBoundingClientRect(),footer=document.querySelector('.add-zone').getBoundingClientRect();
      return {id:row.dataset.editExpense,top:Math.round(r.top),visible:r.top>=-1 && r.bottom<=footer.top+1};
    });
    console.log(source,action,focus);if(source===91)await shot(p,'deep-focus');
    if(!before) {
      assert.deepEqual([focus.id,focus.visible],['cost'+next,true]);
      await p.keyboard.press('Enter');await editExpense(p);await p.waitForSelector('#expense-amount');
      assert.equal(await p.locator('[data-delete-expense]').getAttribute('data-delete-expense'),focus.id);
      await p.keyboard.press('Escape');await modalClosed(p);
    }
  }
  await inspect(p);
});
