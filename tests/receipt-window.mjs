import {editExpense} from './cloud-fixture.mjs';
// Real browser time, including hours with a charge or a deletion left open.
// Only local, synthetic accounts. The reference totals avoid the app's ledger.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {BUILD_VERSION} from '../dist/version.js';
import {run,assert,url,device,register,newBook,expense,save,action,click,close,
  inspect,fit,shot,ready,modalClosed,bookId,latest,net} from './cloud-fixture.mjs';

const minutes=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(minutes) && (minutes===0 || minutes>=60 && minutes<=300));
const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
const log=(...args)=>console.log(new Date().toISOString(),elapsed(),...args);
const digest=data=>createHash('sha256').update(data).digest('hex');
const worker=()=>digest(readFileSync(new URL('../dist/server/index.js',import.meta.url)));
const build=worker(),old='05a2bbfcf85e80cf84ecf19a6f19e86cd8b3cc33';
let phase=0;
const timer=setTimeout(()=>{console.error('FAIL deadline',phase);process.exit(2);},(minutes+6)*60000);
timer.unref();
async function at(n) {
  assert.equal(n,phase+1);
  if(minutes)await delay(Math.max(0,minutes*60000*n/15-elapsed()));
  assert.equal(worker(),build);phase=n;log('phase',phase);
}
async function legacy(pages){
  const hits=pages.map(()=>new Set());
  for(const name of ['app','sync','entry','ledger','shared','storage','migration']){
    const body=execFileSync('git',['show',old+':dist/'+name+'.js']);
    log('legacy',name,digest(body));
    for(const [i,p] of pages.entries())await p.route('**/'+name+'.js',r=>{
      hits[i].add(name);return r.fulfill({contentType:'text/javascript',body});
    });
  }
  return ()=>hits.forEach(set=>assert.equal(set.size,7));
}
async function join(p,link,name) {
  await p.goto(link);await register(p,name);await p.getByRole('button',{name,exact:true}).click();
  await p.waitForSelector('#expenses-region');await ready(p);
}
const money=n=>(n/100).toFixed(2);
const status=async p=>{await p.waitForSelector('#form-error.visible');await ready(p);return p.innerText('#form-error');};
const opening=(p,id)=>editExpense(p,'[data-edit-expense="'+id+'"]');
const enter=async (p,id)=>{await p.goto(url);await p.waitForSelector('.journey');return latest(p,id);};
const remove=async (p,id)=>{await opening(p,id);await click(p,'[data-delete-expense]');await click(p,'#confirm-button');await modalClosed(p);};
function writes(p){
  const sent=[];
  p.on('response',r=>{if(r.request().method()==='PUT')sent.push(r.status());});
  return sent;
}
async function interrupt(p,cents,arr,delivered) {
  const ids=[],rows=[];
  await p.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    const body=r.request().postDataJSON();ids.push(body.writeId);
    rows.push(body.trip.expenses.at(-1));
    if (ids.length>1)return r.fallback();
    if(delivered)assert((await r.fetch()).ok());
    return r.abort();
  });
  await expense(p,money(cents),'停车',null,arr);
  await click(p,'.save-expense');assert.match(await status(p),/核对/);assert.equal(ids.length,1);
  return {ids,rows};
}
// Read the local receipt marker without closing the page's uncertain form.
async function receipt(p,id,attempt) {
  return p.evaluate(async({id,attempt})=>{
    const {account}=await (await fetch('/api/account')).json();
    const res=await fetch('/api/books/'+id,{headers:{'X-Snowshare-Account':account,'X-Snowshare-Write':attempt}});
    const data=await res.json();
    return [res.status,data.trip.sync.revision,data.applied];
  },{id,attempt});
}
await run(async()=>{
  log('start',minutes,BUILD_VERSION.label,build);
  const a=await device('leader',390),b=await device('second',375),c=await device('third',430);
  const stale=await device('second',320),draft=await device('second',390),fresh=await device('leader',1024);
  const all=[a,b,c,stale,draft,fresh];
  for(const p of all)p.setDefaultTimeout(16000);
  const served=await legacy([stale,draft]);
  await a.goto(url);await register(a,'安');await newBook(a,'同额停车和两车周末','博、晨、丁');
  const expected=[];
  const append=(amount,payer,party)=>expected.push({amount,payer,party});
  const add=async(amount,party)=>{
    await expense(a,money(amount),'停车',null,party);await save(a);append(amount,0,party);
  };
  await add(1800,[0,1]);await add(1800,[0,2]);
  await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');await close(a);
  await join(stale,link,'博');await a.reload();await a.waitForSelector('.journey');
  const id=await bookId(a),first=await latest(a,id),members=first.members.map(m=>m.id);
  const original=first.expenses;
  const verify=t=>{
    assert.deepEqual(t.members.map(m=>m.id),members);assert.equal(t.currency,'USD');
    assert.deepEqual(t.expenses.slice(0,2),original);assert.equal(t.transfers.length,0);
    assert.equal(t.expenses.length,expected.length);
    assert.equal(new Set(t.expenses.map(e=>e.id)).size,expected.length);
    assert(!('expenseCounts' in t) && !('receipts' in t));
    const net=[0,0,0,0];let sum=0;
    for(const [i,row] of t.expenses.entries()){
      const e=expected[i];assert.equal(row.title,'停车');assert.equal(row.amount,e.amount);
      assert.equal(row.payer,members[e.payer]);assert.equal(row.mode,'equal');
      e.id??=row.id;assert.equal(row.id,e.id);e.date??=row.date;assert.equal(row.date,e.date);
      const n=e.party.length,shares={};sum+=e.amount;net[e.payer]+=e.amount;
      for(const [j,person] of e.party.entries()){
        const share=Math.floor(e.amount/n)+(j<e.amount%n?1:0);
        shares[members[person]]=share;net[person]-=share;
      }
      assert.deepEqual(row.shares,shares);
    }
    assert.equal(net.reduce((a,b)=>a+b),0);
    log('verified rows, cents, revision, balances',expected.length,sum,t.sync.revision,...net);
    return {sum,net};
  };
  verify(first);
  await click(stale,'[data-edit-expense="'+original[1].id+'"]');await click(stale,'[data-delete-expense]');
  await enter(draft,id);await expense(draft,'7.25','停车',null,[1,3]);served();
  const staleStatus=writes(stale),draftStatus=writes(draft),heldAt=elapsed();
  await at(1);
  await join(c,link,'晨');const joined=await latest(a,id);
  assert.equal(joined.sync.revision,first.sync.revision+1);verify(joined);
  await remove(a,original[1].id);await click(a,'#restore-expense');
  await a.waitForSelector('#restore-expense',{state:'hidden'});verify(await latest(a,id));
  await enter(fresh,id);await expense(fresh,'37.14','停车',null,[0,1,2,3]);const freshStatus=writes(fresh);
  await at(2);
  await latest(c,id);
  const lost=await interrupt(c,1801,[0,2],true),lostAt=elapsed();
  const anchor=await enter(b,id);assert.equal(anchor.expenses.length,3);
  const removed=anchor.expenses[2];assert.equal(removed.amount,1801);assert.equal(removed.payer,members[2]);
  assert.deepEqual(removed,lost.rows[0]);assert.deepEqual(removed.shares,{[members[0]]:901,[members[2]]:900});
  const notSent=await interrupt(b,1901,[1,2,3],false),retryAt=elapsed();
  await latest(a,id);await remove(a,removed.id);
  verify(await latest(a,id));
  // 126 distinct named receipts, two cars and two alternating room rosters.
  for(let band=0;band<9;band++){
    await at(3+band);
    for(let j=0;j<14;j++){
      const k=14*band+j;
      await add(101+k,[[0,1],[2,3],[0,1,2],[0,1,2,3]][k%4]);
    }
    const book=await latest(a,id);verify(book);
    assert.equal(book.sync.revision,anchor.sync.revision+1+(band+1)*14);
    assert.equal(await c.inputValue('#expense-amount'),'18.01');
    assert.equal(await b.inputValue('#expense-amount'),'19.01');
  }
  await at(12);
  assert.equal((await latest(a,id)).sync.revision-anchor.sync.revision,127);
  const oldest=await receipt(c,id,lost.ids[0]);
  assert.deepEqual(oldest,[200,anchor.sync.revision+127,true]);
  await save(b);assert.equal(notSent.ids.length,3);assert.equal(new Set(notSent.ids).size,1);
  assert.deepEqual(notSent.rows,[notSent.rows[0],notSent.rows[0],notSent.rows[0]]);
  append(1901,1,[1,2,3]);const boundary=await latest(a,id);verify(boundary);
  assert.equal(boundary.sync.revision,anchor.sync.revision+128);
  assert.deepEqual(boundary.expenses.at(-1),notSent.rows[0]);
  const expired=await receipt(c,id,lost.ids[0]);
  assert.deepEqual(expired,[200,anchor.sync.revision+128,false]);
  log('exact boundary, initial request date and ID verified',oldest,expired);
  log('undelivered retry at 127, one accepted row, held ms',elapsed()-retryAt);
  await click(c,'.save-expense');assert.match(await status(c),/无法核对.*未重新提交/);
  assert.equal(lost.ids.length,1);assert.equal(await c.inputValue('#expense-amount'),'18.01');
  await shot(c,'expired');log('lost acknowledgement after deletion, no replay, held ms',elapsed()-lostAt);
  await at(13);
  await click(stale,'#confirm-button');assert.match(await status(stale),/核对/);
  await click(draft,'.save-expense');assert.match(await status(draft),/核对/);
  assert.deepEqual(staleStatus,[412]);assert.deepEqual(draftStatus,[412]);
  assert.equal(await draft.inputValue('#expense-amount'),'7.25');
  assert.deepEqual(await draft.locator('input[name=participant]').evaluateAll(list=>list.map(c=>c.checked)),[false,true,false,true]);
  await shot(draft,'old-draft');const after=await latest(a,id);
  assert.deepEqual(after.expenses,boundary.expenses);assert.equal(after.sync.revision,boundary.sync.revision);
  log('legacy requests checked, both rows and draft preserved ms',elapsed()-heldAt);
  await at(14);
  await save(fresh);append(3714,0,[0,1,2,3]);assert.deepEqual(freshStatus,[412,200]);
  const seen=await latest(b,id);verify(seen);assert(!seen.expenses.some(e=>e.amount===725 || e.id===removed.id));
  await expense(b,'7.25','停车',null,[1,3]);await save(b);append(725,1,[1,3]);
  await at(15);
  for(const p of [a,b,fresh]){
    const t=await latest(p,id),state=verify(t);
    assert.equal(state.sum,30541);assert.equal(t.sync.revision,anchor.sync.revision+130);
    assert.deepEqual(state.net,[19596,-5747,-8031,-5818]);
    assert.equal(await p.innerText('.totals span strong'),'$305.41');
    assert(!t.expenses.some(e=>e.id===removed.id));
    await net(p,state.net);
  }
  for(const p of all){await inspect(p);await fit(p);}
  log('PASS',BUILD_VERSION.label,'131 named receipts after 127/129 revision boundary',build);
});
