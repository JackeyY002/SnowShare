// Three registered accounts share one synthetic 12-person book. Every round
// cycles all clients through disconnection, retry, repayment, undo and reload.
import {assert,run,url,device,register,newBook,action,close,click,ready,expense,save,
  net,latest,bookId,inspect,modalClosed} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';

const rounds=Number(process.argv[2]||12);
assert(Number.isInteger(rounds)&&rounds>=3&&rounds<=100);
const roster=['安','晨','林','冬','雨','博','小温','Clara','树','Lily','Noah','小川'];
const ledger=new Map(),cold=[],receipts=[],attempt=[];
let offline=0,rebase=0,errors=0,round=0,leg=0;
const expectedNet=()=>Array(12).fill(0);
const started=performance.now();
const elapsed=()=>Math.round(performance.now()-started);
function stats(values){
  const sorted=[...values].sort((a,b)=>a-b);
  return {n:sorted.length,p50:sorted[Math.floor(sorted.length*0.5)],p95:sorted[Math.floor(sorted.length*0.95)],max:sorted.at(-1)};
}
function verify(t,viewer){
  assert.equal(t.members[viewer].id,t.me);
  assert.deepEqual(t.members.map(m=>m.name),roster);
  assert.equal(t.expenses.length,ledger.size);
  assert.equal(t.transfers.length,0);
  assert.equal(t.currency,'USD');
  assert.equal(new Set(t.expenses.map(e=>e.id)).size,ledger.size);
  assert.equal(new Set(t.expenses.map(e=>e.title)).size,ledger.size);
  const nets=expectedNet();
  for(const row of t.expenses){
    const expected=ledger.get(row.title);
    assert(expected);
    const {cents,payer,split}=expected;
    expected.id??=row.id;assert.equal(row.id,expected.id);
    assert.equal(row.amount,cents);assert.equal(row.payer,t.members[payer].id);
    nets[payer]+=cents;
    const shares=Object.fromEntries(split.map((index,i)=>{
      const value=Math.floor(cents/split.length)+(i<cents%split.length?1:0);
      nets[index]-=value;
      return [t.members[index].id,value];
    }));
    assert.deepEqual(row.shares,shares);
  }
  assert.equal(nets.reduce((a,b)=>a+b,0),0);
  return nets;
}
await run(async()=>{
  const pages=[];
  try {
    console.log('START',BUILD_VERSION.label,rounds,'rounds');
    for(let i=0;i<3;i++){
      const p=await device('endurance'+i,[320,390,1280][i]);pages.push(p);
      p.on('response',r=>{
        if (r.request().method()!=='PUT')return;
        if (r.status()===409){rebase++;return;}
        if (!r.ok()){errors++;return;}
        attempt.push((async()=>{await r.finished();receipts.push(Math.round(r.request().timing().responseEnd));})());
      });
    }
    const [owner]=pages;
    await owner.goto(url);await register(owner,roster[0]);await newBook(owner,'十二人三端',roster.slice(1).join('、'));
    await action(owner,'share');await click(owner,'#start-share');
    const link=await owner.inputValue('#invite-link');await close(owner);
    for(let i=1;i<3;i++){
      const p=pages[i];await p.goto(link);await register(p,roster[i]);
      await p.getByRole('button',{name:roster[i],exact:true}).click();
      await p.waitForSelector('#expenses-region');await ready(p);
    }
    await owner.reload();await owner.waitForSelector('.journey');
    const id=await bookId(owner);
    async function check(p,i){
      const t=await latest(p,id);
      const values=verify(t,i);
      await net(p,values);await inspect(p);
      return JSON.stringify([t.expenses,t.transfers,t.sync.revision]);
    }
    async function reloadAll(){
      const results=await Promise.all(pages.map(check));
      assert.equal(new Set(results).size,1);
    }
    async function startFromList(p){
      const before=performance.now();await p.goto(url);await p.waitForSelector('#journeys .journey');await ready(p);
      cold.push(Math.round(performance.now()-before));await click(p,'[data-trip="'+id+'"]');
    }
    await Promise.all(pages.map(startFromList));await reloadAll();
    for(round=1;round<=rounds;round++) {
      for(leg=0;leg<3;leg++) {
        const p=pages[leg],b=pages[(leg+1)%3],third=pages[(leg+2)%3];
        const add=async (target,type,payer,split,cents)=>{
          const title=type+'-'+round+'-'+leg;
          await expense(target,(cents/100).toFixed(2),title,payer,split);
          ledger.set(title,{payer,split,cents});
        };
        await p.context().setOffline(true);
        const car=Array.from({length:12},(_,i)=>i).filter(i=>(i+round+leg)%3===0);
        await add(p,'拼车',(round+leg)%12,car,2011+leg*100+round);
        await click(p,'.save-expense');await p.waitForSelector('#form-error.visible');
        assert.match(await p.innerText('#form-error'),/还没保存/);await inspect(p);offline++;
        await add(b,'住宿',(round+leg+5)%12,roster.map((_,i)=>i),30001+round);
        await save(b);await p.context().setOffline(false);await save(p);
        const t=await latest(third,id);
        await net(third,verify(t,(leg+2)%3));
        await click(third,'[data-settle]');await third.fill('#transfer-amount','0.01');
        await click(third,'#confirm-button');await modalClosed(third);
        const paid=await latest(third,id);assert.equal(paid.transfers.length,1);
        assert.equal(paid.transfers[0].amount,1);
        await click(third,'[data-page=settlements]');await click(third,'[data-undo-transfer]');
        await click(third,'#confirm-button');await modalClosed(third);
        await reloadAll();
      }
      await Promise.all(pages.map(startFromList));
      console.log('ROUND',round,'expenses',ledger.size,'elapsedMs',elapsed());
      if(elapsed()>5350000) break;
    }
    await Promise.all(attempt);
    assert.equal(errors,0);
    assert.equal(receipts.length,offline*4);
    assert.equal(ledger.size,offline*2);
    console.log('END',JSON.stringify({durationMs:elapsed(),rounds:offline/3,offline,rebase,errors,expenses:ledger.size,
      listMs:stats(cold),acceptedPutMs:stats(receipts)}));
  }catch(e){
    console.error('first failure',round,leg,'elapsedMs',elapsed());throw e;
  }
});
