import {editExpense} from './cloud-fixture.mjs';
// Same night-of-entry and amount. Only one friend changes bedrooms.
// Exercise the actual row a keyboard user can identify, then check the IDs.
import {assert,run,url,device,register,newBook,expense,save,latest,bookId,net,click,
  payment,inspect,fit,shot,close,modalClosed} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.29';
async function pick(p,name,id){
  const button=before?p.locator('.expense-row[data-edit-expense="'+id+'"]'):
    p.getByRole('button',{name}).and(p.locator('.expense-row'));
  assert.equal(await button.count(),1);
  await button.focus();await p.keyboard.press('Enter');await editExpense(p);await p.waitForSelector('#expense-amount');
  assert.equal(await button.getAttribute('data-edit-expense'),id);
}
async function addCredit(p,person,id,amount){
  await pick(p,new RegExp('房费.*'+person),id);
  await click(p,'#record-refund');await p.fill('#expense-amount',amount);
  await p.selectOption('#expense-payer',{index:1});
  const names=await p.locator('.credit-share .person-name').allInnerTexts();
  assert.equal(names.length,3);assert(names[2].includes(person));
  await save(p);
}
await run(async()=>{
  for(const full of [true,false]){
    const p=await device('lodge'+full,320);await p.goto(url);await register(p,'安');
    await newBook(p,'雪夜','博、晨、丁');
    await expense(p,'300','房费',null,[0,1,2]);await save(p);
    await expense(p,'300','房费',null,[0,1,3]);await save(p);
    const both=await p.locator('.expense-row').allInnerTexts();
    assert.equal(both.length,2);assert.equal(both[0]===both[1],before);
    console.log('two nights indistinguishable',both[0]===both[1]);
    await fit(p);await shot(p,'same-room');
    await p.reload();await p.waitForSelector('.journey');const id=await bookId(p);
    const t=await latest(p,id),[one,two]=t.expenses;
    const [a,b,c,d]=t.members.map(m=>m.id);
    assert.deepEqual(one.shares,{[a]:10000,[b]:10000,[c]:10000});
    assert.deepEqual(two.shares,{[a]:10000,[b]:10000,[d]:10000});
    await net(p,[40000,-20000,-10000,-10000]);
    for(let i=0;i<3;i++)await payment(p);
    await net(p,[0,0,0,0]);await click(p,'[data-page=overview]');
    await addCredit(p,'晨',one.id,full?'300':'60');
    if(!full){
      await addCredit(p,'丁',two.id,'60');
      const [u,v]=await p.locator('.expense-row').allInnerTexts();
      assert.equal(u===v,before);console.log('two refunds indistinguishable',u===v);
      await shot(p,'two-credits');await fit(p);
      const credits=(await latest(p,id)).expenses.slice(2);
      assert.deepEqual(credits.map(row=>row.refundOf),[one.id,two.id]);
      await pick(p,/收到了退款.*晨/,credits[0].id);
      await p.fill('#expense-amount','30');await save(p);
      const edited=await latest(p,id);
      assert.deepEqual(edited.expenses[3],credits[1]);assert.equal(edited.expenses[2].id,credits[0].id);
      assert.deepEqual(edited.expenses[2].shares,{[a]:1000,[b]:1000,[c]:1000});
      assert.deepEqual(edited.expenses[3].shares,{[a]:2000,[b]:2000,[d]:2000});
    }
    const final=await latest(p,id);
    assert.deepEqual(final.expenses.slice(0,2),[one,two]);assert.equal(final.transfers.length,3);
    assert.equal(final.expenses[2].refundOf,one.id);
    const sum=final.expenses.reduce((n,r)=>n+(r.kind==='refund'?-1:1)*r.amount,0);
    assert.equal(sum,full?30000:51000);
    const balances=full?[-20000,10000,10000,0]:[-6000,3000,1000,2000];
    await net(p,balances);
    await click(p,'[data-bill="'+c+'"]');await click(p,'#copy-bill');
    const copied=await p.evaluate(()=>navigator.clipboard.copy);
    assert(!copied.includes('丁')&&!copied.includes('博'));await close(p);await modalClosed(p);
    console.log('verified net cents, per person',sum,...balances);await inspect(p);await p.context().close();
  }
  const p=await device('longRoom',320);await p.goto(url);await register(p,'领队');
  await newBook(p,'三晚同价','安、博、晨、冬、月、星、雪、松、峰、岩、田');
  for(const split of [[1,2,3,4,5],[1,2,3,4,6],[7,8,9,10,11]]){
    await expense(p,'500','房费',null,split);await save(p);
  }
  await fit(p);await shot(p,'long-difference');
  const rows=await p.locator('.expense-row').allInnerTexts();
  assert.equal(rows[1]===rows[2],before);
  if(!before){
    // The row's accessible date contains 月 even when the guest 月 sat out.
    const hints=await p.locator('.expense-row .receipt-people').allInnerTexts();
    assert.equal(hints.length,3);
    assert(hints[1].includes('星')&&!hints[1].includes('月'));
    assert(hints[2].includes('月')&&!hints[2].includes('星'));
  }
  // Equally common names. The organizer paid for all three rooms but
  // stayed elsewhere. All three entries have the same viewer subtotal.
  for(const split of [[1,2,3,4],[1,2,3,5],[4,5,6,7]]){
    await expense(p,'400','代订',null,split);await save(p);
  }
  await fit(p);await shot(p,'tied-members');
  const tied=await p.locator('.expense-row .receipt-people').allInnerTexts();
  console.log('equally common names',tied.slice(0,3));
  if(BUILD_VERSION.version==='2.7.30')assert.equal(tied[1],tied[2]);
  else if(!before){
    assert.equal(tied[1],'其中有 月');assert.equal(tied[2],'其中有 冬');
    assert.match(tied[0],/^其中有 /);
    for(const hint of tied)assert(hint.split('、').length<=3);
  }
  for(const title of ['去程','返程','过路','过路']){
    await expense(p,'75',title,null,title==='返程'?[1,2,3,6]:[1,2,3,5]);await save(p);
  }
  for(let i=0;i<4;i++)assert.equal(await p.locator('.expense-row').nth(i).locator('.receipt-people').count(),0);
  await inspect(p);
  console.log(before?'REPRO same named charges and credits':'PASS lodging and refund row by accessible name, 12 people, same roster unaffected');
});
