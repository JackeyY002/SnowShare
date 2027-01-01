import {editExpense} from './cloud-fixture.mjs';
// Four synthetic clients in a group of twelve. Real-time option uses a
// fixed worker and the same phone actions as the short rehearsal.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,device,register,newBook,expense,save,action,close,click,
  modalClosed,net,ready,latest,payment,inspect,shot,fit} from './cloud-fixture.mjs';

const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || (minutes>=60 && minutes<=300)));
const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
const log=(...xs)=>console.log(new Date().toISOString(),elapsed(),...xs);
const worker=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const hash=worker();let stage=0;
setTimeout(()=>{console.error('deadline',stage);process.exit(2);},(minutes+6)*60000).unref();
async function at(n){
  assert.equal(stage+1,n);
  if(minutes)await delay(Math.max(0,minutes*60000*n/14-elapsed()));
  assert.equal(worker(),hash);stage=n;log('phase',stage);
}
const names=['安','博','晨','冬','玉','林','峻','米娅','乔','东','松','满'];
const all=names.map((_,i)=>i),empty=all.map(()=>0);
const hotel=[0,1,2,3,6,7,8,9],cars=[all.slice(0,6),all.slice(6)];
const events=[
  [7200,0,cars[0]],[9000,6,cars[1]],[108000,0,all.slice(0,9)],
  [6000,0,[0,1,2,3,4,9]],[6600,6,[5,6,7,8,10,11]],
  [96000,7,hotel],[12000,7,all],[-8000,6,hotel],
];
const originalNet=[940,-272,-272,-272,-152,-153,-120,804,-276,-155,-36,-36].map(n=>n*100);
const afterCredit=all.map(i=>i===6?-7000:hotel.includes(i)?1000:0);
const selected=p=>p.locator('input[name=participant]').evaluateAll(nodes=>nodes.flatMap((c,i)=>c.checked?[i]:[]));
async function join(p,link,i){
  await p.goto(link);await register(p,names[i]);
  await p.getByRole('button',{name:names[i],exact:true}).click();
  await p.waitForSelector('#expenses-region');await ready(p);
}
const fill=async(p,n)=>{
  const [cents,,roster]=events[n];
  await expense(p,String(cents/100),'停车',null,n===6?undefined:roster);
  assert.deepEqual(await selected(p),roster);
};
async function returnCar(p,index){
  const [amount,payer,changed]=events[index+3];
  await expense(p,String(amount/100),'停车',null);
  assert.deepEqual(await selected(p),all);
  await click(p,'#more-people');const opts=p.locator('[data-use-roster]');
  assert.equal(await opts.count(),3);await shot(p,'choices-'+index);
  await opts.nth(2).click();assert.deepEqual(await selected(p),cars[index]);
  for(const i of [5,9])await p.locator('.participant').nth(i).click();
  assert.deepEqual(await selected(p),changed);
  assert.equal(await p.inputValue('#expense-amount'),String(amount/100));
  assert.equal(await p.locator('#expense-payer').evaluate(e=>e.selectedIndex),payer);
  await fit(p);await shot(p,'swap-'+index);
}
async function settle(p){
  let count=0;
  while(await p.locator('[data-settle]').count()){
    assert(count++<12);await payment(p);await ready(p);
  }
  return count;
}
async function copyBill(p,member){
  await click(p,'[data-bill="'+member+'"]');await click(p,'#copy-bill');
  const summary=await p.evaluate(()=>navigator.clipboard.copy);
  assert(!/join=|https?:|@/.test(summary));await close(p);await modalClosed(p);
  return summary;
}
await run(async()=>{
  log('start',minutes,BUILD_VERSION.label,hash);
  const a=await device('trip-owner',390),g=await device('driver-two',320),h=await device('host',430),d=await device('arrival',390);
  const pages=[a,g,h,d];for(const p of pages)p.setDefaultTimeout(18000);
  await a.goto(url);await register(a,names[0]);await newBook(a,'两车换乘',names.slice(1).join('、'));
  await fill(a,0);await save(a);
  await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');
  const id=new URL(link).hash.slice(6).split('.')[0];await close(a);
  await join(g,link,6);await fill(g,1);
  const accepted=g.waitForResponse(r=>r.request().method()==='PUT' && r.ok()).then(()=>performance.now());
  const saving=save(g);const sent=await accepted;
  await a.waitForFunction(()=>document.querySelectorAll('.expense-row').length===2,null,{timeout:16000});
  log('first other car visible on original host page ms',Math.round(performance.now()-sent));await saving;
  const first=await latest(a,id);const people=first.members.map(m=>m.id);
  let originalRows=[],payments=[];
  const verify=(t,n)=>{
    assert.deepEqual(t.members.map(m=>m.name),names);assert.deepEqual(t.members.map(m=>m.id),people);
    assert.equal(t.expenses.length,n);assert.deepEqual(t.expenses.slice(0,originalRows.length),originalRows);
    assert.deepEqual(t.transfers.slice(0,payments.length),payments);
    assert.equal(new Set([...t.expenses,...t.transfers].map(e=>e.id)).size,n+t.transfers.length);
    const balance=empty.slice();let total=0;
    for(const [i,row] of t.expenses.entries()){
      const [cents,who,group]=events[i];total+=cents;
      assert.equal(row.amount,Math.abs(cents));assert.equal(row.payer,people[who]);
      if(cents>0){assert.equal(row.title,'停车');assert.equal(row.mode,'equal');}
      else {assert.equal(row.kind,'refund');assert.equal(row.refundOf,t.expenses[5].id);}
      const part=cents/group.length;assert(Number.isInteger(part));
      assert.deepEqual(row.shares,Object.fromEntries(group.map(j=>[people[j],Math.abs(part)])));
      balance[who]+=cents;for(const j of group)balance[j]-=part;
    }
    for(const x of t.transfers){
      const from=people.indexOf(x.from),to=people.indexOf(x.to);assert(from>=0 && to>=0 && from!==to);
      balance[from]+=x.amount;balance[to]-=x.amount;
    }
    assert.equal(balance.reduce((a,b)=>a+b),0);originalRows=t.expenses;payments=t.transfers;
    log('verified rows, total cents, transfers, revision',n,total,payments.length,t.sync.revision);
    return balance;
  };
  const checkAll=async(n,expected,participants=pages)=>{
    for(const [p,i] of [[a,0],[g,6],[h,7],[d,9]]){
      if(!participants.includes(p))continue;
      const t=await latest(p,id);assert.equal(t.me,people[i]);
      assert.deepEqual(verify(t,n),expected);
      const amount=await p.innerText('.totals span strong');
      assert.equal(amount,n===7?'$2,448.00':'$2,368.00');
      await net(p,expected);await inspect(p);await fit(p);
    }
  };
  verify(first,2);
  await at(1);
  await join(h,link,7);await latest(a,id);await fill(a,2);await save(a);verify(await latest(g,id),3);
  await at(2);
  await latest(a,id);await returnCar(a,0);await a.context().setOffline(true);
  await click(a,'.save-expense');await a.waitForSelector('#form-error.visible');
  assert.match(await a.innerText('#form-error'),/联网/);const offline=elapsed();
  await at(3);
  assert.deepEqual(await selected(a),events[3][2]);await a.context().setOffline(false);await save(a);
  log('offline list retained ms',elapsed()-offline);verify(await latest(g,id),4);
  await returnCar(g,1);await save(g);verify(await latest(h,id),5);
  await at(4);
  let attempts=0;
  await h.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    attempts++;assert((await r.fetch()).ok());return r.abort();
  });
  await fill(h,5);await click(h,'.save-expense');await h.waitForSelector('#form-error.visible');
  const lost=elapsed();verify(await latest(g,id),6);
  await at(5);
  await save(h);await h.unroute('**/api/books/*');assert.equal(attempts,1);
  log('lodging acknowledgement checked ms',elapsed()-lost,'PUT',attempts);
  verify(await latest(a,id),6);
  await at(6);
  await latest(h,id);await fill(h,6);await save(h);await checkAll(7,originalNet,[a,g,h]);
  await at(7);
  const before=originalRows;await join(d,link,9);await checkAll(7,originalNet);assert.deepEqual(originalRows,before);
  log('late claim, no new member or changed receipt',...originalNet);
  await at(8);
  const count=await settle(a);await checkAll(7,empty);
  const firstRound=payments;
  assert.equal(count,firstRound.length);assert.equal(payments.reduce((sum,t)=>sum+t.amount,0),174400);
  log('first settlement cleared via suggestions',count);
  await at(9);
  await latest(h,id);await editExpense(h,'[data-edit-expense="'+originalRows[5].id+'"]');await click(h,'#record-refund');
  await h.fill('#expense-amount','80');await h.selectOption('#expense-payer',{value:people[6]});await save(h);
  await checkAll(8,afterCredit);assert.deepEqual(payments,firstRound);await shot(g,'refund-plan');
  await at(10);
  const copy=await copyBill(d,people[9]);assert.match(copy,/退款/);assert.match(copy,/10\.00/);
  const absent=await copyBill(a,people[4]);assert(!absent.includes('退款'));
  const checkOwed=async()=>{
    const copy=await copyBill(g,people[6]);
    const settled=payments.slice(count).map(p=>people.indexOf(p.to));
    const expected=hotel.filter(i=>i!==6 && !settled.includes(i)).map(i=>names[6]+' 还需付给 '+names[i]+' $10.00');
    const lines=copy.split('\n');
    assert.deepEqual(lines.filter(row=>row.includes(' 还需付给 ')),expected);
    if(expected.length) {
      assert.equal(lines[2],'待结算');assert.deepEqual(lines.slice(3,3+expected.length),expected);
    } else {assert.equal(lines[1],'已结清');assert(!lines.includes('待结算'));}
    log('refund sheet remaining payments',expected.length);
  };
  await checkOwed();
  await click(a,'[data-settle]');const opened=elapsed();
  await at(11);
  await payment(g);await payment(g);const partial=await latest(h,id);verify(partial,8);
  assert.equal(payments.length,count+2);assert.deepEqual(payments.slice(0,count),firstRound);
  await checkOwed();
  await at(12);
  await click(a,'#confirm-button');await a.waitForSelector('#form-error.visible');
  assert.match(await a.innerText('#form-error'),/待付款已变化/);await close(a);
  const refused=await latest(a,id);assert.equal(refused.sync.revision,partial.sync.revision);
  assert.deepEqual(refused.transfers,partial.transfers);log('old suggestion refused after ms',elapsed()-opened);
  await at(13);
  assert.equal(await settle(g),5);await checkAll(8,empty);
  const refunds=payments.slice(count);
  assert.deepEqual(payments.slice(0,count),firstRound);assert.equal(refunds.length,7);
  assert(refunds.every(p=>p.from===people[6] && p.amount===1000));
  assert.deepEqual(refunds.map(p=>people.indexOf(p.to)).sort((a,b)=>a-b),[0,1,2,3,7,8,9]);
  await at(14);
  await checkAll(8,empty);for(const p of pages)assert.equal(await p.locator('[data-settle]').count(),0);
  await checkOwed();
  log('PASS',BUILD_VERSION.label,'12 members, 4 accounts, 244800 gross, 236800 net, both rounds zero',payments.length,hash);
});
