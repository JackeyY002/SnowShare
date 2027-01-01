// Only local handlers and in-memory DBs. Preserve the distinction between
// an old tab talking to today's handler and reverting the entire handler.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../services/sync/database.mjs';
import {handleApi} from '../services/sync/api.js';
import {priorService} from './tahoe-recovery.mjs';
import {demoState,balances,total} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {BUILD_VERSION} from '../dist/version.js';

const previous=await priorService();
const base=demoState().trips[0],members=base.members.slice(0,2);
const room={...base.expenses[0],id:'lodge',amount:10001,shares:{p1:5001,p2:5000}};
const first={...room,id:'early',kind:'refund',refundOf:'lodge',mode:'custom',amount:1201,shares:{p1:601,p2:600}};
const last={...first,id:'later',amount:1001,shares:{p1:500,p2:501}};
const fixed={...last,shares:{p1:501,p2:500}};
const snack={...room,id:'personal',amount:500,title:'热饮',shares:{p1:500}};
const cash={id:'payment',from:'p2',to:'p1',amount:4500,date:'2027-01-01'};
const book=(...expenses)=>sharedData({...base,members,expenses,transfers:[cash]});
const pair=book(room,first,last),removed=book(room,last);
console.log('Candidate',BUILD_VERSION.label,'previous local commit 05a2bbf');
for(const path of ['unrelated','changed']){
  const db=openDatabase(':memory:');
  const route='books/'+randomUUID(),user='test-'+path;
  const headers={'Content-Type':'application/json','oai-authenticated-user-id':user,
    'oai-authenticated-user-email':user+'@example.invalid'};
  async function call(serve,where,method,input,status=200,extra={}){
    const req=new Request('https://example.invalid/api/'+where,{method,headers:{...headers,...extra},
      body:input?JSON.stringify(input):undefined});
    const res=await serve(req,db);assert.equal(res.status,status,method+' '+status+' expected, got '+res.status);
    return res.json();
  }
  const put=(serve,trip,revision,status=200,writeId=randomUUID())=>
    call(serve,route,'PUT',{trip,revision,writeId},status);
  async function verify(serve,revision,expected,cents,net){
    const {trip}=await call(serve,route,'GET');
    assert.equal(trip.sync.revision,revision);assert.deepEqual(sharedData(trip),expected);
    assert.equal(total(trip),cents);assert.equal(trip.me,'p1');
    assert.deepEqual(Object.values(balances(trip)).map(m=>m.net),net);
  }
  try {
    headers['x-snowshare-account']=(await call(handleApi,'account','GET')).account;
    await call(handleApi,'account','POST',{nickname:'安'},201);
    await call(handleApi,route,'POST',{me:'p1',trip:book(room)},201);
    const saved=randomUUID();
    await put(handleApi,pair,1,200,saved);
    for(const serve of [handleApi,previous]){
      await verify(serve,2,pair,7799,[-601,601]);
      assert((await put(serve,pair,1,200,saved)).alreadySaved);
    }
    await put(handleApi,removed,2,422);
    await verify(previous,2,pair,7799,[-601,601]);
    if(path==='unrelated'){
      const appended=book(room,first,last,snack);
      await put(previous,appended,2);
      await verify(handleApi,3,appended,8299,[-601,601]);
      const result=await call(handleApi,route,'GET',undefined,200,{'x-snowshare-write':saved});
      assert.equal(result.applied,true);
      await put(handleApi,removed,2,412);
      await verify(handleApi,3,appended,8299,[-601,601]);
      const corrected=book(room,fixed,snack);
      await put(handleApi,corrected,3);
      for(const serve of [previous,handleApi])await verify(serve,4,corrected,9500,[0,0]);
      console.log('PASS unrelated previous-service save preserves credits, receipt and transfer. Missing counts require a fresh review. Corrected readback zero.');
    }else{
      await put(previous,removed,2);
      for(const serve of [previous,handleApi])await verify(serve,3,removed,9000,[-1,1]);
      console.log('LIMIT full handler downgrade permits an unadjusted refund deletion. $90 remaining, net cents -1 +1 even after returning to candidate.');
    }
  } finally {db.close();}
}
