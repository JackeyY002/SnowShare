// Measure returning to an already loaded ledger. The tied roster workload
// intentionally repeats the same three reservations far more than a real trip.
import {assert,run,url,device,click,inspect,fit} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {allocate,demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const base=demoState().trips[0];
const members=['领队','安','博','晨','冬','月','星','雪','峰','云','林','松'].map((name,i)=>({id:'p'+(i+1),name}));
const sets=[[1,2,3,4],[1,2,3,5],[4,5,6,7]].map(row=>row.map(i=>members[i].id));
await run(async()=>{
  for(const n of [30,900])for(const tied of [false,true]){
    const name='lists'+n+tied;
    const expenses=Array.from({length:n},(_,i)=>{
      const amount=40000+(tied?0:i);
      return {...base.expenses[0],id:'rent'+i,title:'房费',amount,
        shares:allocate(amount,sets[i%3]),note:''};
    });
    await seedBooks(name,1,{...base,members,expenses});
    const p=await device(name,390);await p.goto(url);await click(p,'.journey');
    await p.waitForSelector('.expense-row');await fit(p);
    const metrics=await p.evaluate(async()=>{
      const calls=[],frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      for(let i=0;i<21;i++){
        document.querySelector('[data-page=settlements]').click();await frame();await frame();
        const start=performance.now();document.querySelector('[data-page=overview]').click();
        const end=performance.now();await frame();await frame();
        if(i)calls.push([end-start,performance.now()-start]);
      }
      return calls;
    });
    assert.equal(await p.locator('.expense-row').count(),n);
    const labels=p.locator('.expense-row .receipt-people');
    assert.equal(await labels.count(),tied?n:0);
    if(tied){
      const names=await labels.allInnerTexts();
      assert.equal(names.filter(s=>s==='其中有 冬').length,n/3);
      assert.equal(names.filter(s=>s==='其中有 月').length,n/3);
    }
    const stats=i=>{
      const out=metrics.map(sample=>sample[i]).sort((a,b)=>a-b);
      return [out[9],out[18],out[19]].map(value=>+value.toFixed(1));
    };
    console.log(BUILD_VERSION.label,n,tied?'identical price, 3 rosters':'different prices',
      '20 returns median p95 max (ms) handler',stats(0),'frame 2',stats(1));
    await inspect(p);await p.context().close();
  }
});
