import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as ledger from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {exportBackup,readBackup} from '../dist/storage.js';
import {openDatabase} from '../services/sync/database.mjs';
import {handleApi} from '../services/sync/api.js';
import {request,createTrip,readTrip,saveTrip,forgetAccount} from '../dist/sync.js';
const people=['p2','p3','p1'];
function sample(amount=1000){
  const t=ledger.demoState().trips[0];
  return {...t,id:randomUUID(),expenses:[{...t.expenses[0],amount,shares:ledger.allocate(amount,people)}],transfers:[]};
}
function make(t,cents,receiver='p2'){
  const row=t.expenses[0];
  const shares=ledger.refundShares(t,row,cents);
  return {id:randomUUID(),title:'退款',date:row.date,kind:'refund',refundOf:row.id,category:'other',mode:'custom',note:'',amount:cents,shares,payer:receiver};
}
const valid=t=>ledger.validateState({version:1,active:t.id,trips:[t]});
test('fully refund the exact original pennies in ledger order, leave older unlinked refunds as they are',async()=>{
  const t=sample();
  const old={...t.expenses[0],id:randomUUID(),kind:'refund'};
  t.expenses.push(old);
  const row=make(t,1000);
  assert.deepEqual(row.shares,{p2:334,p3:333,p1:333});t.expenses.push(row);
  valid(t);
  assert.throws(()=>make(t,1),/超过|已退/);
  const state={version:1,active:t.id,trips:[t]};
  const read=await readBackup(new Blob([exportBackup(state)]));
  assert.deepEqual(read.trips[0].expenses,t.expenses);
  assert.equal(ledger.total(t),-1000);
});
test('repeated partial refunds never exceed individual shares, including after a reversal and edits',()=>{
  for(let amount=1;amount<=75;amount++){
    const t=sample(amount),base=t.expenses[0];
    const parts=[Math.floor(amount/3),1,Math.floor(amount/6),Math.floor(amount/7)];
    let paid=0;
    for(const n of parts){
      if(!n||n+paid>amount)continue;
      const r=make(t,n);t.expenses.push(r);valid(t);paid+=n;
      const provisional=ledger.allocate(paid,people);
      for(const id of people)assert.equal(t.expenses.slice(1).reduce((s,e)=>s+e.shares[id],0),provisional[id]);
    }
    if(t.expenses.length>3){paid-=t.expenses.splice(1,1)[0].amount;}
    if(paid<amount)t.expenses.push(make(t,amount-paid));
    valid(t);
    for(const id of people){
      const sum=t.expenses.slice(1).reduce((s,e)=>s+e.shares[id],0);
      assert.equal(sum,base.shares[id]);
    }
    assert.equal(ledger.total(t),0);
  }
});
test('round-trip a weighted bill only on a full reimbursement',()=>{
  const t=sample();
  const weight={p2:1,p3:2,p1:7};
  const base=t.expenses[0]={...t.expenses[0],mode:'weights',values:weight,shares:ledger.allocate(1000,people,'weights',weight)};
  assert.throws(()=>make(t,800),/全额/);
  const refund=make(t,1000);
  assert.deepEqual(refund.shares,base.shares);
  t.expenses.push(refund);valid(t);
});
test('malformed credits, wrong beneficiary, over-credit and chains cannot enter a new backup',()=>{
  for(const patch of [{kind:'expense'},{refundOf:'missing'},{refundOf:'old-credit'},{shares:{p2:600}},{shares:{p3:200,p4:200,p1:200}}]){
    const t=sample();
    const row={...t.expenses[0],amount:600,kind:'refund',mode:'custom',refundOf:t.expenses[0].id,id:'old-credit',
      shares:{p2:200,p3:200,p1:200},...patch};
    t.expenses.push(row);
    assert.throws(()=>valid(t));
  }
});
async function setup(ctx){
  const previous=global.fetch;
  const db=openDatabase(':memory:');forgetAccount();
  ctx.after(()=>{global.fetch=previous;forgetAccount();db.close();});
  Object.defineProperty(navigator,'onLine',{configurable:true,value:true});
  global.fetch=async(path,opt)=>{
    const headers={...opt.headers,'oai-authenticated-user-id':'local-refund','oai-authenticated-user-email':'local@example.invalid'};
    return handleApi(new Request('https://example.invalid'+path,{...opt,headers}),db);
  };
  await request('account');await request('account','POST',{nickname:'安'});
  return createTrip(sample());
}
for(const action of ['deleted','changed','new-refund','unrelated','identity']){
  test('source on another device while preparing new refund: '+action,async ctx=>{
    const t=await setup(ctx),attempt=make(t,300),draft=structuredClone(t),other=structuredClone(t);
    draft.expenses.push(attempt);
    if(action==='deleted')other.expenses=[];
    if(action==='changed')other.expenses[0].payer='p3';
    if(action==='new-refund')other.expenses.push(make(t,100,'p4'));
    if(action==='unrelated')other.name='名称更新';
    if(action==='identity')await request('books/'+t.id,'PATCH',{action:'identity',member:'p2',revision:t.sync.revision});
    else await saveTrip(t,other);
    if(action==='unrelated'){
      const next=await saveTrip(t,draft);
      assert.equal(next.name,other.name);assert.deepEqual(next.expenses,draft.expenses);
    }else{
      await assert.rejects(saveTrip(t,draft),/原支出|退款|身份/);
      const fresh=await readTrip(t.id);assert.deepEqual(fresh.expenses,other.expenses);
    }
  });
}
test('server also rejects orphans, duplicate full repayment, removed link and changed principal without a client',async ctx=>{
  const t=await setup(ctx);
  const posting=(rev,rows)=>request('books/'+t.id,'PUT',{trip:{...sharedData(t),expenses:rows},revision:rev,writeId:randomUUID()});
  const r=make(t,1000),orig=t.expenses[0];
  const reject=err=>err.status===422;
  await assert.rejects(posting(1,[r]),reject);
  await assert.rejects(posting(1,[orig,r,{...r,id:randomUUID()}]),reject);
  await posting(1,[orig,r]);
  const loose={...r};delete loose.refundOf;
  await assert.rejects(posting(2,[orig,loose]),reject);
  await assert.rejects(posting(2,[{...orig,amount:1200,shares:ledger.allocate(1200,people)},r]),reject);
  assert.deepEqual((await readTrip(t.id)).expenses,[orig,r]);
  await posting(2,[orig]);
  assert.deepEqual((await readTrip(t.id)).expenses,[orig]);
});
