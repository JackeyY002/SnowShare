import {editExpense} from './cloud-fixture.mjs';
// One late arrival, two matching nights, forwarded statements and a real
// correction after settlement. No clock mocking, clipboard or network egress.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {assert,run,launchLocalChrome,device,url,register,newBook,expense,save,action,
  click,ready,close,modalClosed,net,latest,inspect,fit,payment,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';

assert.equal(process.env.SNOWSHARE_BROWSER,'webkit');
const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes)&&(minutes===0||minutes>=60&&minutes<=180));
const start=performance.now(),ms=()=>Math.round(performance.now()-start);
const stamp=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const hash=stamp(),log=(...xs)=>console.log(new Date().toISOString(),ms(),...xs);
let phase=0;
setTimeout(()=>{console.error('FAIL deadline',phase);process.exit(2);},(minutes+4)*60000).unref();
const at=async n=>{
  assert.equal(n,phase+1);
  if(minutes)await delay(Math.max(0,n*minutes*5000-ms()));
  assert.equal(stamp(),hash);phase=n;log('phase',phase);
};
const join=async(p,link,name)=>{
  await p.goto(link);await register(p,name);await p.getByRole('button',{name,exact:true}).click();
  await p.waitForSelector('#expenses-region');await ready(p);
};
const zero=[0,0,0,0],first=[40000,-20000,-10000,-10000],partial=[33000,-20000,-3000,-10000];
const extra=[33000,-18800,-3600,-10600],refunded=[36000,-15800,-600,-19600],corrected=[-1000,-1000,-1000,3000];
const expected=[[2,0,7000],[1,0,15800],[2,0,600],[3,0,19600],[0,3,1000],[1,3,1000],[2,3,1000]];
const version=s=>Number(s.split('\n')[0].match(/账本第(\d+)版/)[1]);
await run(async()=>{
  const chrome=await launchLocalChrome();
  try{
    log('begin',BUILD_VERSION.label,hash,minutes,'Chrome',chrome.version());
    const a=await device('leader',1160,{client:chrome,timezoneId:'America/Denver'});
    const b=await device('passenger',320,{timezoneId:'America/Los_Angeles'});
    const c=await device('late',390,{timezoneId:'America/New_York'});
    await a.goto(url);await register(a,'安');await newBook(a,'同价两晚','博、晨、丁');
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
    await join(b,link,'博');await latest(a,id);
    for(const split of [[0,1,2],[0,1,3]]){await expense(a,'300','房费',null,split);await save(a);}
    const base=await latest(a,id),ids=base.members.map(m=>m.id),[x,y,z,w]=ids;
    assert.deepEqual(base.expenses.map(e=>e.shares),[{[x]:10000,[y]:10000,[z]:10000},{[x]:10000,[y]:10000,[w]:10000}]);
    let payments=[],car,credit;
    async function check(p,n,rows,paid,balance){
      const t=await latest(p,id);assert.equal(t.me,ids[n]);assert.deepEqual(t.members,base.members);
      assert.equal(t.expenses.length,rows);assert.deepEqual(t.expenses.slice(0,2),base.expenses);
      const [,,ride,r]=t.expenses;
      if(ride){
        car??=ride;assert.deepEqual(ride,car);assert.equal(ride.amount,1801);assert.equal(ride.payer,y);
        assert.deepEqual(ride.shares,{[y]:601,[z]:600,[w]:600});
      }
      if(r){
        credit??=r.id;assert.equal(credit,r.id);assert.equal(r.refundOf,base.expenses[0].id);
        assert.equal(r.kind,'refund');assert.equal(r.payer,w);
        const part=phase>=9?2000:3000;assert.equal(r.amount,part*3);
        assert.deepEqual(r.shares,{[x]:part,[y]:part,[z]:part});
      }
      const total=await p.innerText('.totals span strong');
      assert.equal(total,r?phase>=9?'$558.01':'$528.01':ride?'$618.01':'$600.00');
      assert.deepEqual(t.transfers.slice(0,payments.length),payments);
      assert.deepEqual(t.transfers.map(e=>[ids.indexOf(e.from),ids.indexOf(e.to),e.amount]),expected.slice(0,paid));
      payments=t.transfers;
      assert.equal(new Set([...t.transfers,...t.expenses].map(e=>e.id)).size,rows+paid);
      await net(p,balance);await inspect(p);log('read',n,t.sync.revision,total,paid,balance.join(','));
      return t.sync.revision;
    }
    async function copy(p,rev,amount,to,manual=false){
      if(manual)await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
      await click(p,'[data-bill="'+z+'"]');await click(p,'#copy-bill');
      const text=manual?await p.inputValue('#personal-copy'):await p.evaluate(()=>navigator.clipboard.copy);
      assert.equal(version(text),rev);assert.match(text,/账本更新于 .* UTC/);
      assert(!/join=|https?:|@/.test(text));for(const key of [...ids,id])assert(!text.includes(key));
      assert.equal(text.split('\n')[1],amount?'待付 $'+amount+'.00 · 建议付给 '+to:'已结清');
      if(!manual){await close(p);await modalClosed(p);}return text;
    }
    const old=await copy(b,await check(b,1,2,0,first),100,'安',true);
    assert(!old.includes('丁'));await b.context().setOffline(true);await b.waitForSelector('#personal-copy:disabled');
    const offline=ms();await at(1);
    await check(a,0,2,0,first);await click(a,'[data-settle="1"]');await a.fill('#transfer-amount','70');
    await click(a,'#confirm-button');await modalClosed(a);
    const later=await copy(a,await check(a,0,2,1,partial),30,'安');
    assert(version(old)<version(later));assert.equal(await b.inputValue('#personal-copy'),'');
    await at(2);await b.context().setOffline(false);
    await b.waitForFunction(()=>document.querySelector('#edit-warning')?.textContent.includes('已过期'));
    assert.equal(await b.inputValue('#personal-copy'),'');await close(b);
    log('offline copy invalidated ms',ms()-offline);
    assert.equal(await copy(b,await check(b,1,2,1,partial),30,'安'),later);
    await click(a,'[data-settle="1"]');assert.equal(await a.inputValue('#transfer-amount'),'30.00');const held=ms();
    await at(3);
    await expense(b,'18.01','停车',null,[1,2,3]);await save(b);
    const thirtySix=await copy(b,await check(b,1,3,1,extra),36,'安');
    await at(4);await join(c,link,'晨');
    const joined=await copy(c,await check(c,2,3,1,extra),36,'安');
    assert(version(joined)>version(thirtySix));assert.equal(joined.split('\n')[1],thirtySix.split('\n')[1]);
    await click(a,'#confirm-button');await a.waitForSelector('#form-error.visible');
    assert.match(await a.innerText('#form-error'),/待付款已变化/);
    log('stale suggestion blocked ms',ms()-held);a.once('dialog',d=>d.accept());await close(a);
    await at(5);await latest(a,id);
    const row=a.getByRole('button',{name:/房费.*晨/}).and(a.locator('.expense-row'));
    assert.equal(await row.count(),1);assert.equal(await row.getAttribute('data-edit-expense'),base.expenses[0].id);
    await row.focus();await a.keyboard.press('Enter');await editExpense(a);await click(a,'#record-refund');
    await a.fill('#expense-amount','90');await a.selectOption('#expense-payer',{index:4});await save(a);
    const six=await copy(c,await check(c,2,4,1,refunded),6,'安');
    assert(version(six)>version(joined));assert(six.includes('丁收退款'));
    await at(6);
    await check(b,1,4,1,refunded);await payment(b);await check(b,1,4,2,[20200,0,-600,-19600]);
    await at(7);await check(c,2,4,2,[20200,0,-600,-19600]);await payment(c);
    await check(a,0,4,3,[19600,0,0,-19600]);await payment(a);
    const clear=await copy(c,await check(c,2,4,4,zero),0,null,true);
    assert(version(clear)>version(six));const paused=ms();
    await at(8);await latest(b,id);await editExpense(b,'[data-edit-expense="'+credit+'"]');
    assert.equal(await b.inputValue('#expense-payer'),w);await b.fill('#expense-amount','60');await fit(b);
    await shot(b,'correction');
    await at(9);await save(b);
    await c.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await c.waitForFunction(()=>document.querySelector('#edit-warning')?.textContent.includes('已过期'));
    assert.equal(await c.inputValue('#personal-copy'),'');await close(c);
    log('settled copy withdrawn after ms',ms()-paused);
    const final=await copy(c,await check(c,2,4,4,corrected),10,'丁');
    assert(version(final)>version(clear));assert(final.includes('晨 支付给 安 $70.00')&&final.includes('晨 支付给 安 $6.00'));
    await at(10);await check(a,0,4,4,corrected);await payment(a);
    await check(b,1,4,5,[0,-1000,-1000,2000]);await payment(b);
    await at(11);await check(c,2,4,6,[0,0,-1000,1000]);await payment(c);
    await at(12);for(const [n,p] of [a,b,c].entries()){
      await check(p,n,4,7,zero);await fit(p);assert.equal(await p.locator('[data-settle]').count(),0);
    }
    assert.equal(payments.reduce((v,r)=>v+r.amount,0),46000);
    log('PASS 2 clearings, $558.01, 7 transfers $460, same lodging and credit IDs',BUILD_VERSION.label,hash);
  }finally{await chrome.close();}
});
