// Exercise a real comparison at large text size and a live redraw between checks.
import {BUILD_VERSION} from '../dist/version.js';
import {run,url,assert,device,register,newBook,expense,save,click,action,close,ready,fit,shot,inspect,modalClosed,latest,bookId} from './cloud-fixture.mjs';
const before=BUILD_VERSION.version==='2.3.1';
const names='博、晨、冬、玉、林、小丁、Mia、George、阿东、雪松、小满';
const refresh=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const visiblyFocused=p=>p.evaluate(()=>{
  const node=document.activeElement;
  const b=node.getBoundingClientRect(), parent=document.querySelector('.modal-body').getBoundingClientRect();
  return {id:node.id,visible:b.top>=parent.top-2 && b.bottom<=parent.bottom+2};
});
await run(async()=>{
  const a=await device('focus-owner',390),b=await device('focus-friend',320);
  await a.goto(url);await register(a,'安');await newBook(a,'两车三张票',names);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  await b.goto(link);await register(b,'博');await b.locator('button[data-join]').first().click();
  await b.waitForSelector('#expenses-region');await ready(b);
  await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);await latest(a,id);
  const riders=[0,1,2,3,4,5];
  await expense(a,'18','停车',0,riders);
  await b.setViewportSize({width:320,height:440});
  await b.evaluate(()=>document.documentElement.style.fontSize='200%');
  await expense(b,'18','停车',0,riders);
  await b.locator('.participant').last().scrollIntoViewIfNeeded();
  assert(await b.locator('.modal-body').evaluate(el=>el.scrollTop>100));
  await fit(b);await shot(b,'before-compare');
  await save(a);await click(b,'.save-expense');
  await b.waitForSelector('#compare-existing');await fit(b);await shot(b,'large-comparison');
  await click(b,'.compare-rows button[data-action=close-modal]');
  await fit(b);await shot(b,'returned-focus');
  const focus=await visiblyFocused(b);
  console.log('320x440 200% on return',focus);
  assert.equal(focus.id,'expense-amount');
  if(!before)assert(focus.visible);
  assert.equal(await b.inputValue('#expense-amount'),'18');
  assert.equal(await b.locator('input[name=participant]:checked').count(),6);
  await click(b,'.save-expense');await click(b,'#compare-both');await modalClosed(b);
  const first=(await latest(a,id)).expenses;assert.equal(first.length,2);
  assert.notEqual(first[0].id,first[1].id);assert.deepEqual(first[0].shares,first[1].shares);
  for(const row of first)assert.equal(row.amount,1800);
  await latest(b,id);
  const checked=a.locator('.expense-row[data-reconciled]');
  let writes=0;
  await a.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    writes++;assert((await r.fetch()).ok());return r.abort();
  });
  await expense(a,'18','停车',0,riders);await click(a,'.save-expense');await a.waitForSelector('#form-error.visible');
  await save(a);await a.unroute('**/api/books/*');
  const third=await checked.getAttribute('data-edit-expense');
  assert(!first.some(row=>row.id===third));assert.equal(writes,1);
  await expense(b,'7.32','另付停车',1);await save(b);await refresh(a);
  await a.waitForFunction(()=>document.querySelectorAll('.expense-row').length===4);
  await shot(a,'marked-after-refresh');
  console.log('same ID marker count after unrelated addition',await checked.count());
  if(!before) {
    assert.equal(await checked.count(),1);
    assert.equal(await checked.getAttribute('data-edit-expense'),third);
  }
  await click(b,'[data-edit-expense="'+third+'"]');await b.fill('#expense-amount','21');await save(b);
  await refresh(a);await a.waitForFunction(()=>document.querySelectorAll('.expense-row')[1].innerText.includes('21.00'));
  assert.equal(await checked.count(),0);
  const actual=(await latest(a,id)).expenses;
  assert.deepEqual(actual.map(e=>e.amount),[1800,1800,2100,732]);
  assert.equal(actual[2].id,third);assert.deepEqual(actual.slice(0,2),first);
  await inspect(a);await inspect(b);
  console.log('PASS original two untouched, changed receipt loses mark, 6432 cents');
});
