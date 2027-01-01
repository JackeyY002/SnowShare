import {editExpense} from './cloud-fixture.mjs';
// The date heading is outside each row. A list of button names should still
// distinguish two otherwise identical consecutive-day expenses.
import {run,assert,url,device,click,save,modalClosed,bookId,latest,fit,shot,inspect} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState,allocate} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.5';
const seed=demoState().trips[0];
const members=seed.members.slice(0,3).map((m,i)=>({...m,name:['安','博','晨'][i]}));
const base={...seed.expenses[0],payer:'p2',title:'支出',amount:1800,shares:allocate(1800,['p1','p2','p3']),note:''};
const rows=[...Array.from({length:14},(_,i)=>({...base,id:'other'+i,title:'餐费',payer:'p1'})),
  {...base,id:'first',date:'2026-12-31'},{...base,id:'second',date:'2027-01-01'}];
const secondDay=/2027(?:年|[.-])0?1(?:月|[.-])0?1/;
await run(async()=>{
  await seedBooks('reader',1,{...seed,members,expenses:rows});const p=await device('reader',390);
  await p.goto(url);await p.waitForSelector('.journey');const id=await bookId(p);await click(p,'.journey');
  await click(p,'#find-expenses');await p.fill('#expense-query','博 18');
  const found=p.locator('.expense-row:visible');assert.equal(await found.count(),2);
  const names=await Promise.all([0,1].map(i=>found.nth(i).ariaSnapshot()));
  console.log('role snapshots',names.map(name=>name.split('\n')[0]));
  if(process.env.SNOWSHARE_BROWSER!=='webkit'){
    const contact=await p.context().newCDPSession(p);
    const {nodes}=await contact.send('Accessibility.getFullAXTree');
    const ax=nodes.filter(n=>n.role?.value==='button' && n.name?.value.includes('由博支付')).map(n=>n.name.value);
    console.log('Chrome AX',ax);assert.equal(ax.length,2);
    if(!before){assert.notEqual(ax[0],ax[1]);assert(ax.some(label=>secondDay.test(label)));}
  }
  const byDate=p.getByRole('button',{name:secondDay});
  console.log('identifiable from role and date',await byDate.count());
  if(before)assert.equal(names[0],names[1]);
  else {
    assert.notEqual(names[0],names[1]);assert.equal(await byDate.count(),1);
    assert.equal(await byDate.getAttribute('data-edit-expense'),'second');
  }
  if(before)await found.first().focus();
  else {
    const tab=process.env.SNOWSHARE_BROWSER==='webkit'?'Alt+Tab':'Tab';
    await p.keyboard.press(tab);
    const firstFocus=await p.evaluate(()=>document.activeElement.dataset.bill);
    console.log('First Tab from search reaches personal bill',firstFocus);
    assert.equal(firstFocus,'p1');
    await p.keyboard.press(tab);
    const focused=await p.evaluate(()=>document.activeElement.dataset.editExpense);
    console.log('Tab from filtered search reaches',focused);
    assert.equal(focused,'second');
    assert(await byDate.evaluate(button=>button===document.activeElement));
    await p.keyboard.press('Shift+'+tab);await p.keyboard.press('Shift+'+tab);
    assert.equal(await p.evaluate(()=>document.activeElement.id),'expense-query');
    await p.keyboard.press('Enter');
    const enter=await p.evaluate(()=>document.activeElement.dataset.editExpense);
    console.log('Search Enter goes to first result',enter);
    assert.equal(enter,'second');assert(!await p.isVisible('#modal'));
  }
  await p.keyboard.press('Enter');await editExpense(p);await p.waitForSelector('#expense-amount');
  const heading=await p.innerText('#modal .modal-head');console.log('editor shows date',secondDay.test(heading));
  if(before){assert(!secondDay.test(heading));return;}
  assert(secondDay.test(heading));
  assert.equal(await p.locator('[data-delete-expense]').getAttribute('data-delete-expense'),'second');
  await p.setViewportSize({width:320,height:440});await p.evaluate(()=>document.documentElement.style.fontSize='200%');
  await fit(p);await shot(p,'day-caption');
  assert(await p.evaluate(()=>{
    const heading=document.querySelector('.modal-head p');
    return heading.scrollWidth<=heading.clientWidth+1 && heading.scrollHeight<=heading.clientHeight+1;
  }));
  await p.evaluate(()=>document.documentElement.style.fontSize='100%');await p.setViewportSize({width:390,height:844});
  await p.fill('#expense-title','停车');await save(p);
  const t=await latest(p,id);assert.deepEqual(t.expenses,rows.map(e=>e.id==='second'?{...e,title:'停车'}:e));
  await editExpense(p,'[data-edit-expense=second]');await click(p,'#record-refund');
  assert(secondDay.test(await p.innerText('.modal-head')));
  await p.keyboard.press('Escape');await modalClosed(p);
  await click(p,'[data-page=settlements]');await click(p,'[data-bill=p3]');
  assert.equal(await p.getByRole('button',{name:secondDay}).count(),1);
  await inspect(p);console.log('PASS only the second receipt was edited and dates remained unchanged');
});
