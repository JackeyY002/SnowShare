import {editExpense} from './cloud-fixture.mjs';
// Removing the first credit must not leave two people with unequal
// halves of $90 or change what the hotel actually paid.
import {assert,run,url,device,register,newBook,expense,save,net,action,click,close,
  modalClosed,latest,fit,inspect,shot,payment} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.17';
const edit=(p,id)=>editExpense(p,'[data-edit-expense="'+id+'"]');
const remove=(p,id)=>click(p,'[data-delete-expense="'+id+'"]');
await run(async()=>{
  for(const mode of before?['two','three']:['two','three','paid','settled','overlap','lost','unsent']){
    const three=mode==='three',paid=mode==='paid';
    const p=await device('owner-'+mode,320),q=await device('friend-'+mode,390);
    await p.goto(url);await register(p,'安');await newBook(p,'原单退了两次',three?'博、晨':'博');
    await expense(p,three?'300':'100.01','住宿',null);await save(p);
    await action(p,'share');await click(p,'#start-share');
    const invite=await p.inputValue('#invite-link'),id=new URL(invite).hash.slice(6).split('.')[0];
    await close(p);await q.goto(invite);await register(q,'博');
    await q.getByRole('button',{name:'博',exact:true}).click();await q.waitForSelector('#expenses-region');
    const original=(await latest(p,id)).expenses[0];
    const credit=async(n,receiver)=>{
      await edit(p,original.id);await click(p,'#record-refund');
      await p.fill('#expense-amount',n);await p.selectOption('#expense-payer',{index:receiver+1});await save(p);
    };
    await credit(three?'60.01':'12.01',0);
    await credit(three?'60.01':'10.01',three?1:0);
    if(paid){await net(p,[3899,-3899]);await payment(p);}
    if(mode==='settled'){
      await net(p,[3899,-3899]);await action(p,'transfer');await p.selectOption('#paid-by',{index:1});await p.selectOption('#paid-to',{index:0});
      await p.fill('#transfer-amount','45');await click(p,'#confirm-button');await modalClosed(p);
      await net(p,[-601,601]);
    }
    const initial=await latest(p,id),[,first,second]=initial.expenses;
    assert.deepEqual(Object.values(first.shares),three?[2001,2000,2000]:[601,600]);
    assert.deepEqual(Object.values(second.shares),three?[2000,2001,2000]:[500,501]);
    await edit(p,first.id);await remove(p,first.id);await fit(p);
    const warning=await p.innerText('#modal');
    if(mode==='two')await shot(p,'check-refund-correction');
    const undo='#restore-expense';
    if(mode==='overlap'){
      await latest(q,id);await edit(q,second.id);await q.selectOption('#expense-payer',{index:2});await save(q);
      await click(p,'#confirm-button');await p.waitForSelector('#form-error.visible');
      const result=await latest(q,id);assert.deepEqual(result.expenses,[original,first,{...second,payer:initial.members[1].id}]);
      assert(!(await p.isVisible(undo)));console.log('PASS concurrent recipient edit retained, no deletion');
    }else{
      let attempts=0;
      if(mode==='lost'||mode==='unsent')await p.route('**/api/books/*',async r=>{
        if(r.request().method()!=='PUT'||++attempts!==2)return r.fallback();
        if(mode==='lost')assert((await r.fetch()).ok());
        return r.abort();
      });
      await click(p,'#confirm-button');await modalClosed(p);await p.waitForSelector(undo);
      const result=await latest(q,id),remaining=result.expenses[1];
      assert.equal(result.expenses.length,2);assert.deepEqual(result.expenses[0],original);
      assert.deepEqual({...remaining,shares:second.shares},second);assert.deepEqual(result.transfers,initial.transfers);
      const shares=Object.values(remaining.shares);
      const cost=Object.keys(original.shares).map(k=>original.shares[k]-remaining.shares[k]);
      console.log(mode,before?'BEFORE':'AFTER','shares',shares,'net cost',cost,'warning',warning.replaceAll('\n',' '));
      if(three){
        assert.deepEqual(remaining,second);assert.deepEqual(cost,[8000,7999,8000]);assert(!warning.includes('尾分'));
      }else if(before){
        assert.deepEqual(cost,[4501,4499]);await net(q,[4499,-4499]);
      }else{
        assert.deepEqual(cost,[4500,4500]);assert.deepEqual(shares,[501,500]);
        assert.match(warning,/尾分/);assert.match(warning,/安 \+\$6\.01/);assert.match(warning,/博 −\$6\.01/);
        await net(q,paid?[601,-601]:mode==='settled'?[0,0]:[4500,-4500]);
        if(mode==='settled')assert.equal(await q.locator('[data-settle]').count(),0);
        await shot(q,'refund-'+mode);
      }
      await click(p,undo);
      if(mode==='unsent'){
        await p.waitForSelector('#restore-expense:text("核对撤销")');await click(p,undo);assert.equal(attempts,3);
      }
      if(mode==='lost'){
        // The next foreground read sees the accepted request without a retry.
        await p.waitForSelector('.expense-row[data-edit-expense="'+first.id+'"]');
        assert.equal(attempts,2);
      }
      await p.waitForSelector(undo,{state:'hidden'});
      const restored=await latest(q,id);
      assert.deepEqual(restored.expenses,initial.expenses);assert.deepEqual(restored.transfers,initial.transfers);
      assert.equal(restored.sync.revision,initial.sync.revision+2);
      console.log('PASS',mode,'exact undo and unchanged transfers');
    }
    await inspect(p);await inspect(q);await p.context().close();await q.context().close();
  }
});
