import {editExpense} from './cloud-fixture.mjs';
// Locate two identical amount-only expenses among real distractors from a
// large local ledger, edit by ID and verify the other one stayed unchanged.
import {run,url,assert,device,click,close,ready,save,fit,shot,inspect,latest,bookId} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
import {demoState,allocate,total} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {randomUUID} from 'node:crypto';
const before=BUILD_VERSION.version==='2.5.5';
const names=['安','博','晨','冬','玉','林','Lin Zhang','Mia','George','阿东','雪松','小满'];
const members=names.map((name,i)=>({name,id:'p'+(i+1)}));
const all=members.map(m=>m.id);
const sample=demoState().trips[0];
const make=(id,amount,payer,group=all,title='支出')=>({...sample.expenses[0],id,amount,
  shares:allocate(amount,group),title,payer:all[payer],note:''});
const riders=[1,2,3,4,5].map(i=>all[i]);
const first=make('one',1800,1,[...riders,all[10]]),second=make('two',1800,1,[...riders,all[11]]);
const others=[make('different',1800,2),make('extra',1801,1),make('ten-times',18000,1),make('portion',21600,1),
  {...make('credit',1800,1),kind:'refund'},make('named',2100,3,all,'双板 2027'),make('english',3200,6)];
const visible=p=>p.locator('.expense-row:visible').evaluateAll(lines=>lines.map(el=>el.dataset.editExpense));
const wake=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
await run(async()=>{
  for(const n of [8,32,100,950]){
    const records=Array.from({length:n},(_,i)=>({...make('entry'+i,301+i,1),date:i<n/3?'2026-12-28':'2026-12-29'}));
    if(n>=32){
      records.splice(0,others.length,...others);
      records[Math.floor(n/2)-1]=first;records[Math.floor(n/2)+1]=second;
    }
    const login='long-'+n;const use=await seedBooks(login,1,{...sample,members,expenses:records});
    const p=await device(login,390);p.setDefaultTimeout(20000);
    await p.goto(url);await p.waitForSelector('.journey');const id=await bookId(p);
    const start=performance.now();await click(p,'.journey');await p.waitForSelector('#expenses-region');
    const rows=p.locator('.expense-row');assert.equal(await rows.count(),n);await fit(p);
    if(n===8){
      assert(!await p.locator('#find-expenses').count());await inspect(p);await p.context().close();
      console.log('PASS 8 rows, no extra button');continue;
    }
    const originalTotals=await p.innerText('.totals');
    const target=p.locator('[data-edit-expense=one]');
    const position=await target.evaluate(el=>Math.round(el.getBoundingClientRect().top));
    console.log('rows',n,'open ms',Math.round(performance.now()-start),'first target top px',position);
    assert(position>844);
    await click(p,'[data-page=settlements]');await click(p,'.balance-row:nth-of-type(2)');
    assert.equal(await p.locator('#modal [data-edit-expense]').count(),n);
    await close(p);await click(p,'[data-page=overview]');
    if(before){await p.context().close();continue;}
    const toggle='#find-expenses',field='#expense-query';
    await click(p,toggle);assert.equal(await p.evaluate(()=>document.activeElement.id),'expense-query');
    const searchStart=performance.now();await p.fill(field,'博 18');
    assert.deepEqual(await visible(p),['two','one']);
    console.log('rows',n,'filter plus two matches ms',Math.round(performance.now()-searchStart));
    assert.match(await p.innerText('#expense-matches'),new RegExp('2.*'+n));
    assert.equal(await p.innerText('.totals'),originalTotals);assert.match(await target.innerText(),/雪松/);
    assert.match(await p.innerText('[data-edit-expense=two]'),/小满/);
    assert.equal(await p.locator('.day:visible').count(),1);
    assert(await target.evaluate(el=>el.getBoundingClientRect().bottom<innerHeight-68));
    await fit(p);
    if(n===32)await shot(p,'two-receipts');
    for(const [q,expect] of [['＄１８ 博',['two','one']],['博 18.01',['extra']],['博 退款 18',['credit']],['双板',['named']],['lin zhang',['english']],['晨 18',['different']],['找不到',[]]]){
      await p.fill(field,q);assert.deepEqual(await visible(p),expect,q);
    }
    assert.match(await p.innerText('#expense-matches'),/没有|未找到/);assert.equal(await p.locator('.day:visible').count(),0);
    await p.keyboard.press('Escape');assert(!await p.isVisible(field));assert.equal((await visible(p)).length,n);
    await click(p,toggle);await p.fill(field,'博 18');
    if(n===100){
      const current=(await use('books/'+id)).trip;
      await use('books/'+id,'PUT',{revision:current.sync.revision,writeId:randomUUID(),
        trip:{...sharedData(current),expenses:[...records,make('peer',1234,4,all,'加油')]}});
      await wake(p);await p.waitForFunction(()=>document.querySelectorAll('.expense-row').length===101);
      assert.equal(await p.inputValue(field),'博 18');assert.deepEqual(await visible(p),['two','one']);
      assert.equal(await p.evaluate(()=>document.activeElement.id),'expense-query');
    }
    if(n===32){
      await p.setViewportSize({width:320,height:480});await p.evaluate(()=>document.documentElement.style.fontSize='200%');
      await p.locator(field).blur();await p.locator(field).focus();await fit(p);await shot(p,'find-large');
      assert(await p.evaluate(()=>{
        const rect=document.querySelector('#expense-matches').getBoundingClientRect();
        const bar=document.querySelector('.add-zone').getBoundingClientRect();
        return rect.top>=0 && rect.bottom<=Math.min(innerHeight,bar.height?bar.top:innerHeight)+1;
      }),'find status must be visible above the dock');
      await p.evaluate(()=>document.documentElement.style.fontSize='100%');await p.setViewportSize({width:390,height:844});
    }
    await target.click();await editExpense(p);await p.fill('#expense-amount','18.77');await save(p);
    assert.deepEqual(await visible(p),['two']);assert.equal(await p.inputValue(field),'博 18');
    assert.match(await p.innerText('#toast'),/查找|搜索|匹配/);
    await click(p,toggle);assert(!await p.isVisible(field));assert.equal((await visible(p)).length,n+(n===100?1:0));
    const fresh=await latest(p,id);
    const changed=fresh.expenses.find(e=>e.id==='one');assert.equal(changed.amount,1877);
    assert.equal(changed.shares[all[10]],312);
    assert.deepEqual(fresh.expenses.find(e=>e.id==='two'),second);
    assert.equal(total(fresh),total({expenses:records})+77+(n===100?1234:0));
    await inspect(p);await p.context().close();
    console.log('PASS precise filter, unrelated redraw, preserved totals, changed one ID',n);
  }
});
