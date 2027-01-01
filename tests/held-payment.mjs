import {editExpense} from './cloud-fixture.mjs';
// A real-time split payment across a revoked claim, an offline device, a
// replacement participant and a delete/undo cycle. No production identities.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {BUILD_VERSION} from '../dist/version.js';
import {run,url,device,register,newBook,expense,save,action,click,close,bookId,latest,
  net,payment,modalClosed,ready,assert,inspect,fit,shot} from './cloud-fixture.mjs';
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || minutes>=60 && minutes<=360));
const start=performance.now(),ms=()=>Math.round(performance.now()-start);
const write=(...args)=>console.log(new Date().toISOString(),ms(),...args);
const digest=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const snapshot=digest();
let phase=0;
async function at(n) {
  assert.equal(n,phase+1);
  if(minutes)await delay(Math.max(0,minutes*60000*n/15-ms()));
  phase=n;assert.equal(digest(),snapshot);write('phase',n);
}
const timeout=setTimeout(()=>{console.error('FAIL deadline',phase);process.exit(2);},(minutes+4)*60000);
timeout.unref();
const wait=async(p,selector)=>{await p.waitForSelector(selector);await ready(p);};
const join=async(p,link,name)=>{
  await p.goto(link);await register(p,name);await p.getByRole('button',{name,exact:true}).click();await wait(p,'#expenses-region');
};
const confirm=async p=>{await click(p,'#confirm-button');await modalClosed(p);};
const remaining=[4000,-4000,0,0],clear=[0,0,0,0];
await run(async()=>{
  write('start',minutes,BUILD_VERSION.label,snapshot);
  const owner=await device('leader',390),wrong=await device('wrong-person',320),companion=await device('third',430),
    newPayer=await device('payer',390),audit=await device('leader',1200);
  for(const p of [owner,wrong,companion,newPayer,audit])p.setDefaultTimeout(18000);
  await owner.goto(url);await register(owner,'安');await newBook(owner,'周末订房','博、晨、丁');
  await expense(owner,'160','住宿',null,[0,1]);await save(owner);
  await action(owner,'share');await click(owner,'#start-share');const link=await owner.inputValue('#invite-link');await close(owner);
  await join(wrong,link,'博');await join(companion,link,'晨');
  await audit.goto(url);await wait(audit,'.journey');const id=await bookId(audit);
  const read=()=>latest(audit,id),initial=await read();
  const ids=initial.members.map(m=>m.id),room=initial.expenses[0];
  assert.deepEqual(initial.members.map(m=>m.name),['安','博','晨','丁']);
  assert.deepEqual(room.shares,{[ids[0]]:8000,[ids[1]]:8000});
  function check(t,amounts,transfers,expected) {
    assert.deepEqual(t.members,initial.members);
    assert.deepEqual(t.expenses.map(e=>e.amount),amounts);
    assert.deepEqual(t.transfers.map(r=>r.amount),transfers);
    if(amounts.includes(16000))assert.deepEqual(t.expenses[0],room);
    const balance=ids.map(id=>{
      let value=0;
      for(const e of t.expenses)value+=(e.payer===id?e.amount:0)-(e.shares[id]||0);
      for(const r of t.transfers)value+=(r.from===id?r.amount:0)-(r.to===id?r.amount:0);
      return value;
    });
    assert.deepEqual(balance,expected);
    assert.equal(new Set(t.transfers.map(r=>r.id)).size,transfers.length);
    write('readback',t.sync.revision,amounts.join(','),transfers.join(','),balance.join(','));
  }
  const owing=[8000,-8000,0,0];
  await latest(wrong,id);await net(wrong,owing);await click(wrong,'[data-settle]');
  const oldForm=ms();await wrong.fill('#transfer-amount','40');
  await at(1);
  await latest(owner,id);await net(owner,owing);await payment(owner,'40');
  const halfway=await read();check(halfway,[16000],[4000],remaining);
  await at(2);
  await click(wrong,'#confirm-button');await wait(wrong,'#form-error.visible');
  assert.match(await wrong.innerText('#form-error'),/变化|核对/);
  wrong.once('dialog',dlg=>dlg.accept());await close(wrong);await modalClosed(wrong);
  await latest(wrong,id);await net(wrong,remaining);await click(wrong,'[data-settle]');await click(wrong,'#confirm-button');
  await wait(wrong,'#compare-existing');write('old form held ms',ms()-oldForm,'new equal remainder needs a decision');
  await wrong.context().setOffline(true);const offline=ms();
  await at(3);
  await latest(owner,id);await action(owner,'manage-members');await click(owner,'[data-revoke="'+ids[1]+'"]');
  await click(owner,'#confirm-binding');await wait(owner,'#my-identity');await close(owner);
  const revoked=await read();check(revoked,[16000],[4000],remaining);
  assert(!revoked.sync.claimed.includes(ids[1]) && revoked.sync.claimed.includes(ids[2]));
  await at(4);
  await latest(companion,id);await expense(companion,'12','独自存包',2,[2]);await save(companion);
  const two=[16000,1200];check(await read(),two,[4000],remaining);
  await at(5);
  await wrong.context().setOffline(false);
  await wrong.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await wait(wrong,'#journeys');await modalClosed(wrong);
  assert.equal(await wrong.locator('.journey,#compare-both,#confirm-button').count(),0);
  assert(!(await wrong.innerText('body')).includes('周末订房'));await inspect(wrong);
  write('offline until revocation observed ms',ms()-offline,'stale decision removed');
  await wrong.goto(link);await wait(wrong,'#join-retry');await close(wrong);
  await at(6);
  await action(owner,'share');
  if(await owner.isVisible('#reload-invite')){write('owner refreshed stale invitation after another receipt');await click(owner,'#reload-invite');}
  await wait(owner,'#invite-link');const next=await owner.inputValue('#invite-link');
  assert.notEqual(next,link);await close(owner);await join(newPayer,next,'博');
  const replacement=await latest(newPayer,id);
  assert.equal(replacement.me,ids[1]);check(replacement,two,[4000],remaining);
  assert.deepEqual(replacement.transfers[0],halfway.transfers[0]);
  await net(newPayer,remaining);
  await click(newPayer,'[data-settle]');await click(newPayer,'#confirm-button');await wait(newPayer,'#compare-existing');
  await shot(newPayer,'replacement');
  await at(7);
  await click(newPayer,'#compare-existing');await modalClosed(newPayer);
  const one=await read();assert.equal(one.sync.revision,replacement.sync.revision);check(one,two,[4000],remaining);
  await at(8);
  let puts=0;
  await newPayer.route('**/api/books/*',async route=>{
    if(route.request().method()!=='PUT')return route.fallback();
    puts++;assert((await route.fetch()).ok());return route.abort();
  });
  await net(newPayer,remaining);await click(newPayer,'[data-settle]');await click(newPayer,'#confirm-button');
  await click(newPayer,'#compare-both');await wait(newPayer,'#form-error.visible');
  const dropped=ms(),both=await read(),firstPayments=[4000,4000];check(both,two,firstPayments,clear);
  assert.deepEqual(both.transfers.map(r=>[r.from,r.to]),[[ids[1],ids[0]],[ids[1],ids[0]]]);
  await at(9);
  await latest(owner,id);await editExpense(owner,'[data-edit-expense="'+room.id+'"]');
  await click(owner,'[data-delete-expense]');assert.match(await owner.innerText('.confirm-copy'),/转账/);
  await confirm(owner);await wait(owner,'#restore-expense');const removed=ms();
  check(await read(),[1200],firstPayments,[-8000,8000,0,0]);
  await at(10);
  await confirm(newPayer);assert.equal(puts,1);await newPayer.unroute('**/api/books/*');
  write('actual second payment reconciled ms',ms()-dropped,'one PUT');
  const gap=await latest(newPayer,id);check(gap,[1200],firstPayments,[-8000,8000,0,0]);
  await expense(newPayer,'160','住宿',0,[0,1]);
  await at(11);
  await click(owner,'#restore-expense');await owner.waitForSelector('#restore-expense',{state:'hidden'});
  const restored=await read();check(restored,two,firstPayments,clear);
  assert.deepEqual(restored.expenses,both.expenses);assert.deepEqual(restored.transfers,both.transfers);
  write('restored exactly after unchanged foreground ms',ms()-removed);
  await at(12);
  await click(newPayer,'.save-expense');await wait(newPayer,'#compare-existing');
  await click(newPayer,'#compare-existing');await modalClosed(newPayer);
  const verified=await read();check(verified,two,firstPayments,clear);
  assert.equal(verified.sync.revision,restored.sync.revision);
  await at(13);
  await latest(owner,id);await expense(owner,'39.99','住宿',null);await save(owner);
  const costs=[16000,1200,3999],last=[2999,-1000,-1000,-999];
  check(await read(),costs,firstPayments,last);
  await at(14);
  await net(owner,last);await payment(owner);await payment(owner);await payment(owner);await net(owner,clear);
  const final=await read(),all=[4000,4000,1000,1000,999];check(final,costs,all,clear);
  assert.deepEqual(final.transfers.slice(2).map(r=>[r.from,r.to]),ids.slice(1).map(id=>[id,ids[0]]));
  await at(15);
  for(const [i,p] of [owner,newPayer,companion].entries()){
    const t=await latest(p,id);check(t,costs,all,clear);
    assert.equal(t.me,ids[i]);assert.equal(t.sync.revision,final.sync.revision);
    assert.deepEqual(t.expenses,final.expenses);assert.deepEqual(t.transfers,final.transfers);
    await net(p,clear);await fit(p);await inspect(p);
  }
  await wrong.goto(url);await wait(wrong,'#journeys');
  assert.equal(await wrong.locator('.journey').count(),0);await inspect(wrong);await inspect(audit);
  assert(ms()>=minutes*60000);write('PASS three active accounts, prior claimant excluded, 21199 cents, five payments and zero balances');
});
