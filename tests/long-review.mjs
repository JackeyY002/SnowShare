import {editExpense} from './cloud-fixture.mjs';
// Distinct held views, real elapsed time. No mock clock, shared production
// state, or saved identities. Start from a frozen Worker and a fresh memory DB.
import {setTimeout as pause} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {BUILD_VERSION} from '../dist/version.js';
import {run,device,assert,url,action,click,close,expense,save,register,newBook,inspect,
  ready,bookId,latest,modalClosed,net,payment} from './cloud-fixture.mjs';
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes)&&(minutes===0||minutes>=60&&minutes<=240));
const now=()=>Math.round(performance.now());
const start=now(), elapsed=()=>now()-start;
const log=(...args)=>console.log(new Date().toISOString(),elapsed(),...args);
const digest=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const worker=digest();
const limit=setTimeout(()=>{console.error('FAIL time exceeded');process.exit(2);},(minutes+4)*60000);
limit.unref();
async function at(n) {
  if(minutes)await pause(Math.max(0,minutes*60000*n/12-elapsed()));
  log('phase',n);
}
const wake=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const visible=async(p,s)=>{await p.waitForSelector(s,{timeout:16000});await ready(p);};
async function receive(p,link,name,first=true){
  await p.goto(link);
  if(first)await register(p,name);
  await p.getByRole('button',{name,exact:true}).click();await visible(p,'#expenses-region');
}
const supplement=async(p,from,to,value)=>{
  await action(p,'transfer');
  await p.selectOption('#paid-by',{index:from});await p.selectOption('#paid-to',{index:to});
  await p.fill('#transfer-amount',value);
};
const confirm=async p=>{await click(p,'#confirm-button');await modalClosed(p);};
await run(async()=>{
  log('start',minutes,'minutes',BUILD_VERSION.version,worker);
  const a=await device('first',390),b=await device('second',320),c=await device('third',430);
  await a.goto(url);await register(a,'安');await newBook(a,'平分账目','博、晨、丁');
  await expense(a,'18','停车',0,[1]);await save(a);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  await receive(b,link,'博');await receive(c,link,'晨');
  await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);
  const seed=await latest(a,id);const people=seed.members.map(m=>m.id);
  const read=async(p,amounts,sums,num)=>{
    const t=await latest(p,id);
    assert.equal(t.me,people[[a,b,c].indexOf(p)]);
    assert.deepEqual(t.expenses.map(e=>e.amount),amounts);
    assert.equal(t.transfers.length,num);
    assert.equal(new Set([...t.expenses,...t.transfers].map(r=>r.id)).size,num+amounts.length);
    assert.equal(t.expenses[0].id,seed.expenses[0].id);
    for(const row of t.expenses)assert.equal(Object.values(row.shares).reduce((n,m)=>n+m,0),row.amount);
    await net(p,sums);await inspect(p);
    return t;
  };
  await latest(b,id);
  for(const p of [a,b])await expense(p,'18','停车',0,[0,1]);
  await save(a);await click(b,'.save-expense');await visible(b,'#compare-existing');
  const held=elapsed();log('two distinct tickets awaiting decision');

  await at(1);
  await latest(c,id);await expense(c,'30','停车',2,[3]);await save(c);
  const part=await read(a,[1800,1800,3000],[2700,-2700,3000,-3000],0);
  await b.context().setOffline(true);await click(b,'#compare-existing');await visible(b,'#form-error.visible');
  assert.equal(await b.inputValue('#expense-amount'),'18');log('offline, form retained',elapsed()-held);

  await at(2);
  await b.context().setOffline(false);await click(b,'.save-expense');await visible(b,'#compare-both');
  await click(b,'#compare-both');await modalClosed(b);
  const both=await read(b,[1800,1800,3000,1800],[3600,-3600,3000,-3000],0);
  assert.deepEqual(both.expenses.slice(0,3),part.expenses);
  const second=both.expenses[3];assert.equal(second.title,'停车');assert.notEqual(second.id,part.expenses[1].id);
  assert.deepEqual(second.shares,{[people[0]]:900,[people[1]]:900});
  log('both anonymous receipts, IDs and halves stable',elapsed()-held);

  await at(3);
  await latest(a,id);await latest(b,id);
  await editExpense(b,'[data-edit-expense="'+part.expenses[1].id+'"]');await b.fill('#expense-amount','20');
  let attempts=0;
  await a.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    attempts++;assert((await r.fetch()).ok());return r.abort();
  });
  await expense(a,'6.01','停车',2,[0,2]);await click(a,'.save-expense');await visible(a,'#form-error.visible');
  const unknown=elapsed();log('response dropped, original still in editor on second device');

  await at(4);
  await save(b);
  const middle=await read(c,[1800,2000,3000,1800,601],[3399,-3700,3301,-3000],0);
  assert.equal(middle.expenses[1].id,part.expenses[1].id);
  assert.deepEqual(middle.expenses[3],second);
  assert.deepEqual(middle.expenses[4].shares,{[people[0]]:301,[people[2]]:300});
  log('other ticket changed, first odd-cent split exact');

  await at(5);
  await save(a);await a.unroute('**/api/books/*');assert.equal(attempts,1);
  const check=a.locator('[data-reconciled]');
  assert.equal(await check.getAttribute('data-edit-expense'),middle.expenses[4].id);
  await expense(c,'1.01','停车',1,[3]);await save(c);await wake(a);
  await a.waitForFunction(()=>document.querySelectorAll('.expense-row').length===6);
  assert.equal(await check.getAttribute('data-edit-expense'),middle.expenses[4].id);
  log('one PUT, mark follows checked ID after unrelated write',elapsed()-unknown);
  const costs=[1800,2000,3000,1800,601,101],sums=[3399,-3599,3301,-3101],cleared=[0,0,0,0];

  await at(6);
  for(const p of [a,c]){await read(p,costs,sums,0);await supplement(p,1,0,'33.99');}
  await confirm(c);await click(a,'#confirm-button');await visible(a,'#compare-existing');
  const dispute=elapsed();log('held comparison of transfer');

  await at(7);
  await read(b,costs,[0,-200,3301,-3101],1);
  await click(b,'[data-undo-transfer]');await confirm(b);
  await read(c,costs,sums,0);log('original reversed by another skier');

  await at(8);
  await a.keyboard.press('Escape');await click(a,'#confirm-button');await visible(a,'#form-error.visible');
  assert.match(await a.innerText('#form-error'),/撤销/);assert.equal(await a.inputValue('#transfer-amount'),'33.99');
  a.once('dialog',d=>d.accept());await close(a);await modalClosed(a);
  await read(a,costs,sums,0);log('reversed money not restored after return',elapsed()-dispute);

  await at(9);
  await read(c,costs,sums,0);
  await c.evaluate(()=>navigator.clipboard.writeText=async()=>{throw Error('disabled');});
  await click(c,'.balance-row:nth-of-type(2)');await click(c,'#copy-bill');await visible(c,'#personal-copy');
  assert((await c.inputValue('#personal-copy')).includes('35.99'));
  await read(b,costs,sums,0);await supplement(b,1,2,'2');await confirm(b);
  await wake(c);await c.waitForFunction(()=>document.querySelector('#personal-copy')?.disabled);
  assert.equal(await c.inputValue('#personal-copy'),'');log('stale manual copy suppressed after a real partial payment');

  await at(10);
  await close(c);
  await read(a,costs,[3399,-3399,3101,-3101],1);
  await payment(a);await payment(a);
  const final=await read(c,costs,cleared,3);
  assert.deepEqual(final.transfers.map(t=>t.amount).sort((x,y)=>x-y),[200,3101,3399]);
  assert.deepEqual(final.expenses.map(e=>e.title),Array(6).fill('停车'));
  log('two actual suggested transfer buttons, all zero');

  await at(11);
  await latest(b,id);await expense(b,'999','未提交',1);
  await latest(a,id);await action(a,'manage-members');
  await a.locator('[data-revoke]').first().click();await click(a,'#confirm-binding');await visible(a,'#my-identity');await close(a);
  await wake(b);await visible(b,'#journeys');await modalClosed(b);
  assert.equal(await b.locator('.journey').count(),0);assert.equal(await b.locator('#expense-amount').count(),0);
  await b.goto(link);await visible(b,'#join-retry');await close(b);await inspect(b);
  log('removed account lost open draft and old link, remaining members intact');

  await at(12);
  await action(a,'share');await visible(a,'#invite-link');
  const next=await a.inputValue('#invite-link');assert(next!==link);await close(a);await receive(b,next,'博',false);
  for(const p of [a,b,c]){
    const t=await read(p,costs,cleared,3);
    assert.deepEqual(t.expenses,final.expenses);assert.deepEqual(t.transfers,final.transfers);
  }
  assert.equal(worker,digest());assert(elapsed()>=minutes*60000);
  log('PASS 12 phases, 6 expenses 9302 cents 3 transfers 6700 cents, all zero, rejoined with new link');
});
