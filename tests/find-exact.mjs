import {editExpense} from './cloud-fixture.mjs';
// Receipt labels, formatted amounts and live filtering after deletion.
import {assert,run,device,url,click,ready,inspect,modalClosed,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {allocate,demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.0';
const sample=demoState().trips[0],members=sample.members.map((m,i)=>({...m,name:['安','Lin','Lin Zhang','雪','冬','南'][i]}));
const row=(id,payer,amount,title='支出')=>({...sample.expenses[0],id,payer:'p'+payer,title,amount,shares:allocate(amount,['p1','p2','p3']),note:''});
const rows=[row('short',2,1800,'Zhang'),row('full',3,1800),row('hotel',1,123456,'房费'),
  {...row('back',2,123456,'订房'),kind:'refund'},row('season',4,2100,'双板 2027'),
  row('decimal',5,1850),row('smaller',6,123),row('more',1,123400),
  ...Array.from({length:6},(_,i)=>row('snack'+i,1,100+i)),row('b1',4,1901),row('b2',4,1901)];
const selected=p=>p.locator('.expense-row:visible').evaluateAll(rows=>rows.map(r=>r.dataset.editExpense));
const field='#expense-query';
await run(async()=>{
  await seedBooks('finder',1,{...sample,members,expenses:rows});
  const p=await device('finder',320);
  await p.goto(url);await p.waitForSelector('.journey');await click(p,'.journey');
  await click(p,'#find-expenses');
  for(const [q,answer] of [['Lin Zhang 18',['full']],['LIN ZHANG',['full']],['Lin 18',['short']],['$1,234.56',['hotel']],
    ['-$1,234.56',['back']],['双板 2027',['season']],['18,50',['decimal']],['$1,234',['more']],['1,23',['smaller']],['1,2345.56',[]]]){
    await p.fill(field,q);const result=await selected(p);
    console.log(q,'found',result.join(',')||'none');
    if(!before)assert.deepEqual(result,answer);
  }
  await p.fill(field,'雪 19.01');assert.deepEqual(await selected(p),['b2','b1']);
  await editExpense(p,'[data-edit-expense=b2]');await click(p,'[data-delete-expense]');await click(p,'#confirm-button');
  await modalClosed(p);await ready(p);
  const active=await p.isVisible(field);
  console.log('16 to 15 rows, filter retained',active,'visible',(await selected(p)).length);
  if(!before){
    assert(active);assert.deepEqual(await selected(p),['b1']);
    assert.equal(await p.inputValue(field),'雪 19.01');
    await p.waitForFunction(()=>document.activeElement?.dataset.editExpense==='b1');
    await click(p,'#find-expenses');assert.equal((await selected(p)).length,15);
    assert(!await p.isVisible('#find-expenses'));assert(!await p.isVisible(field));
  }
  const large=await device('finder',320);await large.goto(url);await large.waitForSelector('.journey');await click(large,'.journey');
  await large.setViewportSize({width:320,height:440});await large.evaluate(()=>document.documentElement.style.fontSize='200%');
  await editExpense(large,'[data-edit-expense=hotel]');await click(large,'#record-refund');
  await large.fill('#expense-amount','120');await large.selectOption('#expense-payer','p3');
  await fit(large);await shot(large,'large-refund');
  const visible=await large.evaluate(()=>{
    const block=document.querySelector('.modal-body').getBoundingClientRect();
    const sel=document.querySelector('#expense-payer').getBoundingClientRect();
    return sel.top>=block.top-1 && sel.bottom<=block.bottom+1;
  });
  console.log('chosen recipient on screen',visible);if(!before)assert(visible);
  await inspect(p);await inspect(large);
});
