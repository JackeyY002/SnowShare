import {editExpense} from './cloud-fixture.mjs';
// An apparent mistake may already have been settled by another member.
// Keep payment records even when a deletion is explicitly reconfirmed.
import {run,url,device,register,newBook,expense,save,action,click,close,net,
  modalClosed,payment,bookId,latest,assert,inspect,fit,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.8';
const clear=[0,0,0,0];
const ask=async p=>{await editExpense(p,'[data-edit-expense]');await click(p,'[data-delete-expense]');};
const confirm=async p=>{await click(p,'#confirm-button');await modalClosed(p);};
await run(async()=>{
  for (const mode of ['new-payment','reversed','strangers','recorded','retry']){
    const a=await device('a-'+mode,390),b=await device('b-'+mode,360);
    await a.goto(url);await register(a,'安');await newBook(a,'朋友还款','博、晨、丁');
    await expense(a,'200','住宿',0,[0,1]);await save(a);
    await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');await close(a);
    await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');
    await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);
    await net(b,[10000,-10000,0,0]);
    if(mode==='reversed'||mode==='recorded'){await payment(b);await net(b,clear);}
    const start=await latest(a,id);
    await ask(a);
    if(mode==='recorded'){
      const wording=await a.innerText('.confirm-copy');
      assert.match(wording,/转账.*保留|保留.*转账/);await fit(a);await shot(a,'delete-after-transfer');
      await confirm(a);const fresh=await latest(a,id);
      assert.equal(fresh.expenses.length,0);assert.deepEqual(fresh.transfers,start.transfers);
      await net(a,[-10000,10000,0,0]);console.log('PASS intentional delete after reviewing transfer warning');
    }else if(mode==='strangers'){
      await action(b,'transfer');await b.selectOption('#paid-by',{index:2});await b.selectOption('#paid-to',{index:3});
      await b.fill('#transfer-amount','5.59');await confirm(b);
      await confirm(a);const fresh=await latest(b,id);
      assert.equal(fresh.expenses.length,0);assert.deepEqual(fresh.transfers.map(t=>t.amount),[559]);
      await net(b,[0,0,559,-559]);console.log('PASS unrelated transfer does not block removal');
    }else{
      if(mode==='retry'){
        await a.route('**/api/books/*',r=>r.request().method()==='PUT'?r.abort():r.fallback());
        await click(a,'#confirm-button');await a.waitForSelector('#form-error.visible');
        await a.unroute('**/api/books/*');
      }
      if(mode==='reversed'){
        await click(b,'[data-undo-transfer]');await confirm(b);
      }else await payment(b);
      await click(a,'#confirm-button');
      if(before){
        await modalClosed(a);await net(a,[-10000,10000,0,0]);
        console.log('BEFORE concurrent payment merged into deletion, owner now owes payer 10000 cents');break;
      }
      await a.waitForSelector('#form-error.visible');
      assert.match(await a.innerText('#form-error'),/转账|还款/);
      const fresh=await latest(b,id);assert.deepEqual(fresh.expenses,start.expenses);
      assert.deepEqual(fresh.transfers.map(t=>t.amount),mode==='reversed'?[]:[10000]);
      await net(b,mode==='reversed'?[10000,-10000,0,0]:clear);
      await close(a);await a.waitForSelector('#expense-amount');
      await close(a);await modalClosed(a);
      console.log('PASS deletion stopped safely',mode);
    }
    for(const p of [a,b]){await inspect(p);await p.context().close();}
  }
});
