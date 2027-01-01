import {editExpense} from './cloud-fixture.mjs';
// One continuing trip across a front-end upgrade. Three synthetic accounts,
// two generations of JS, one pinned local Worker, a fresh in-memory DB.
import {setTimeout as delay} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {BUILD_VERSION} from '../dist/version.js';
import {run,assert,device,url,register,newBook,action,click,close,expense,save,ready,
  bookId,latest,net,modalClosed,payment,fit,inspect,shot} from './cloud-fixture.mjs';
const old='a6acd929c23ab1b5f4a2e4745888287f53b65ee4';
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || minutes>=60 && minutes<=360));
const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
const log=(...x)=>console.log(new Date().toISOString(),elapsed(),...x);
const digest=data=>createHash('sha256').update(data).digest('hex');
const worker=()=>digest(readFileSync(new URL('../dist/server/index.js',import.meta.url)));
const initial=worker();
async function at(phase){
  if(minutes)await delay(Math.max(0,phase*minutes*60000/15-elapsed()));
  log('phase',phase);
  assert.equal(worker(),initial);
}
const timer=setTimeout(()=>{console.error('FAIL deadline');process.exit(2);},(minutes+5)*60000);
timer.unref();
// Use the immutable, already local Git objects. No switching branches or fetching.
async function oldApp(p){
  const served=new Set();
  for(const file of ['app','sync','entry','ledger','shared','storage','migration']){
    const body=execFileSync('git',['show',old+':dist/'+file+'.js']);
    log('pinned',file,digest(body));
    await p.route('**/'+file+'.js',route=>{
      served.add(file);return route.fulfill({contentType:'text/javascript',body});
    });
  }
  return ()=>assert(['app','sync','entry','ledger'].every(f=>served.has(f)));
}
async function join(p,link,name) {
  await p.goto(link);await register(p,name);
  await p.getByRole('button',{name,exact:true}).click();await p.waitForSelector('#expenses-region');
}
const open=(p,id)=>editExpense(p,'[data-edit-expense="'+id+'"]',legacyPages.has(p));
const legacyPages=new WeakSet();
const money=n=>(n/100).toFixed(2);
const calendarDay=p=>p.evaluate(()=>new Date().toLocaleDateString('sv-SE'));
const snapshot=t=>t.expenses.reduce((n,e)=>n+(e.kind==='refund'?-1:1)*e.amount,0);
const amounts=t=>t.members.map(m=>{
  let n=0;
  for(const e of t.expenses) n+=(e.kind==='refund'?-1:1)*((e.payer===m.id?e.amount:0)-(e.shares[m.id]||0));
  for(const r of t.transfers)n+=(r.from===m.id?r.amount:0)-(r.to===m.id?r.amount:0);
  return n;
});
const seen=p=>p.locator('.expense-row:visible').evaluateAll(rows=>rows.map(r=>r.dataset.editExpense));
const cancel=async p=>{
  p.once('dialog',d=>d.accept());await close(p);await modalClosed(p);
};
await run(async()=>{
  const a=await device('ann',390),b=await device('bo',360),c=await device('chen',430);
  const audit=await device('ann',960);
  for(const p of [a,b,c,audit])p.setDefaultTimeout(18000);
  const legacyServed=await oldApp(b);legacyPages.add(b);
  // A browser timezone override, never a fake clock. The account sees a local
  // calendar date change if the actual run straddles 12:00 UTC.
  if(process.env.SNOWSHARE_BROWSER!=='webkit'){
    const cdp=await c.context().newCDPSession(c);
    await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'Etc/GMT+12'});
  }
  log('start',minutes,'minutes, Worker',BUILD_VERSION.label,initial,'older JS',old);
  await a.goto(url);await register(a,'安');await newBook(a,'同一间民宿','博、晨');
  await expense(a,'300','房费',0);await save(a);
  await net(a,[20000,-10000,-10000]);await payment(a);await payment(a);await net(a,[0,0,0]);
  await action(a,'manage-members');await a.fill('#member-name','丁');
  await click(a,'#add-member-form [type=submit]');await close(a);await modalClosed(a);
  await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');await close(a);
  await join(b,link,'博');await join(c,link,'晨');legacyServed();
  await audit.goto(url);await audit.waitForSelector('.journey');const id=await bookId(audit);
  const read=()=>latest(audit,id);
  const original=await read();
  const names=original.members.map(m=>m.name),ids=original.members.map(m=>m.id);
  assert.deepEqual(names,['安','博','晨','丁']);
  const stay=original.expenses[0],paid=original.transfers;
  assert.deepEqual(paid.map(r=>[r.from,r.to,r.amount]),[[ids[1],ids[0],10000],[ids[2],ids[0],10000]]);
  assert.deepEqual(Object.keys(stay.shares),ids.slice(0,3));
  const credit=async p=>{
    await open(p,stay.id);await click(p,'#record-refund');
    await p.fill('#expense-amount','60.01');await p.selectOption('#expense-payer',ids[1]);
    await click(p,'.save-expense');
  };
  await credit(b);await modalClosed(b);
  const first=(await read()).expenses[1];
  const firstNet=[2001,-4001,2000,0],endNet=[801,-401,800,-1200];
  assert.equal(first.refundOf,stay.id);assert.equal(first.payer,ids[1]);
  assert.deepEqual(ids.map(k=>first.shares[k]),[2001,2000,2000,undefined]);
  function check(t,count,cents,expected,paidCount=2){
    assert.equal(t.expenses.length,count);assert.equal(t.transfers.length,paidCount);
    assert.deepEqual(t.expenses.slice(0,2),[stay,first]);assert.deepEqual(t.transfers.slice(0,2),paid);
    assert.equal(snapshot(t),cents);assert.deepEqual(amounts(t),expected);
    assert.deepEqual(t.members,original.members);
    assert.equal(new Set(t.expenses.map(e=>e.id)).size,count);
    log('verified',count,'rows',paidCount,'transfers',cents,'net',...expected);
  }
  check(await read(),2,23999,firstNet);
  const freshC=await latest(c,id);assert.equal(freshC.me,ids[2]);
  const priorDay=await calendarDay(c);const held=elapsed();
  let attempts=0,posted=0;
  await c.route('**/api/books/*',async route=>{
    if(route.request().method()!=='PUT')return route.fallback();
    attempts++;
    const result=await route.fetch();
    if(!result.ok())return route.fulfill({response:result});
    posted++;return route.abort();
  });
  await credit(c);await c.waitForSelector('#compare-existing');assert.equal(attempts,0);
  log('existing credit open for review, synthetic client day',priorDay);
  await at(1);
  await latest(a,id);
  for(let i=0;i<14;i++){
    await expense(a,money(100+i),'个人寄存 '+(i+1),0,[0]);await save(a);
  }
  check(await read(),16,25490,firstNet);
  await at(2);
  assert.equal(attempts,0);await click(c,'#compare-existing');await modalClosed(c);
  const afterDay=await calendarDay(c);
  assert.equal(attempts,0);check(await read(),16,25490,firstNet);
  log('chose existing, zero PUT, held ms',elapsed()-held,'calendar',priorDay,afterDay);
  await at(3);
  await latest(c,id);await credit(c);await c.waitForSelector('#compare-both');
  await shot(c,'another-credit');const decision=elapsed();
  await at(4);
  await click(c,'#compare-both');await c.waitForSelector('#form-error.visible');
  assert.equal(posted,1);assert.equal(attempts,1);
  const two=await read(),second=two.expenses.at(-1);
  check(two,17,19489,[4001,-8001,4000,0]);
  assert.equal(second.refundOf,stay.id);assert.notEqual(second.id,first.id);
  assert.deepEqual(ids.map(k=>second.shares[k]),[2000,2001,2000,undefined]);
  const dropped=elapsed();
  log('real second credit committed, held ms',dropped-decision,'reply dropped');
  await at(5);
  await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await b.waitForSelector('[data-edit-expense="'+second.id+'"]');
  await open(b,second.id);await click(b,'[data-delete-expense]');await click(b,'#confirm-button');await modalClosed(b);
  check(await read(),16,25490,firstNet);log('older JS removed only second credit');
  await at(6);
  await save(c);await c.unroute('**/api/books/*');assert.equal(attempts,1);assert.equal(posted,1);
  check(await read(),16,25490,firstNet);assert(!(await seen(c)).includes(second.id));
  log('reconciled after ms',elapsed()-dropped,'no recreation');
  await at(7);
  await latest(a,id);await net(a,firstNet);await click(a,'[data-settle]');
  assert.equal(await a.inputValue('#transfer-amount'),'20.01');
  const stale=elapsed();
  await expense(b,'18','停车',1,[0,1,2]);await save(b);
  await at(8);
  await expense(b,'24','停车',1);await save(b);
  await expense(b,'6','停车',1,[3]);await save(b);
  const charges=await read();check(charges,19,30290,endNet);
  const [three,four,other]=charges.expenses.slice(-3);
  assert.deepEqual([three.shares[ids[2]],four.shares[ids[2]],other.shares[ids[2]]],[600,600,undefined]);
  await at(9);
  await click(a,'#confirm-button');await a.waitForSelector('#form-error.visible');
  assert.match(await a.innerText('#form-error'),/变化|核对/);
  await close(a);await modalClosed(a);check(await read(),19,30290,endNet);
  log('obsolete suggestion rejected after ms',elapsed()-stale);
  await at(10);
  await latest(c,id);await net(c,endNet);await click(c,'.balance-row[data-bill="'+ids[2]+'"]');
  await click(c,'#copy-bill');
  const statement=await c.evaluate(()=>navigator.clipboard.copy);
  const copy=statement.split('\n').filter(line=>line.includes('整笔'));
  assert.equal(copy.length,2);assert(!/个人寄存|https?:|@/.test(statement));
  const query=copy[1].match(/整笔 (\$[\d.,]+)/)?.[1];assert.equal(query,'$24.00');
  await close(c);log('second charge located from statement, personal costs absent');
  await at(11);
  await latest(a,id);await click(a,'#find-expenses');await a.fill('#expense-query','博 '+query);
  assert.deepEqual(await seen(a),[four.id]);await open(a,four.id);await a.fill('#expense-title','去程');
  const editing=elapsed();
  await at(12);
  await open(b,four.id);await b.fill('#expense-title','返程');await save(b);
  log('older UI changed title of the same charge');
  await at(13);
  await click(a,'.save-expense');await a.waitForSelector('#form-error.visible');
  assert.equal(await a.inputValue('#expense-title'),'去程');
  await cancel(a);const edited=await read();check(edited,19,30290,endNet);
  assert.deepEqual(edited.expenses,charges.expenses.map(e=>e.id===four.id?{...e,title:'返程'}:e));
  log('conflicting title held ms',elapsed()-editing,'old input kept, saved title intact');
  await at(14);
  await latest(a,id);await net(a,endNet);await payment(a);await payment(a);await payment(a);
  const cleared=[0,0,0,0];await net(a,cleared);
  const final=await read();check(final,19,30290,cleared,5);
  assert.deepEqual(final.transfers.slice(2).map(r=>[r.from,r.to,r.amount]),[
    [ids[1],ids[0],401],[ids[3],ids[0],400],[ids[3],ids[2],800],
  ]);
  await at(15);
  for(const [i,p] of [a,b,c].entries()){
    const t=await latest(p,id);check(t,19,30290,cleared,5);
    assert.equal(t.me,ids[i]);assert.deepEqual(t.expenses,edited.expenses);assert.deepEqual(t.transfers,final.transfers);
    assert.equal(t.sync.revision,final.sync.revision);await net(p,cleared);await fit(p);await inspect(p);
  }
  await inspect(audit);assert.equal(worker(),initial);assert(elapsed()>=minutes*60000);
  log('PASS three accounts agree across two JS versions, 19 entries, 30290 cents, 5 transfers, no residual');
});
