// Time passes on a real monotonic clock. --check only rehearses the actions.
// Use frozen copies of this harness and the Worker for extended runs.
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,device,url,action,click,close,register,newBook,expense,save,ready,
  inspect,modalClosed,latest,net,bookId} from './cloud-fixture.mjs';

const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || (minutes>=60 && minutes<=360)));
const start=performance.now(), elapsed=()=>Math.round(performance.now()-start);
const log=(...msg)=>console.log(new Date().toISOString(),elapsed(),...msg);
const sha=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const worker=sha();
const stop=setTimeout(()=>{console.error('FAIL run exceeded duration allowance');process.exit(2);},(minutes+4)*60000);
stop.unref();
let last=0;
async function at(n){
  if(minutes)await sleep(Math.max(0,minutes*60000*n/18-elapsed()));
  last=n;log('phase',n);
}
const names=['安','博','晨','冬','雪','林','Kevin','Alex','明','雨','苏','凌'];
const all=names.map((_,i)=>i), first=all.slice(0,10),busA=[0,2,4,6,8,10],busB=[1,3,5,7,9,11];
const late=[1,2,4,5,6,7,8,9,10,11],returnA=[0,2,4,7,8],returnB=[1,3,5,6,9,10,11];
const expected=[],payments=[],nights=()=>Array(12).fill(0);
const money=c=>(c/100).toFixed(2);
function balances(){
  const b=nights();
  for(const [,value,payer,group] of expected){
    b[payer]+=value;
    group.forEach((person,i)=>b[person]-=Math.floor(value/group.length)+(i<value%group.length?1:0));
  }
  for(const [from,to,value] of payments){b[from]+=value;b[to]-=value;}
  assert.equal(b.reduce((a,v)=>a+v,0),0);
  return b;
}
function validate(t,i) {
  const ids=t.members.map(m=>m.id);
  assert.equal(t.me,ids[i]);assert.equal(t.currency,'USD');
  assert.deepEqual(t.members.map(m=>m.name),names);
  assert.equal(t.expenses.length,expected.length);assert.equal(t.transfers.length,payments.length);
  assert.equal(new Set([...t.expenses,...t.transfers].map(x=>x.id)).size,expected.length+payments.length);
  for(const [title,value,payer,group] of expected){
    const e=t.expenses.find(x=>x.title===title);
    assert(e);assert.equal(e.amount,value);assert.equal(e.payer,ids[payer]);
    const shares=Object.fromEntries(group.map((person,j)=>[ids[person],Math.floor(value/group.length)+(j<value%group.length?1:0)]));
    assert.deepEqual(e.shares,shares);
  }
  for(const [j,row] of t.transfers.entries()){
    const [from,to,cents]=payments[j];
    assert.deepEqual([row.from,row.to,row.amount],[ids[from],ids[to],cents]);
  }
}
async function stage(p,data){
  const [title,cents,payer,group]=data;
  await expense(p,money(cents),title,payer,group);
}
async function add(p,...data){await stage(p,data);await save(p);expected.push(data);}
const wake=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const waitFor=async(p,s)=>{await p.waitForSelector(s,{timeout:16000});await ready(p);};
async function claim(p,link,i,first=false) {
  await p.goto(link);
  if(first)await register(p,names[i]);
  await p.getByRole('button',{name:names[i],exact:true}).click();
  await waitFor(p,'#expenses-region');
}
async function pay(p,from,to,amount){
  await action(p,'transfer');
  await p.selectOption('#paid-by',{index:from});await p.selectOption('#paid-to',{index:to});
  await p.fill('#transfer-amount',money(amount));
  await click(p,'#confirm-button');await modalClosed(p);
  payments.push([from,to,amount]);
}
async function settle(p){
  for(let count=0;count<12;count++){
    const b=balances(),i=b.findIndex(x=>x<0),j=b.findIndex(x=>x>0);
    if(i===-1){assert.deepEqual(b,nights());return;}
    await pay(p,i,j,Math.min(-b[i],b[j]));
  }
  assert.fail('nonzero');
}
await run(async()=>{
  log('start',minutes,'minutes',BUILD_VERSION.label,worker);
  const a=await device('leader',1280),b=await device('driver',390),c=await device('guest',430);
  await a.goto(url);await register(a,names[0]);await newBook(a,'两辆车的周末',names.slice(1).join('、'));
  await add(a,'首晚房费',90103,0,first);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  await a.reload();await waitFor(a,'.journey');
  const id=await bookId(a);
  await claim(b,link,1,true);await claim(c,link,2,true);
  const clients=[a,b,c];
  async function readAll(){
    let prior;
    for(const [i,p] of clients.entries()){
      const t=await latest(p,id);validate(t,i);await net(p,balances());await inspect(p);
      const data=[t.sync.revision,t.members,t.expenses,t.transfers];
      if (prior)assert.deepEqual(prior,data);
      prior=data;
    }
    log('readback',expected.length,'expenses',payments.length,'payments',balances().flat().join(','));
  }
  await readAll();log('roster claimed after first night');
  await at(1);
  await latest(c,id);
  const pause=await c.context().newCDPSession(c);
  const since=elapsed();
  await pause.send('Page.setWebLifecycleState',{state:'frozen'});
  log('frozen Chrome renderer');
  await at(2);await latest(a,id);
  await add(a,'甲车去程',9303,0,busA);
  await at(3);await latest(b,id);
  await add(b,'乙车去程',7409,1,busB);
  await at(4);await pause.send('Page.setWebLifecycleState',{state:'active'});
  await wake(c);await waitFor(c,'.expense-row:has-text("乙车去程")');
  log('thaw, both car charges visible ms',elapsed()-since);
  await readAll();
  await at(5);await latest(b,id);
  const pending=['乙车停车',3411,7,busB];
  const offline=elapsed();await b.context().setOffline(true);await stage(b,pending);await click(b,'.save-expense');
  await waitFor(b,'#form-error.visible');assert.match(await b.innerText('#form-error'),/还没保存/);
  await at(6);await latest(c,id);await add(c,'次晚晚到两人',83007,2,late);
  await at(7);await latest(a,id);await add(a,'甲车停车',4307,3,busA);
  await at(8);assert.equal(await b.inputValue('#expense-amount'),money(pending[1]));
  await b.context().setOffline(false);await save(b);expected.push(pending);
  log('restored selected car ms',elapsed()-offline);await readAll();
  await at(9);await latest(c,id);
  const receipt=['雪场储物柜',2211,2,all];
  let writes=0;
  await c.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    writes++;assert((await r.fetch()).ok());return r.abort();
  });
  await stage(c,receipt);await click(c,'.save-expense');await waitFor(c,'#form-error.visible');
  expected.push(receipt);
  await at(10);await latest(a,id);await add(a,'甲车回程换乘',6743,0,returnA);
  await at(11);await save(c);assert.equal(writes,1);await c.unroute('**/api/books/*');
  await latest(b,id);await add(b,'乙车回程换乘',8933,1,returnB);
  log('read back missing receipt with a concurrent expense, writes',writes);
  await readAll();
  await at(12);await pay(a,3,0,1731);await readAll();
  await at(13);await action(c,'manage-members');await c.selectOption('#my-identity',{label:names[4]});
  await click(c,'#confirm-binding');await waitFor(c,'#modal [data-bill]');await close(c);
  validate(await latest(c,id),4);
  await action(c,'manage-members');await c.selectOption('#my-identity',{label:names[2]});
  await click(c,'#confirm-binding');await waitFor(c,'#modal [data-bill]');await close(c);
  await readAll();
  await at(14);await latest(a,id);await action(a,'manage-members');
  const buttons=a.locator('[data-revoke]');
  await buttons.nth(0).click();await click(a,'#confirm-binding');await waitFor(a,'#my-identity');await close(a);
  await wake(b);await waitFor(b,'#journeys');
  validate(await latest(c,id),2);
  await b.goto(link);await waitFor(b,'#join-retry');await close(b);
  await at(15);await action(a,'share');await waitFor(a,'#invite-link');
  const next=await a.inputValue('#invite-link');assert(next!==link);await close(a);
  await claim(b,next,1);await readAll();
  await at(16);await settle(a);await readAll();
  await at(17);await latest(b,id);await add(b,'夜间补账',1217,1,[2,5,7,11]);await readAll();
  assert.deepEqual(balances(),[0,1217,-305,0,0,-304,0,-304,0,0,0,-304]);
  await at(18);await settle(c);await readAll();
  assert.equal(worker,sha());assert(elapsed()>=minutes*60000);
  log('PASS',last,'phases, total cents',expected.reduce((s,r)=>s+r[1],0),'all zero');
});
