import {editExpense} from './cloud-fixture.mjs';
// The recipient goes through a chat before signing in. Wait in real time and
// make sure the original host has the exact new revision before adding for them.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {assert,run,url,device,register,newBook,expense,save,action,click,close,latest,
  ready,modalClosed,net,inspect,fit,shot,payment} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.9';
const full=process.argv[2]!==undefined;
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]||0);
assert(Number.isInteger(minutes) && (minutes===0 || (minutes>=60 && minutes<=300)));
const fingerprint=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const digest=fingerprint();
let phase=0;
setTimeout(()=>{console.error('FAIL deadline',phase);process.exit(2);},(minutes+5)*60000).unref();
await run(async()=>{
  const a=await device('leader',320),b=await device('payer',390);
  await a.goto(url);await register(a,'安');await newBook(a,'停车','博、晨、丁');
  await action(a,'share');await click(a,'#start-share');const invite=await a.inputValue('#invite-link');
  const id=new URL(invite).hash.slice(6).split('.')[0];
  await close(a);const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
  const log=(...items)=>console.log(new Date().toISOString(),elapsed(),...items);
  const at=async n=>{
    assert.equal(phase+1,n);phase=n;
    if(minutes)await delay(Math.max(0,minutes*60000*n/11-elapsed()));
    assert.equal(fingerprint(),digest);log('phase',phase);
  };
  log('start',minutes,BUILD_VERSION.label,digest);
  const polls=[],reads=[];let puts=0;
  a.on('request',r=>{
    if(r.method()==='GET' && r.url()===url+'api/books')polls.push(elapsed());
    if(r.method()==='PUT')puts++;
  });
  a.on('response',async r=>{
    if(r.request().method()==='GET' && r.url()===url+'api/books/'+id && r.ok()) {
      const {trip}=await r.json();reads.push(trip);
    }
  });
  await click(a,'[data-page=settlements]');
  if(full)await at(1);else await delay(Math.max(0,40000-elapsed()));
  const waiting=elapsed();
  await b.goto(invite);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await expense(b,'18.01','停车',null);
  const arrival=b.waitForResponse(r=>r.request().method()==='PUT' && r.ok()).then(elapsed);
  await save(b);const accepted=await arrival;
  await a.waitForFunction(()=>document.querySelector('.settlement-summary strong')?.textContent.includes('$4.51'),undefined,{timeout:17000});
  const latency=elapsed()-accepted;await ready(a);
  const source=await latest(b,id);const ticket=source.expenses[0];assert.equal(source.expenses.length,1);
  assert.equal(reads.at(-1).sync.revision,source.sync.revision);
  assert.deepEqual(reads.at(-1).expenses,[ticket]);assert.equal(ticket.payer,source.me);
  assert.equal(await a.locator('.expense-row').count(),0);
  assert.equal(await a.getAttribute('[data-page=settlements]','aria-pressed'),'true');
  console.log('invite delay ms',waiting,'PUT ms',accepted,'host received ms',latency,'directory',polls.length,polls.slice(-8).join(','),'revision',source.sync.revision);
  assert(full||waiting>=39999);await shot(a,'balance-only');
  await expense(a,'18.01','停车',1);await click(a,'.save-expense');
  if(!before){
    await a.waitForSelector('#compare-existing');assert.equal(puts,0);
    await fit(a);await shot(a,'proxy-decision');await click(a,'#compare-existing');
  }
  await modalClosed(a);assert.equal(puts,before?1:0);
  const count=before?2:1;
  for(const p of [a,b]){
    const t=await latest(p,id);
    assert.equal(t.expenses.length,count);assert.deepEqual(t.expenses[0],ticket);
    for(const e of t.expenses) {
      assert.equal(e.amount,1801);assert.equal(e.payer,ticket.payer);
      assert.deepEqual(e.shares,ticket.shares);assert.equal(e.title,'停车');
    }
    await net(p,[-451,1351,-450,-450].map(n=>n*count));await inspect(p);
  }
  log(BUILD_VERSION.label,'host PUT',puts,'total cents',count*1801,'original retained');
  if(!full)return;

  const people=source.members.map(m=>m.id),zero=[0,0,0,0];
  const expected=[[0,1,902],[2,1,900],[3,1,900],[3,0,451],[3,1,450],[3,2,450]];
  const owed=[-902,2702,-900,-900],afterRefund=[451,450,450,-1351];
  await at(2);
  await expense(b,'18.01','停车',null);await save(b);
  const pair=(await latest(b,id)).expenses;
  assert.equal(pair.length,2);assert.deepEqual(pair[0],ticket);
  assert.notEqual(pair[1].id,ticket.id);assert.deepEqual(pair[1].shares,ticket.shares);
  log('two real identical tickets, no proxy prompt for payer');
  await at(3);
  if(!minutes)await a.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await a.waitForFunction(()=>document.querySelector('.settlement-summary strong')?.textContent.includes('$9.02'));
  await expense(a,'18.01','停车',1);await click(a,'.save-expense');await a.waitForSelector('#compare-both');
  assert.match(await a.innerText('.compare-rows'),/已有 2 笔/);assert.equal(puts,0);
  const decision=elapsed();
  await at(4);
  await editExpense(b,'[data-edit-expense="'+ticket.id+'"]');await b.fill('#expense-title','去程停车');await save(b);
  const changed=await latest(b,id);
  assert.deepEqual(changed.expenses,[{...ticket,title:'去程停车'},pair[1]]);
  await at(5);
  // The last matching row is unchanged, but the earlier one was edited.
  await click(a,'#compare-both');await a.waitForSelector('#form-error.visible');
  assert.match(await a.innerText('#form-error'),/变化|重新核对/);
  assert.equal(await a.inputValue('#expense-amount'),'18.01');
  assert.equal((await latest(b,id)).sync.revision,changed.sync.revision);
  log('earlier matched row changed, no third write accepted after ms',elapsed()-decision);
  await shot(a,'prior-changed');a.once('dialog',d=>d.accept());await close(a);await modalClosed(a);

  let records=[],refund;
  const check=async(p,n,netCents,credit=false)=>{
    const t=await latest(p,id);
    assert.deepEqual(t.members,source.members);
    assert.deepEqual(t.expenses.slice(0,2),changed.expenses);
    assert.equal(t.expenses.length,credit?3:2);
    if(credit){
      const e=t.expenses[2];refund??=e;assert.deepEqual(e,refund);
      assert.equal(e.kind,'refund');assert.equal(e.amount,1801);
      assert.equal(e.refundOf,pair[1].id);assert.equal(e.payer,people[3]);assert.deepEqual(e.shares,pair[1].shares);
    }
    assert.deepEqual(t.transfers.slice(0,records.length),records);
    assert.deepEqual(t.transfers.map(r=>[people.indexOf(r.from),people.indexOf(r.to),r.amount]),expected.slice(0,n));
    records=t.transfers;
    assert.equal(new Set([...records,...t.expenses].map(e=>e.id)).size,n+t.expenses.length);
    const total=await p.innerText('.totals span strong');assert.equal(total,credit?'$18.01':'$36.02');
    await net(p,netCents);await inspect(p);log('verified',total,t.sync.revision,n,netCents.join(','));
  };
  await check(a,0,owed);await check(b,0,owed);
  await at(6);
  await payment(a);await check(b,1,[0,1800,-900,-900]);
  await at(7);
  await payment(b);await payment(b);await check(a,3,zero);await check(b,3,zero);
  await at(8);
  await click(b,'[data-page=overview]');
  await editExpense(b,'[data-edit-expense="'+pair[1].id+'"]');await click(b,'#record-refund');
  await b.fill('#expense-amount','18.01');await b.selectOption('#expense-payer',{value:people[3]});await save(b);
  await check(a,3,afterRefund,true);await check(b,3,afterRefund,true);
  await at(9);
  await click(a,'[data-bill="'+people[3]+'"]');await click(a,'#copy-bill');
  const copy=await a.evaluate(()=>navigator.clipboard.copy);await close(a);
  assert.deepEqual(copy.split('\n').slice(1,6),['待付 $13.51','待结算','丁 还需付给 安 $4.51','丁 还需付给 博 $4.50','丁 还需付给 晨 $4.50']);
  await payment(a);await check(b,4,[0,450,450,-900],true);
  await at(10);
  await payment(b);await payment(b);await check(b,6,zero,true);
  await at(11);
  for(const p of [a,b])await check(p,6,zero,true);
  log('PASS',BUILD_VERSION.label,'original pair, refund on second, 6 transfers, all zero',digest);
});
