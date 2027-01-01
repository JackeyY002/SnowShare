import {editExpense} from './cloud-fixture.mjs';
// Edit the first of two connected merchant refunds. A later refund still
// has its own ID, actual amount, recipient and date.
import {execFileSync} from 'node:child_process';
import {assert,run,url,device,click,latest,bookId,fit,shot,modalClosed,net,inspect} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.18';
const base=demoState().trips[0],members=base.members.slice(0,4).map((m,i)=>({...m,name:['安','博','晨','丁'][i]}));
const shares=xs=>Object.fromEntries(xs.map((x,i)=>[members[i].id,x]));
const cost={...base.expenses[0],id:'room',amount:10002,payer:'p1',shares:shares([2501,2501,2500,2500])};
const first={...cost,id:'first',kind:'refund',refundOf:cost.id,mode:'custom',amount:1202,shares:shares([301,301,300,300])};
const next={...first,id:'second',payer:'p2',amount:1002,shares:shares([250,250,251,251])};
const prev='9d3057f9e2b5bb1545c96ea884091ef4883c5b61';
await run(async()=>{
  for(const mode of before?['edit','old-sync']:['edit','lost','retarget','old-entry','old-sync','old-amount','old-app','old-sync18']){
    const key='adjust-'+mode;
    const api=await seedBooks(key,1,{...base,members,expenses:[cost,first,next],transfers:[]});
    const p=await device(key,320);
    if(mode.startsWith('old-')){
      const name=mode==='old-entry'?'entry':mode==='old-app'?'app':'sync';
      const body=execFileSync('git',['show',(mode==='old-sync18'?'95cbf85bd323a04dfa1da0b466dbcbcf3465d604':prev)+':dist/'+name+'.js'],{encoding:'utf8'});
      await p.route('**/'+name+'.js',r=>r.fulfill({status:200,contentType:'text/javascript',body}));
    }
    await p.goto(url);await p.waitForSelector('.journey');const id=await bookId(p);await latest(p,id);
    let writes=0;
    await p.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      writes++;
      if(mode==='lost'&&writes===1){assert((await r.fetch()).ok());return r.abort();}
      return r.fallback();
    });
    await editExpense(p,'[data-edit-expense=first]',mode==='old-app');
    if(mode.startsWith('old-sync')){
      await click(p,'[data-delete-expense=first]');
      if(before){await click(p,'#confirm-button');await modalClosed(p);}
    }else {
      if(mode==='retarget')await p.selectOption('#expense-payer',{index:3});
      else {
        await p.fill('#expense-amount','0.01');await fit(p);
        if(mode==='edit')await shot(p,'edit-preview');
        if(!before&&!mode.startsWith('old-')){
          const effect=await p.innerText('#rounding-change');
          for(const term of ['尾分','安 +$9.01','博、丁 各−$3.00','晨 −$3.01'])assert(effect.includes(term));
          await p.fill('#expense-amount','12.02');assert.doesNotMatch(await p.innerText('#modal'),/尾分/);
          await p.fill('#expense-amount','0.01');
        }
      }
      await click(p,'.save-expense');
    }
    if(mode.startsWith('old-')&&!before){
      await p.waitForSelector('#form-error.visible');assert.match(await p.innerText('#form-error'),/刷新/);
      assert.equal(writes,0);assert.deepEqual((await api('books/'+id)).trip.expenses,[cost,first,next]);
      console.log('PASS',mode,'mixed script versions stopped, receipts unchanged');
    }else{
      if(mode==='lost'){await p.waitForSelector('#form-error.visible');await click(p,'.save-expense');}
      await modalClosed(p);assert.equal(writes,1);
      const result=await latest(p,id);assert.deepEqual(result.expenses[0],cost);assert.equal(result.transfers.length,0);
      const left=members.map(m=>result.expenses.slice(1).reduce((s,e)=>s-e.shares[m.id],cost.shares[m.id]));
      console.log(before?'BEFORE':'AFTER',mode,'net shares',left,'number of writes',writes);
      if(mode==='retarget'){
        assert.deepEqual(result.expenses,[cost,{...first,payer:'p3'},next]);
      }else if(before){
        assert.deepEqual(left,mode==='old-sync'?[2251,2251,2249,2249]:[2250,2251,2249,2249]);
      }else{
        const expected={...first,amount:1,shares:shares([1,0,0,0])};
        assert.deepEqual(result.expenses,[cost,expected,{...next,shares:shares([250,251,250,251])}]);
        assert.deepEqual(left,[2250,2250,2250,2249]);await net(p,[7751,-3252,-2250,-2249]);
      }
    }
    await inspect(p);await p.context().close();
  }
});
