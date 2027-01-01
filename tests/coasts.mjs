// One loopback Worker and one in-memory DB shared by desktop Chrome and a
// narrow WebKit client. The same instant is a different local date.
import {setTimeout as delay} from 'node:timers/promises';
import {assert,run,launchLocalChrome,url,device,register,newBook,expense,save,
  action,click,close,inspect,ready,fit,shot,modalClosed,latest,net} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
assert.equal(process.env.SNOWSHARE_BROWSER,'webkit');
const time=new Date('2027-01-01T07:30:00Z');
const day=p=>p.evaluate(()=>new Date().toLocaleDateString('sv-SE'));
const getCents=async p=>Number((await p.inputValue('#transfer-amount')).replace('.',''));
const confirm=p=>click(p,'#confirm-button');
await run(async()=>{
  const chrome=await launchLocalChrome();
  try{
    console.log('desktop',chrome.version(),BUILD_VERSION.label);
    for(const two of [false,true]){
      const a=await device('west'+two,1240,{client:chrome,timezoneId:'America/Los_Angeles'});
      const b=await device('east'+two,360,{timezoneId:'America/Denver'});
      for(const p of [a,b]){
        await p.clock.setFixedTime(time);
        await p.route('**/api/books/*',async r=>{
          await delay(r.request().method()==='PUT'?200:80);return r.fallback();
        });
      }
      await a.goto(url);await register(a,'安');await newBook(a,'两地补账','博、晨、丁');
      await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');await close(a);
      const id=new URL(link).hash.slice(6).split('.')[0];
      await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
      await b.waitForSelector('#expenses-region');
      assert.deepEqual([await day(a),await day(b)],['2026-12-31','2027-01-01']);
      const first=await latest(a,id),ids=first.members.map(m=>m.id);
      await expense(a,'18.01','停车',null,[0,1]);await expense(b,'18.01','停车',0,[0,1]);
      await save(a);const source=(await latest(a,id)).expenses[0];
      await click(b,'.save-expense');await b.waitForSelector('#compare-existing');
      const prompt=await b.innerText('.compare-rows');
      for(const word of ['2026-12-31','2027-01-01','18.01'])assert(prompt.includes(word));
      await shot(b,two?'two-receipts':'one-receipt');await fit(b);
      await click(b,two?'#compare-both':'#compare-existing');await modalClosed(b);
      const amount=two?1800:900;
      for(const p of [a,b]){
        const t=await latest(p,id);
        assert.deepEqual(t.expenses[0],source);
        assert.deepEqual(t.expenses.map(e=>e.date),two?['2026-12-31','2027-01-01']:['2026-12-31']);
        assert.equal(new Set(t.expenses.map(e=>e.id)).size,t.expenses.length);
        for(const e of t.expenses){
          assert.equal(e.payer,ids[0]);assert.equal(e.amount,1801);assert.equal(e.title,'停车');
          assert.deepEqual(e.shares,{[ids[0]]:901,[ids[1]]:900});
        }
        await net(p,[amount,-amount,0,0]);await click(p,'[data-settle]');
        assert.equal(await getCents(p),amount);await p.fill('#transfer-amount',(amount/200).toFixed(2));
      }
      await confirm(a);await modalClosed(a);
      await confirm(b);await b.waitForSelector('#form-error.visible');
      assert.match(await b.innerText('#form-error'),/待付款已变化/);
      b.once('dialog',d=>d.accept());await close(b);await modalClosed(b);
      const half=await latest(b,id);assert.equal(half.transfers.length,1);
      assert.equal(half.transfers[0].amount,amount/2);assert.equal(half.transfers[0].date,'2026-12-31');
      await net(b,[amount/2,-amount/2,0,0]);await click(b,'[data-settle]');await confirm(b);
      await b.waitForSelector('#compare-existing');await click(b,'#compare-both');await modalClosed(b);
      for(const p of [a,b]){
        const done=await latest(p,id);
        assert.deepEqual(done.expenses,half.expenses);assert.deepEqual(done.transfers[0],half.transfers[0]);
        assert.deepEqual(done.transfers.map(e=>[e.from,e.to,e.amount,e.date]),
          [[ids[1],ids[0],amount/2,'2026-12-31'],[ids[1],ids[0],amount/2,'2027-01-01']]);
        assert.notEqual(done.transfers[0].id,done.transfers[1].id);
        await net(p,[0,0,0,0]);await inspect(p);
      }
      console.log('PASS mixed engines, cross-year receipts',two?2:1,'two half payments cents',amount/2,'all zero');
      await a.context().close();await b.context().close();
    }
  }finally{await chrome.close();}
});
