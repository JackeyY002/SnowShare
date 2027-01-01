// Same-process input handling plus time to second animation frame. Separates
// page work from the cost of asking a browser driver to find all visible rows.
import {run,url,assert,device,click,ready,inspect} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
await run(async()=>{
  for (const n of [32,100,950]) {
    const sample=demoState().trips[0];
    sample.expenses=Array.from({length:n},(_,i)=>({...sample.expenses[0],id:'row'+i,title:i%2?'车位':'加油'}));
    const login='speed-'+n;await seedBooks(login,1,sample);
    const p=await device(login,390);await p.goto(url);await p.waitForSelector('.journey');await click(p,'.journey');
    await ready(p);await click(p,'#find-expenses');
    const results=await p.evaluate(async()=>{
      const input=document.querySelector('#expense-query'),rows=[...document.querySelectorAll('.expense-row')];
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const timings=[];
      for(let pass=0;pass<6;pass++){
        for(const [value,expected] of [['加',rows.length/2],['加油',rows.length/2],['加油 36',0],['加油 3600',rows.length/2],['',rows.length]]){
          await frame();
          input.value=value;const a=performance.now();
          input.dispatchEvent(new Event('input',{bubbles:true}));
          const b=performance.now();
          await frame();await frame();
          const c=performance.now();
          const shown=rows.filter(row=>!row.hidden).length;
          if(shown!==expected)throw Error('receipt count mismatch');
          timings.push([b-a,c-a]);
        }
      }
      return timings;
    });
    assert.equal(results.length,30);
    const report=index=>{
      const values=results.map(row=>row[index]).sort((a,b)=>a-b);
      return [values[14],values[28],values[29]].map(n=>+n.toFixed(1));
    };
    console.log('rows',n,'30 inputs. median p95 max handler ms',report(0),'second frame ms',report(1));
    await inspect(p);await p.context().close();
  }
});
