import {editExpense} from './cloud-fixture.mjs';
// A pair of $18 tickets look alike, but cover different friends. Re-entering
// by hand the next day cannot recover the original date/order and stable ID.
import {run,assert,url,click,action,device,modalClosed,ready,expense,save,bookId,latest,
  net,inspect,fit,shot,close} from './cloud-fixture.mjs';
import {randomUUID} from 'node:crypto';
import {allocate,demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.10';
const base=demoState().trips[0],members=base.members.slice(0,4).map((m,i)=>({...m,name:['安','博','晨','丁'][i]}));
const row=(id,person)=>({...base.expenses[0],amount:1800,payer:'p1',id,date:'2026-12-31',
  title:'支出',shares:allocate(1800,['p1',person]),note:''});
const first=row('first','p2'),second=row('second','p3'),rows=[first,second];
const undo='#restore-expense';
const remove=async(p,id='second')=>{
  await editExpense(p,'[data-edit-expense="'+id+'"]');await click(p,'[data-delete-expense]');await click(p,'#confirm-button');
};
await run(async()=>{
  for(const mode of ['two','other-add','lost','unsent','changed','background','navigate','discard','uncertain','payment','credit','personal','same-delete','other-pay']){
    const key='undo-'+mode;
    const paid=[{id:'pay',from:'p3',to:'p1',amount:900,date:'2027-01-01'}];
    const transfers=mode==='payment'?paid:[];
    const rebate={...second,id:'credit',kind:'refund',refundOf:'second',amount:300,mode:'custom',shares:{p1:150,p3:150}};
    const expenses=mode==='credit'?[...rows,rebate]:rows;
    const api=await seedBooks(key,1,{...base,members,expenses,transfers});
    const p=await device(key,320);
    await p.clock.setFixedTime(new Date('2027-01-01T16:30:00Z'));
    await p.goto(url);await p.waitForSelector('.journey');const id=await bookId(p);
    const path='books/'+id,read=async()=>(await api(path)).trip;
    await click(p,'.journey');
    if(mode==='personal'){await click(p,'[data-page=settlements]');await click(p,'[data-bill=p3]');}
    let writes=0;
    await p.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      writes++;
      if(mode==='unsent' && writes===2)return r.abort();
      if((mode==='same-delete' || mode==='other-pay') && writes===1){
        const old=await read(),updated=sharedData(old);
        if(mode==='same-delete')updated.expenses.pop();
        else updated.transfers.push({id:'another',from:'p2',to:'p4',date:'2027-01-01',amount:559});
        await api(path,'PUT',{trip:updated,revision:old.sync.revision,writeId:randomUUID()});
      }
      if((mode==='lost' && writes===2)||(mode==='uncertain' && writes===1)){
        assert((await r.fetch()).ok());return r.abort();
      }
      return r.fallback();
    });
    await remove(p,mode==='credit'?'credit':'second');
    if(mode==='uncertain'){await p.waitForSelector('#form-error.visible');await click(p,'#confirm-button');}
    await modalClosed(p);await ready(p);
    assert.deepEqual((await read()).expenses,expenses.slice(0,-1));assert.equal(writes,mode==='other-pay'?2:1);
    if(before){
      assert(!await p.isVisible(undo));await expense(p,'18','停车',null);await save(p);
      const fresh=await latest(p,id);const last=fresh.expenses.at(-1);
      assert.notEqual(last.id,second.id);assert.notEqual(last.date,second.date);
      await net(p,[2250,-1350,-450,-450]);
      console.log('BEFORE same total 3600 cents, new date',last.date,'new ID, wrong balances 2250 -1350 -450 -450');break;
    }
    if(['uncertain','same-delete','other-pay'].includes(mode)){
      assert(!await p.isVisible(undo));console.log('PASS no recovery on changed or uncertain deletion',mode);
      if(mode==='other-pay')assert.deepEqual((await read()).transfers.map(r=>r.amount),[559]);
    } else {
      await p.waitForSelector(undo);await fit(p);
      if(mode==='two'){
        await p.setViewportSize({width:320,height:440});await p.evaluate(()=>document.documentElement.style.fontSize='200%');
        await fit(p);await shot(p,'undo-large');await p.evaluate(()=>document.documentElement.style.fontSize='100%');
        await p.setViewportSize({width:320,height:844});
        await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await p.waitForFunction(()=>{
          const b=document.querySelector('.add-zone').getBoundingClientRect();
          return b.height>0 && b.bottom<=innerHeight+1 && b.top>0;
        });
        await shot(p,'undo-entry');
      }
      if(['background','navigate','discard'].includes(mode)){
        if(mode==='background')await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
        if(mode==='navigate'){await click(p,'[data-page=settlements]');await click(p,'[data-page=overview]');}
        if(mode==='discard'){await action(p,'add-expense');await close(p);await modalClosed(p);}
        assert(!await p.isVisible(undo));assert.equal(writes,1);console.log('PASS expired',mode);
      } else if(['other-add','changed'].includes(mode)){
        const deleted=await read(),updated=sharedData(deleted);
        if(mode==='other-add')updated.expenses.push({...second,title:'停车',id:'entered-by-friend'});else updated.name='另一端更新';
        await api(path,'PUT',{trip:updated,revision:deleted.sync.revision,writeId:randomUUID()});
        await click(p,undo);await p.waitForSelector(undo,{state:'hidden'});
        assert.deepEqual(sharedData(await read()),updated);assert(writes<=2);
        console.log('PASS no automatic recovery over new revision',mode);
      } else {
        await click(p,undo);
        if(mode==='lost'){
          // The server already committed. A normal foreground read can show
          // the restored ID before a person could retry it.
          await p.waitForSelector('.expense-row[data-edit-expense=second]');
        }
        if(mode==='unsent'){
          await p.waitForFunction(()=>/核对/.test(document.querySelector('#restore-expense')?.textContent));
          await click(p,undo);
        }
        await p.waitForSelector(undo,{state:'hidden'});assert.equal(writes,mode==='unsent'?3:2);
        const t=await latest(p,id);
        assert.deepEqual(t.expenses,expenses);assert.deepEqual(t.transfers,transfers);
        assert.equal(t.sync.revision,3);
        const expected=mode==='payment'?[900,-900,0,0]:mode==='credit'?[1650,-900,-750,0]:[1800,-900,-900,0];
        await net(p,expected);
        console.log('PASS restored original IDs, order, dates and all shares',mode,expected);
      }
    }
    await inspect(p);await p.context().close();
  }
});
