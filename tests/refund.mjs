import {editExpense} from './cloud-fixture.mjs';
// Lodging is fully settled. A late skier joins. The accommodation refunds
// someone else. Neither changing the purchase nor a cash transfer represents it.
import {BUILD_VERSION} from '../dist/version.js';
import {run,url,assert,device,register,newBook,expense,save,net,payment,action,click,ready,
  close,modalClosed,latest,bookId,fit,inspect,shot} from './cloud-fixture.mjs';
const before=BUILD_VERSION.version==='2.4.1';
const dollars=async(p,n)=>assert((await p.innerText('.totals')).includes('$'+n+'.00'));
const addMember=async(p,name)=>{
  await action(p,'manage-members');await p.fill('#member-name',name);
  await click(p,'#add-member-form [type=submit]');await ready(p);await close(p);await modalClosed(p);
};
const open=async(p,id)=>{await editExpense(p,'[data-edit-expense="'+id+'"]');await click(p,'#record-refund');};
const fill=async(p,amount,index)=>{
  await p.fill('#expense-amount',amount);
  if(index!==undefined)await p.selectOption('#expense-payer',{index:index+1});
};
const readBill=async(p,n)=>{
  await click(p,'.balance-row:nth-of-type('+n+')');await click(p,'#copy-bill');
  const out=await p.evaluate(()=>navigator.clipboard.copy);await close(p);return out;
};
await run(async()=>{
  const p=await device('host',390);
  await p.goto(url);await register(p,'安');await newBook(p,'周末','博、晨');
  await expense(p,'300','房费',0);await save(p);
  await net(p,[20000,-10000,-10000]);await payment(p);await payment(p);await net(p,[0,0,0]);
  await addMember(p,'丁');
  await p.reload();await p.waitForSelector('.journey');const id=await bookId(p);
  const t=await latest(p,id);await dollars(p,300);
  const row=t.expenses[0],ids=t.members.map(m=>m.id),base=t.transfers;
  assert.equal(base.length,2);assert.deepEqual(base.map(r=>r.amount),[10000,10000]);
  assert.equal(Object.keys(row.shares).length,3);
  await editExpense(p,'[data-edit-expense]');
  await fit(p);await shot(p,'refund-start');
  if(before){
    assert(!await p.locator('#record-refund').count());
    await p.fill('#expense-amount','240');await save(p);await dollars(p,240);
    await net(p,[-4000,2000,2000,0]);await shot(p,'wrong-payer');
    console.log('BEFORE edit to 240 makes original payer owe 40 instead of receiving 20');
    await latest(p,id);await editExpense(p,'[data-edit-expense]');await p.fill('#expense-amount','300');await save(p);
    await expense(p,'-60','',1,[0,1,2]);await click(p,'.save-expense');await p.waitForSelector('#form-error.visible');
    p.once('dialog',d=>d.accept());await close(p);
    await net(p,[0,0,0,0]);await action(p,'transfer');await p.selectOption('#paid-by',{index:1});
    await p.selectOption('#paid-to',{index:0});await p.fill('#transfer-amount','60');
    await click(p,'#confirm-button');await modalClosed(p);
    await latest(p,id);await dollars(p,300);await inspect(p);
    console.log('BEFORE negative amount rejected, manual transfer leaves total 300');
    return;
  }
  await p.fill('#expense-title','未保存改动');await click(p,'#record-refund');
  assert.equal(await p.inputValue('#expense-title'),'未保存改动');assert(await p.isVisible('#form-error'));
  p.once('dialog',d=>d.accept());await close(p);
  await open(p,row.id);await fill(p,'60');
  assert.equal(await p.inputValue('#expense-payer'),'');await click(p,'.save-expense');
  assert.match(await p.innerText('#form-error'),/收/);
  await fill(p,'300.01',1);await click(p,'.save-expense');assert.match(await p.innerText('#form-error'),/超过|可退/);
  await fill(p,'60',1);await fit(p);await shot(p,'refund-enter');
  let put=0;
  await p.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    put++;assert((await r.fetch()).ok());return r.abort();
  });
  await click(p,'.save-expense');await p.waitForSelector('#form-error.visible');
  await save(p);await p.unroute('**/api/books/*');assert.equal(put,1);
  const saved=await latest(p,id);await dollars(p,240);
  assert.deepEqual(saved.expenses[0],row);assert.deepEqual(saved.transfers,base);
  assert.equal(saved.expenses.length,2);
  const refund=saved.expenses[1];assert.notEqual(refund.id,row.id);
  assert.equal(refund.refundOf,row.id);assert.equal(refund.payer,ids[1]);assert.equal(refund.kind,'refund');
  assert.deepEqual(refund.shares,{[ids[0]]:2000,[ids[1]]:2000,[ids[2]]:2000});
  await shot(p,'refund-overview');
  await net(p,[2000,-4000,2000,0]);await shot(p,'refund-payees');
  assert.deepEqual(await p.locator('.payment:not(.history) b').allInnerTexts(),['博','我','博','晨']);
  const bill=await readBill(p,2);assert.match(bill,/收退款.*60\.00/);assert.match(bill,/抵扣.*20\.00/);assert(!bill.includes('丁'));
  const absent=await readBill(p,4);assert(!/退款|房费/.test(absent));
  await latest(p,id);await editExpense(p,'[data-edit-expense="'+row.id+'"]');
  assert(await p.locator('#expense-amount').isEditable()===false);
  await click(p,'[data-delete-expense]');assert.match(await p.innerText('#form-error'),/退款/);await close(p);
  await editExpense(p,'[data-edit-expense="'+refund.id+'"]');await fill(p,'60',3);await save(p);
  await net(p,[2000,2000,2000,-6000]);const agent=await readBill(p,4);
  assert.match(agent,/代收/);assert(!/仅垫付|\-\$0\.00/.test(agent));
  await latest(p,id);await editExpense(p,'[data-edit-expense="'+refund.id+'"]');
  await fill(p,'60',1);await save(p);
  await net(p,[2000,-4000,2000,0]);await payment(p);await payment(p);
  const done=await latest(p,id);assert.deepEqual(done.transfers.slice(0,2),base);
  assert.deepEqual(done.transfers.slice(2).map(r=>r.amount),[2000,2000]);
  assert.deepEqual(done.expenses,saved.expenses);
  await net(p,[0,0,0,0]);await inspect(p);
  console.log('PASS gross 300, refund 60 to second, net 240, late fourth excluded, alternate collector, old transfers and new two 20, zero, one PUT');
});
