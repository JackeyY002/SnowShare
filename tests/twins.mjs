import {editExpense} from './cloud-fixture.mjs';
// Same date, title, amount and payer. Only record identity is stable on retry.
import {BUILD_VERSION} from '../dist/version.js';
import {run,assert,device,url,register,newBook,expense,save,net,click,action,bookId,latest,
  close,inspect,fit,shot,modalClosed} from './cloud-fixture.mjs';
const before=BUILD_VERSION.version==='2.2.3';
const confirmNavigation=p=>p.evaluate(()=>{
  const event=new Event('beforeunload',{cancelable:true});
  window.dispatchEvent(event);
  return event.defaultPrevented;
});
await run(async()=>{
  {
    const p=await device('personal-edit',390);
    await p.goto(url);await register(p,'安');await newBook(p,'从个人账单编辑','博');
    await expense(p,'18','停车',null);await save(p);
    const original=await p.getAttribute('[data-edit-expense]','data-edit-expense');
    await net(p,[900,-900]);await click(p,'[data-bill]');await editExpense(p,'#modal [data-edit-expense]');
    await p.fill('#expense-amount','24');let calls=0;
    await p.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      calls++;assert((await r.fetch()).ok());return r.abort();
    });
    await click(p,'.save-expense');await p.waitForSelector('#form-error.visible');
    await save(p);assert.equal(calls,1);await p.unroute('**/api/books/*');
    const missing=/不存在/.test(await p.innerText('#toast'));
    console.log('personal bill editing reported missing despite successful save',missing);
    await shot(p,'edit-via-bill');
    assert.equal(missing,BUILD_VERSION.version==='2.2.4');
    if(!missing){
      assert.equal(await p.getAttribute('[data-reconciled]','data-edit-expense'),original);
      assert.match(await p.innerText('[data-reconciled]'),/24\.00/);
    }
    await p.reload();await p.waitForSelector('.journey');const id=await bookId(p);
    const t=await latest(p,id);assert.deepEqual(t.expenses.map(e=>[e.id,e.amount]),[[original,2400]]);
    await net(p,[1200,-1200]);await inspect(p);await p.context().close();
    console.log('PASS original ID from personal bill, one charge 2400 cents, one PUT');
  }
  for(const mode of ['edit-original','delete-original','delete-pending']){
    const a=await device('a-'+mode,390),b=await device('b-'+mode,320);
    await a.goto(url);await register(a,'安');await newBook(a,'同日两张停车费','博、晨');
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link');await close(a);
    await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');
    await a.reload();await a.waitForSelector('.journey');
    const id=await bookId(a);await latest(a,id);
    await expense(a,'18','停车',null,[0,1]);await save(a);
    const original=(await latest(b,id)).expenses[0];
    let puts=0,second;
    await a.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      puts++;second=r.request().postDataJSON().trip.expenses.at(-1);
      assert((await r.fetch()).ok());return r.abort();
    });
    await expense(a,'18','停车',null,mode==='edit-original'?[0,2]:[0,1]);await click(a,'.save-expense');
    await a.waitForSelector('#form-error.visible');
    assert.notEqual(original.id,second.id);
    assert.equal(original.title,'停车');assert.equal(second.title,'停车');
    const both=await latest(b,id);
    assert.deepEqual(both.expenses,[original,second]);
    assert.equal(both.expenses.reduce((s,e)=>s+e.amount,0),3600);
    const [leader,peer,third]=both.members.map(m=>m.id);
    assert.deepEqual(original.shares,{[leader]:900,[peer]:900});
    assert.deepEqual(second.shares,{[leader]:900,[mode==='edit-original'?third:peer]:900});
    const rows=await b.locator('.expense-row').allInnerTexts();
    if(mode==='edit-original'){
      await shot(b,'two-cars');
      console.log('payer and split',rows.length,'participant names visible',rows.some(s=>s.includes('晨')));
      if(!before)assert(rows.some(s=>s.includes('晨')));
    }
    await editExpense(b,'[data-edit-expense="'+(mode==='delete-pending'?second:original).id+'"]');
    if(mode==='edit-original'){
      await b.locator('.participant').nth(1).click();await b.locator('.participant').nth(2).click();
      assert(await confirmNavigation(b));
      await click(b,'[data-delete-expense]');
      assert.equal(await confirmNavigation(b),!before);
      await click(b,'.modal-foot [data-action=close-modal]');
      assert(await confirmNavigation(b));
      await save(b);assert(!(await confirmNavigation(b)));
    }else{
      await click(b,'[data-delete-expense]');await click(b,'#confirm-button');await modalClosed(b);
      assert(!(await confirmNavigation(b)));
    }
    await save(a);assert.equal(puts,1);
    await a.unroute('**/api/books/*');
    const checked=a.locator('.expense-row[data-reconciled]');
    await fit(a);await shot(a,'same-'+mode);
    if(mode==='delete-pending'){
      assert.equal(await checked.count(),0);
      if(!before)assert.match(await a.innerText('#toast'),/已删除|不存在/);
    }else{
      assert.equal(await checked.count(),before?0:1);
      if(!before)assert.equal(await checked.getAttribute('data-edit-expense'),second.id);
    }
    for(const p of [a,b]){
      const t=await latest(p,id);
      if(mode==='edit-original'){
        assert.deepEqual(t.expenses,[{...original,shares:second.shares},second]);
        await net(p,[1800,0,-1800]);
      }else{
        assert.deepEqual(t.expenses,[mode==='delete-original'?second:original]);
        await net(p,[900,-900,0]);
      }
      await inspect(p);
    }
    console.log('PASS',mode,puts,'PUT, never recreated deleted ID');
    await a.context().close();await b.context().close();
  }
});
