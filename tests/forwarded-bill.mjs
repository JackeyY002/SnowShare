import {editExpense} from './cloud-fixture.mjs';
// A leader sends one person's statement while a second device records real
// repayments on their behalf. Use two engines, no real accounts or messaging.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,launchLocalChrome,device,register,newBook,expense,save,action,click,close,
  latest,net,ready,payment,modalClosed,inspect,fit,shot} from './cloud-fixture.mjs';

assert.equal(process.env.SNOWSHARE_BROWSER,'webkit');
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || (minutes>=60 && minutes<=360)));
const start=performance.now(),ms=()=>Math.round(performance.now()-start);
const log=(...xs)=>console.log(new Date().toISOString(),ms(),...xs);
const stamp=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const hash=stamp();let phase=0;
setTimeout(()=>{console.error('FAIL deadline',phase);process.exit(2);},(minutes+5)*60000).unref();
async function at(n){
  assert.equal(phase+1,n);
  if(minutes)await delay(Math.max(0,minutes*60000*n/13-ms()));
  phase=n;assert.equal(stamp(),hash);log('phase',phase);
}
const join=async(p,link,name)=>{
  await p.goto(link);await register(p,name);await p.getByRole('button',{name,exact:true}).click();
  await p.waitForSelector('#expenses-region');await ready(p);
};
const manual=async(p,id)=>{
  await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
  await click(p,'[data-bill="'+id+'"]');await click(p,'#copy-bill');
  await p.waitForSelector('#personal-copy:enabled');await fit(p);
  const text=await p.inputValue('#personal-copy');
  assert(!/https?:|join=|@/.test(text));return text;
};
const wake=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const confirm=p=>click(p,'#confirm-button');
const group=[2400,1200,-3600,0],half=[1200,1200,-2400,0],last=[0,1200,-1200,0],clear=[0,0,0,0];
const transfers=[[2,0,1200],[2,0,1200],[2,1,1200],[3,0,400],[3,2,400]];
const expired=async p=>{
  await p.waitForFunction(()=>document.querySelector('#edit-warning')?.textContent.includes('已过期'));
  assert(await p.isDisabled('#personal-copy'));assert.equal(await p.inputValue('#personal-copy'),'');
};
await run(async()=>{
  const chrome=await launchLocalChrome();
  try {
    log('start',minutes,BUILD_VERSION.label,hash,'Chrome',chrome.version());
    const a=await device('leader',320),b=await device('second',1250,{client:chrome}),c=await device('third',390);
    for(const p of [a,b,c])p.setDefaultTimeout(18000);
    await a.goto(url);await register(a,'安');await newBook(a,'两趟车费','博、晨、丁');
    await expense(a,'48','停车',0,[0,2]);await save(a);
    await expense(a,'24','停车',1,[1,2]);await save(a);
    await expense(a,'18','个人暖贴',3,[3]);await save(a);
    await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');await close(a);
    const id=new URL(link).hash.slice(6).split('.')[0];
    await join(b,link,'博');
    const original=await latest(a,id),ids=original.members.map(m=>m.id);
    assert.deepEqual(original.members.map(m=>m.name),['安','博','晨','丁']);
    assert.deepEqual(original.expenses.map(e=>[e.amount,e.payer,e.shares]),[
      [4800,ids[0],{[ids[0]]:2400,[ids[2]]:2400}],
      [2400,ids[1],{[ids[1]]:1200,[ids[2]]:1200}],
      [1800,ids[3],{[ids[3]]:1800}],
    ]);
    let paid=[],credit;
    const verify=async(p,who,n,expected,refund=false)=>{
      const t=await latest(p,id);
      assert.equal(t.me,ids[who]);assert.deepEqual(t.members,original.members);
      assert.deepEqual(t.expenses.slice(0,3),original.expenses);
      assert.equal(t.expenses.length,refund?4:3);
      if(refund){
        const e=t.expenses[3];credit??=e;
        assert.deepEqual(e,credit);assert.equal(e.kind,'refund');assert.equal(e.amount,800);
        assert.equal(e.payer,ids[3]);assert.equal(e.refundOf,original.expenses[0].id);
        assert.deepEqual(e.shares,{[ids[0]]:400,[ids[2]]:400});
      }
      assert.deepEqual(t.transfers.slice(0,paid.length),paid);
      assert.deepEqual(t.transfers.map(r=>[ids.indexOf(r.from),ids.indexOf(r.to),r.amount]),transfers.slice(0,n));
      assert.equal(new Set([...t.transfers,...t.expenses].map(e=>e.id)).size,t.expenses.length+n);
      paid=t.transfers;
      const total=await p.innerText('.totals span strong');assert.equal(total,refund?'$82.00':'$90.00');
      await net(p,expected);await inspect(p);
      log('verified',who,t.sync.revision,total,n,expected.join(','));
    };
    await verify(a,0,0,group);await verify(b,1,0,group);
    const first=await manual(a,ids[2]);assert(!/个人暖贴|丁|18\.00/.test(first));
    assert.deepEqual(first.split('\n').slice(1,5),['待付 $36.00','待结算','晨 还需付给 安 $24.00','晨 还需付给 博 $12.00']);
    await a.locator('#personal-copy').evaluate(el=>el.setSelectionRange(2,14));await shot(a,'destinations');
    await at(1);
    await a.context().setOffline(true);await a.waitForSelector('#personal-copy:disabled');
    assert.equal(await a.inputValue('#personal-copy'),'');const outage=ms();
    await at(2);
    await a.context().setOffline(false);await a.waitForSelector('#personal-copy:enabled');
    assert.equal(await a.inputValue('#personal-copy'),first);
    assert.deepEqual(await a.locator('#personal-copy').evaluate(el=>[el.selectionStart,el.selectionEnd]),[2,14]);
    log('unchanged text and selection restored after ms',ms()-outage);
    await at(3);
    await a.context().setOffline(true);await a.waitForSelector('#personal-copy:disabled');
    // Each handset puts its own payment first. Record the receipt to 安.
    await b.getByRole('button',{name:'记录 晨 支付给 安 $24.00',exact:true}).click();
    await b.fill('#transfer-amount','12');await confirm(b);await modalClosed(b);
    await verify(b,1,1,half);const repaid=ms();
    await at(4);
    await a.context().setOffline(false);await expired(a);
    log('old $36 suppressed, paid while offline ms',ms()-repaid);
    await close(a);await verify(a,0,1,half);
    const next=await manual(a,ids[2]);
    assert.deepEqual(next.split('\n').slice(1,5),['待付 $24.00','待结算','晨 还需付给 安 $12.00','晨 还需付给 博 $12.00']);
    assert(next.includes('晨 支付给 安 $12.00'));await shot(a,'half-paid');
    await at(5);
    await join(c,link,'晨');await wake(a);await expired(a);await close(a);
    await verify(c,2,1,half);let writes=0;
    c.on('request',r=>{if(r.method()==='PUT')writes++;});
    await click(c,'[data-settle]');await confirm(c);await click(c,'#compare-existing');await modalClosed(c);
    assert.equal(writes,0);log('late claim same name, existing payment kept, zero PUT');
    await at(6);
    await verify(b,1,1,half);
    await b.evaluate(()=>{navigator.clipboard.writeText=async()=>{
      await new Promise(ok=>window.refuse=ok);throw Error('denied');
    };});
    await b.locator('[data-action=copy-settlement]').click();await b.waitForFunction(()=>!!window.refuse);
    const pending=ms();
    await click(c,'[data-settle]');await confirm(c);await c.waitForSelector('#compare-both');
    await at(7);
    await c.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      assert((await r.fetch()).ok());return r.abort();
    });
    await click(c,'#compare-both');await c.waitForSelector('#form-error.visible');
    assert.equal(writes,1);const lost=ms();await verify(a,0,2,last);
    await at(8);
    await b.evaluate(()=>window.refuse());await ready(b);
    assert.equal(await b.locator('#settlement-text').count(),0);
    assert.equal(await b.evaluate(()=>navigator.clipboard.copy),undefined);
    log('delayed permission denial suppressed stale list after ms',ms()-pending);
    await confirm(c);await modalClosed(c);assert.equal(writes,1);
    await c.unroute('**/api/books/*');log('lost reply confirmed after ms',ms()-lost,'PUT',writes);
    await verify(c,2,2,last);
    await at(9);
    await verify(a,0,2,last);const remaining=await manual(a,ids[2]);
    assert(remaining.split('\n')[1].includes('建议付给 博'));assert(!remaining.includes('待结算'));
    await payment(c);await verify(c,2,3,clear);await wake(a);await expired(a);
    await at(10);
    await close(a);await verify(a,0,3,clear);await verify(b,1,3,clear);
    await click(a,'[data-page=overview]');await editExpense(a,'[data-edit-expense="'+original.expenses[0].id+'"]');
    await click(a,'#record-refund');await a.fill('#expense-amount','8');
    await a.selectOption('#expense-payer',{value:ids[3]});await save(a);
    await verify(a,0,3,[400,0,400,-800],true);
    await at(11);
    const collector=await manual(a,ids[3]);
    assert(collector.includes('仅代收'));assert(collector.includes('已收退款 $8.00'));
    assert.deepEqual(collector.split('\n').slice(1,5),['待付 $8.00','待结算','丁 还需付给 安 $4.00','丁 还需付给 晨 $4.00']);
    await shot(a,'collector');await close(a);await payment(a);await verify(a,0,4,[0,0,400,-400],true);
    await at(12);
    await verify(b,1,4,[0,0,400,-400],true);await payment(b);
    await verify(b,1,5,clear,true);
    await at(13);
    for(const [index,p] of [a,b,c].entries())await verify(p,index,5,clear,true);
    const done=await manual(a,ids[2]);assert(done.includes('已结清'));assert(!done.includes('待结算'));
    assert(!done.includes('个人暖贴'));await inspect(a);
    log('PASS',BUILD_VERSION.label,'three accounts, four people, $82 net, five transfers, all zero',hash);
  } finally {await chrome.close();}
});
