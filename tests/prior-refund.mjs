import {editExpense} from './cloud-fixture.mjs';
// An old backup can already include a merchant credit without the original
// receipt's ID. Never silently add an identical credit or change that old row.
import {randomUUID} from 'node:crypto';
import {run,assert,url,device,click,save,close,ready,net,modalClosed,fit,shot,bookId,inspect} from './cloud-fixture.mjs';
import {demoState,total,balances} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.3',demo=demoState().trips[0];
const members=demo.members.slice(0,4).map((m,i)=>({...m,name:['安','博','晨','丁'][i]}));
const source={...demo.expenses[0],id:'stay',title:'房费',amount:30000,shares:{p1:10000,p2:10000,p3:10000}};
const old={...source,id:'old',kind:'refund',date:'2026-12-31',amount:6000,shares:{p2:2000,p1:2000,p3:2000},payer:'p2'};
const transfers=['p2','p3'].map((from,i)=>({id:'repay'+i,from,to:'p1',amount:10000,date:source.date}));
const initial=[2000,-4000,2000,0],doubled=[4000,-8000,4000,0];
const nets=t=>Object.values(balances(t)).map(v=>v.net);
const start=async(p,amount='60',recipient='p2')=>{
  await editExpense(p,'[data-edit-expense=stay]');await click(p,'#record-refund');
  await p.fill('#expense-amount',amount);await p.selectOption('#expense-payer',recipient);
  await click(p,'.save-expense');
};
await run(async()=>{
  const oddBefore=BUILD_VERSION.version==='2.6.4';
  const overlap=['penny','penny-again','penny-old','penny-order'];
  for(const scenario of oddBefore?['penny']:['same','different','other','remove','amend','lost','linked','partial','namesake',...overlap]){
    const penny=overlap.includes(scenario);
    const login='legacy-'+scenario;
    const prior=scenario==='penny-order'?{...old,amount:6001,shares:{p2:2001,p1:2000,p3:2000}}:
      penny?{...old,amount:6001,mode:'custom',shares:{p1:2001,p2:2000,p3:2000},
      ...(scenario==='penny-old'?{}:{refundOf:source.id})}:scenario==='linked'?{...old,refundOf:'stay',mode:'custom'}:scenario==='namesake'?
      {...old,shares:{p1:2000,p2:2000,p4:2000}}:old;
    const use=await seedBooks(login,1,{...demo,members,expenses:[source,prior],transfers});
    const p=await device(login,360);await p.goto(url);await p.waitForSelector('.journey');
    const id=await bookId(p),path='books/'+id,read=async()=>(await use(path)).trip;await click(p,'.journey');
    assert.equal(total(await read()),penny?23999:24000);
    const oneCredit=scenario==='penny-order'?[2000,-4000,2000,0]:[2001,-4001,2000,0];
    if(scenario!=='namesake')assert.deepEqual(nets(await read()),penny?oneCredit:initial);
    let puts=0;
    await p.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      puts++;
      if(scenario==='lost' && puts===1){assert((await r.fetch()).ok());return r.abort();}
      return r.fallback();
    });
    await start(p,scenario==='partial'||penny?'60.01':'60',scenario==='other'?'p4':'p2');
    if(oddBefore){
      await modalClosed(p);const t=await read();assert.equal(total(t),17998);
      assert.deepEqual(nets(t),[4001,-8001,4000,0]);
      console.log('BEFORE matching linked cents skipped comparison',total(t),nets(t),'count',puts);break;
    }
    if(before){
      await modalClosed(p);
      const t=await read();assert.deepEqual(nets(t),doubled);assert.equal(total(t),18000);
      console.log('BEFORE identical legacy refund silently posted twice',total(t),nets(t),'writes',puts);break;
    }
    if(['partial','namesake','other'].includes(scenario)){
      await modalClosed(p);assert.equal(puts,1);assert.equal(total(await read()),scenario==='partial'?17999:18000);
      console.log('PASS nonmatching',scenario);await inspect(p);await p.context().close();continue;
    }
    await p.waitForSelector('#compare-existing');assert.equal(puts,0);
    assert((await p.innerText('#modal')).includes(old.date));assert((await p.innerText('#modal')).includes('博'));
    await fit(p);
    if(scenario==='same'){
      await shot(p,'prior-credit');
      await close(p);assert.equal(await p.inputValue('#expense-amount'),'60');assert.equal(await p.inputValue('#expense-payer'),'p2');
      await click(p,'.save-expense');await p.waitForSelector('#compare-existing');
    }
    if(scenario==='remove'||scenario==='amend'){
      const remote=await read(),next=sharedData(remote);
      if(scenario==='remove')next.expenses.pop();else next.expenses[1].title='另一天';
      await use(path,'PUT',{trip:next,revision:remote.sync.revision,writeId:randomUUID()});
      await click(p,scenario==='remove'?'#compare-existing':'#compare-both');
      await p.waitForSelector('#form-error.visible');assert.deepEqual(sharedData(await read()),next);
      assert.equal(await p.inputValue('#expense-amount'),'60');
      console.log('PASS stale selection',scenario);await inspect(p);await p.context().close();continue;
    }
    const both=['different','lost','penny-again'].includes(scenario);
    await click(p,both?'#compare-both':'#compare-existing');
    if(scenario==='lost'){await p.waitForSelector('#form-error.visible');await save(p);}
    await modalClosed(p);await ready(p);
    const t=await read();
    assert.equal(puts,both?1:0);assert.equal(t.expenses.length,both?3:2);
    assert.deepEqual(t.expenses.slice(0,2),[source,prior]);assert.deepEqual(t.transfers,transfers);
    if(both){assert.equal(t.expenses[2].refundOf,source.id);assert.equal(t.expenses[2].payer,'p2');}
    if(penny){
      assert.equal(total(t),both?17998:23999);await net(p,both?[4001,-8001,4000,0]:oneCredit);
      if(both)assert.deepEqual(t.expenses[2].shares,{p1:2000,p2:2001,p3:2000});
    }else{assert.equal(total(t),both?18000:24000);await net(p,both?doubled:initial);}
    await inspect(p);await p.context().close();
    console.log('PASS',scenario,total(t),nets(t),'writes',puts);
  }
});
