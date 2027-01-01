// The recipient goes through a chat before signing in. Wait in real time and
// make sure the original host has the exact new revision before adding for them.
import {setTimeout as delay} from 'node:timers/promises';
import {assert,run,url,device,register,newBook,expense,save,action,click,close,latest,
  ready,modalClosed,net,inspect,fit,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.9';
await run(async()=>{
  const a=await device('leader',320),b=await device('payer',390);
  await a.goto(url);await register(a,'安');await newBook(a,'停车','博、晨、丁');
  await action(a,'share');await click(a,'#start-share');const invite=await a.inputValue('#invite-link');
  const id=new URL(invite).hash.slice(6).split('.')[0];
  await close(a);const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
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
  await delay(Math.max(0,40000-elapsed()));
  const waiting=elapsed();
  await b.goto(invite);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await expense(b,'18.01','',null);
  const arrival=b.waitForResponse(r=>r.request().method()==='PUT' && r.ok()).then(elapsed);
  await save(b);const accepted=await arrival;
  await a.waitForFunction(()=>document.querySelector('.settlement-summary strong')?.textContent.includes('$4.51'),undefined,{timeout:17000});
  const latency=elapsed()-accepted;await ready(a);
  const source=await latest(b,id);const ticket=source.expenses[0];assert.equal(source.expenses.length,1);
  assert.equal(reads.at(-1).sync.revision,source.sync.revision);
  assert.deepEqual(reads.at(-1).expenses,[ticket]);assert.equal(ticket.payer,source.me);
  assert.equal(await a.locator('.expense-row').count(),0);
  assert.equal(await a.getAttribute('[data-page=settlements]','aria-pressed'),'true');
  console.log('invite delay ms',waiting,'PUT ms',accepted,'host received ms',latency,'directory',polls.join(','),'revision',source.sync.revision);
  assert(waiting>=39999);await shot(a,'balance-only');
  await expense(a,'18.01','',1);await click(a,'.save-expense');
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
      assert.deepEqual(e.shares,ticket.shares);assert.equal(e.title,'支出');
    }
    await net(p,[-451,1351,-450,-450].map(n=>n*count));await inspect(p);
  }
  console.log(BUILD_VERSION.label,'host PUT',puts,'total cents',count*1801,'original retained');
});
