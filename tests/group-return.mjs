import {editExpense} from './cloud-fixture.mjs';
// One physical group of three with a mistaken fourth name, a combined
// repayment and two refunds. Each browser gets a different synthetic user.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {assert,run,launchLocalChrome,device,url,register,newBook,expense,save,action,
  click,ready,close,modalClosed,net,latest,inspect,fit,payment,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';

assert.equal(process.env.SNOWSHARE_BROWSER,'webkit');
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || minutes>=60 && minutes<=300));
const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
const log=(...xs)=>console.log(new Date().toISOString(),elapsed(),...xs);
const stamp=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const digest=stamp();
let phase=0;
setTimeout(()=>{console.error('FAIL deadline',phase);process.exit(2);},(minutes+5)*60000).unref();
const at=async n=>{
  assert.equal(phase+1,n);
  if(minutes)await delay(Math.max(0,minutes*60000*n/14-elapsed()));
  phase=n;assert.equal(stamp(),digest);log('phase',n);
};
const confirm=p=>click(p,'#confirm-button');
const edit=(p,id)=>editExpense(p,'[data-edit-expense="'+id+'"]');
const zero=[0,0,0],first=[-3000,-5000,8000],both=[-601,601,0];
await run(async()=>{
  const chrome=await launchLocalChrome();
  try {
    log('begin',minutes,BUILD_VERSION.label,digest,'Chrome',chrome.version());
    const a=await device('leader',390,{client:chrome}),b=await device('skier',320),c=await device('driver',412);
    await a.goto(url);await register(a,'安');await newBook(a,'房费与车费','博、晨');
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
    await c.goto(link);await register(c,'晨');await c.getByRole('button',{name:'晨',exact:true}).click();
    await c.waitForSelector('#expenses-region');await expense(c,'90','停车',null);await save(c);
    await expense(c,'40','停车',null,[1,2]);await save(c);
    const t=await latest(c,id),ids=t.members.map(m=>m.id);
    const payments=[[0,2,8000],[1,0,5000],[1,0,4500]];
    assert.deepEqual(t.expenses.map(e=>[e.amount,ids.indexOf(e.payer),Object.values(e.shares)]),
      [[9000,2,[3000,3000,3000]],[4000,2,[2000,2000]]]);
    let receipts=[],room,refunds;
    const check=async(p,who,amount,count,balance)=>{
      const fresh=await latest(p,id);assert.deepEqual(fresh.members,t.members);assert.equal(fresh.me,ids[who]);
      assert.deepEqual(fresh.expenses.slice(0,2),t.expenses);
      assert.deepEqual(fresh.transfers.slice(0,receipts.length),receipts);
      assert.deepEqual(fresh.transfers.map(r=>[ids.indexOf(r.from),ids.indexOf(r.to),r.amount]),payments.slice(0,count));
      receipts=fresh.transfers;
      assert.equal(new Set(receipts.map(r=>r.id)).size,count);
      assert.equal(fresh.expenses.reduce((s,e)=>s+(e.kind==='refund'?-1:1)*e.amount,0),amount);
      if(room)assert.deepEqual(fresh.expenses[2],room);
      await net(p,balance);await inspect(p);await fit(p);
      log('verified',who,'revision',fresh.sync.revision,'rows',fresh.expenses.length,'cents',amount,'receipts',count,'net',balance.join(','));
      return fresh;
    };
    await check(c,2,13000,0,first);
    await at(1);
    await b.goto(link);await register(b,'小博');await click(b,'#join-other');await click(b,'#join-submit');
    await b.waitForSelector('#expenses-region');const alias=(await latest(a,id)).members[3].id;
    await expense(a,'120','停车',null);const opened=elapsed();
    await action(b,'manage-members');await b.selectOption('#my-identity',{label:'博'});
    await click(b,'#confirm-binding');await b.waitForSelector('#modal-title:text("你现在是")');
    assert.match(await b.innerText('#modal'),/小博.*全员平分/);await shot(b,'identity');
    await at(2);
    await click(b,'#modal [data-action=manage-members]');await click(b,'[data-remove-member="'+alias+'"]');
    assert.equal(await b.evaluate(()=>document.activeElement.textContent),'取消');
    await confirm(b);await modalClosed(b);await check(b,1,13000,0,first);
    await click(b,'[data-settle]');assert.equal(await b.inputValue('#transfer-amount'),'50.00');
    await at(3);
    await click(a,'.save-expense');await a.waitForSelector('#form-error.visible');
    assert.equal(await a.inputValue('#expense-amount'),'120');assert.match(await a.innerText('#form-error'),/成员已改名或移除/);
    log('stale roster refused; original draft remains after ms',elapsed()-opened);
    a.once('dialog',d=>d.accept());await close(a);
    await check(a,0,13000,0,first);
    await click(a,'[data-settle]');assert.equal(await a.inputValue('#transfer-amount'),'30.00');
    await a.fill('#transfer-amount','80');await confirm(a);await click(a,'#record-whole');
    assert.equal(await a.inputValue('#paid-by'),ids[0]);assert.equal(await a.inputValue('#paid-to'),ids[2]);
    assert.equal(await a.inputValue('#transfer-amount'),'80.00');
    await at(4);
    const attempts=[];
    await a.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      const submitted=r.request().postDataJSON();attempts.push(submitted.writeId);
      const result=await r.fetch();assert(result.ok());return r.abort();
    });
    await confirm(a);await a.waitForSelector('#form-error.visible');assert.equal(attempts.length,1);
    const lost=elapsed();await a.context().setOffline(true);
    await check(c,2,13000,1,[5000,-5000,0]);
    await confirm(b);await b.waitForSelector('#form-error.visible');assert.match(await b.innerText('#form-error'),/待付款已变化/);
    await close(b);
    await at(5);
    let later=0;c.on('request',r=>{if(r.method()==='PUT')later++;});
    await action(c,'transfer');await c.selectOption('#paid-by',{index:0});await c.selectOption('#paid-to',{index:2});
    await c.fill('#transfer-amount','80');await confirm(c);await c.waitForSelector('#compare-existing');
    await shot(c,'same-receipt');await click(c,'#compare-existing');await modalClosed(c);assert.equal(later,0);
    await check(b,1,13000,1,[5000,-5000,0]);await payment(b);
    await check(b,1,13000,2,zero);
    await at(6);
    await a.context().setOffline(false);await ready(a);await confirm(a);await modalClosed(a);
    assert.equal(attempts.length,1);await a.unroute('**/api/books/*');
    log('lost reply held ms',elapsed()-lost,'one accepted 80, no stale 50 to original payee');
    await check(a,0,13000,2,zero);
    await expense(a,'100.01','停车',null,[0,1]);await save(a);
    room=(await check(b,1,23001,2,[5000,-5000,0])).expenses[2];
    assert.deepEqual(room.shares,{[ids[0]]:5001,[ids[1]]:5000});
    await at(7);
    await payment(b,'45');await check(b,1,23001,3,[500,-500,0]);
    const credit=async amount=>{
      await latest(a,id);await edit(a,room.id);await click(a,'#record-refund');
      await a.fill('#expense-amount',amount);await a.selectOption('#expense-payer',{index:1});await save(a);
    };
    await credit('12.01');await check(c,2,21800,3,[-100,100,0]);
    await at(8);
    await credit('10.01');refunds=(await check(c,2,20799,3,both)).expenses.slice(3);
    assert.deepEqual(refunds.map(r=>[r.refundOf,r.payer,Object.values(r.shares)]),
      [[room.id,ids[0],[601,600]],[room.id,ids[0],[500,501]]]);
    const preview=async p=>{
      await latest(p,id);await edit(p,refunds[0].id);await click(p,'[data-delete-expense]');
      assert.match(await p.innerText('#modal'),/安 \+\$6\.01 .*博 −\$6\.01/);
      assert.match(await p.innerText('#modal'),/尾分/);await fit(p);
    };
    await preview(c);await shot(c,'effect');const old=elapsed();
    await at(9);
    await preview(a);await confirm(a);await modalClosed(a);await a.waitForSelector('#restore-expense');
    const corrected={...refunds[1],shares:{[ids[0]]:501,[ids[1]]:500}};
    const costs=[...t.expenses,room,corrected];
    assert.deepEqual((await check(b,1,22000,3,zero)).expenses,costs);
    await at(10);
    await click(a,'#restore-expense');await a.waitForSelector('#restore-expense',{state:'detached'});
    assert.deepEqual((await check(b,1,20799,3,both)).expenses,[...t.expenses,room,...refunds]);
    await at(11);
    await confirm(c);await c.waitForSelector('#form-error.visible');
    assert.match(await c.innerText('#form-error'),/变化|更新/);
    log('restored original ID and shares safe from stale removal after ms',elapsed()-old);
    await close(c);await check(c,2,20799,3,both);
    await at(12);
    await preview(b);await confirm(b);await modalClosed(b);
    assert.deepEqual((await check(c,2,22000,3,zero)).expenses,costs);
    await at(13);
    await b.context().close();
    const next=await device('skier',1050,{client:chrome});await next.goto(url);await next.waitForSelector('.journey');
    assert.deepEqual((await check(next,1,22000,3,zero)).expenses,costs);
    await at(14);
    for(const [i,p] of [a,next,c].entries()){
      const current=await check(p,i,22000,3,zero);assert.deepEqual(current.expenses,costs);
      assert.equal(await p.locator('[data-settle]').count(),0);
      assert.equal(current.sync.claimed.length,3);
    }
    assert(elapsed()>=minutes*60000);
    log('PASS three people, four expense rows, 22000 cents, three transfers 17500 cents, no residual payment');
  } finally {await chrome.close();}
});
