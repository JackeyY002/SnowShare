import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, demoState, uid } from '../dist/ledger.js';
import { sharedData } from '../dist/shared.js';
import { openDatabase } from '../services/sync/database.mjs';
import { handleApi } from '../services/sync/api.js';
import { request, saveTrip, readTrip, createTrip, forgetAccount } from '../dist/sync.js';

async function setup(t) {
  const db = openDatabase(':memory:');
  const prev = global.fetch;
  forgetAccount();
  const flags = {drop:'', attempts:0};
  t.after(()=>{db.close();global.fetch=prev;forgetAccount();});
  Object.defineProperty(navigator,'onLine',{configurable:true,value:true});
  global.fetch = async (path,options)=>{
    const headers={...options.headers,'oai-authenticated-user-id':'test','oai-authenticated-user-email':'test@example.invalid'};
    const writing=options.method==='PUT';
    if (writing) flags.attempts++;
    if (writing && flags.drop==='before') throw Error('not delivered');
    const result=await handleApi(new Request('https://example.invalid'+path,{...options,headers}),db);
    if (writing && flags.drop==='after' && result.ok) throw Error('lost reply');
    return result;
  };
  await request('account');
  await request('account','POST',{nickname:'A'});
  const trip=demoState().trips[0];
  const base=await createTrip({...trip,id:uid(),expenses:[],transfers:[]});
  const write = async (change)=>{
    const current=await readTrip(base.id);
    change(current);
    await request('books/'+base.id,'PUT',{trip:sharedData(current),revision:current.sync.revision,writeId:uid()});
  };
  return {flags,base,write,db,expense:trip.expenses[0],payment:{from:'p2',to:'p1',date:trip.start,amount:4000,id:uid()}};
}
for (const key of ['expenses','transfers']) {
  test(key+' receipt lost at r2, another device deletes at r3, retry must keep r3', async t=>{
    const {flags,base,write,expense,payment}=await setup(t);
    const draft={...base,[key]:[key==='expenses'?expense:payment]};
    const intent={};
    flags.drop='after';
    await assert.rejects(saveTrip(base,draft,intent));
    flags.drop='';
    assert.equal((await readTrip(base.id)).sync.revision,2);
    await write(trip=>trip[key]=[]);
    const latest=await saveTrip(base,draft,intent);
    assert.deepEqual([latest.sync.revision, latest[key].length],[3,0]);
    assert.equal(flags.attempts,2);
  });
}

for(const key of ['expenses','transfers']) {
  test(key+' retries check for later edits, independent identical payments and changed input',async t=>{
    const {flags,base,write,expense,payment}=await setup(t);
    const row=key==='expenses'?expense:payment;
    const draft={...base,[key]:[row]}, intent={};
    flags.drop='after';
    await assert.rejects(saveTrip(base,draft,intent),{unknown:true});
    flags.drop='';
    const extra={...row,id:uid()};
    await write(trip=>trip[key].push(extra));
    const edited={...draft,name:'新名字'};
    await assert.rejects(saveTrip(base,edited,intent),/输入有变化/);
    const both=await saveTrip(base,draft,intent);
    assert.deepEqual(both[key],[row,extra]);
    assert.equal(flags.attempts,2);
    const pending={};
    const next={...both,name:'再次修改'};
    flags.drop='after';
    await assert.rejects(saveTrip(both,next,pending));
    flags.drop='';
    await write(trip=>{
      trip.name='更新';
      if (key==='expenses') trip[key][0].title='已调整';
      else trip[key][0].amount=2000;
    });
    const fresh=await saveTrip(both,next,pending);
    assert.equal(fresh.name,'更新');
    assert.equal(fresh.sync.revision,5);
    assert.equal(key==='expenses'?fresh[key][0].title:fresh[key][0].amount,key==='expenses'?'已调整':2000);
  });
  test(key+' delivery failed, retry once against a newer unrelated change',async t=>{
    const {flags,base,write,expense,payment}=await setup(t);
    const draft={...base,[key]:[key==='expenses'?expense:payment]}, intent={};
    flags.drop='before';
    await assert.rejects(saveTrip(base,draft,intent),{unknown:true});
    flags.drop='';
    await write(trip=>trip.name='其他编辑');
    const fresh=await saveTrip(base,draft,intent);
    assert.equal(fresh.sync.revision,3);
    assert.equal(fresh.name,'其他编辑');
    assert.deepEqual(fresh[key],draft[key]);
  });
  test(key+' expired receipt never replays a deleted record',async t=>{
    const {flags,base,write,expense,payment}=await setup(t);
    const draft={...base,[key]:[key==='expenses'?expense:payment]},intent={};
    flags.drop='after';
    await assert.rejects(saveTrip(base,draft,intent));
    flags.drop='';
    for(let i=0;i<128;i++) await write(trip=>{trip.name='更新'+i;trip[key]=[];});
    await assert.rejects(saveTrip(base,draft,intent),/无法核对/);
    const current=await readTrip(base.id);
    assert.equal(current.sync.revision,130);
    assert.deepEqual(current[key],[]);
  });
}

test('两端编辑或改删同笔时保留服务器先写版本',async t=>{
  const {base,write,expense}=await setup(t);
  await write(trip=>trip.expenses.push(expense));
  const first=await readTrip(base.id);
  await write(trip=>trip.expenses[0].title='先保存');
  const edit={...first,expenses:[{...expense,title:'晚保存'}]};
  await assert.rejects(saveTrip(first,edit),/未覆盖/);
  await assert.rejects(saveTrip(first,{...first,expenses:[]}),/未覆盖/);
  assert.equal((await readTrip(base.id)).expenses[0].title,'先保存');
  await write(trip=>trip.expenses=[]);
  await assert.rejects(saveTrip(first,edit),/未覆盖/);
  assert.deepEqual((await readTrip(base.id)).expenses,[]);
});
for (const keep of [false,true]) test('两端同时记 40，核对后保留'+(keep?'两':'一')+'笔，期间第三人记账',async t=>{
  const {base,write,expense,payment}=await setup(t);
  const mine={...base,transfers:[payment]};
  const other={...payment,id:uid()};
  await write(trip=>trip.transfers.push(other));
  let prompts=0;
  const oldWindow=global.window;
  t.after(()=>{global.window=oldWindow;});
  global.window={confirm:()=>{prompts++;return keep;}};
  const fetch=global.fetch;
  global.fetch=async (path,opt)=>{
    const result=await fetch(path,opt);
    if(opt.headers['X-Snowshare-Write'] && !prompts) await write(trip=>trip.expenses.push(expense));
    return result;
  };
  await saveTrip(base,mine);
  const latest=await readTrip(base.id);
  assert.equal(prompts,1);
  assert.deepEqual(latest.expenses,[expense]);
  assert.deepEqual(latest.transfers,keep?[other,payment]:[other]);
});

test('a recycled display name cannot silently move a charge to a different person',async t=>{
  const {base,write,expense}=await setup(t);
  const payer=base.members.find(m=>m.id===expense.payer);
  await write(trip=>{
    trip.members.find(m=>m.id===payer.id).name='改过的昵称';
    trip.members.push({id:uid(),name:payer.name});
  });
  await assert.rejects(saveTrip(base,{...base,expenses:[expense]}),/核对名单/);
  assert.equal((await readTrip(base.id)).expenses.length,0);
});

test('an unrelated roster edit still merges with an independent charge',async t=>{
  const {base,write,expense}=await setup(t);
  await write(trip=>trip.members.push({id:uid(),name:'补名'}));
  const trip=await saveTrip(base,{...base,expenses:[expense]});
  assert.equal(trip.members.at(-1).name,'补名');
  assert.equal(trip.expenses[0].id,expense.id);
});

for (const drop of ['before','after']) {
  test('switch identity after '+drop+' delivery, never restore the old draft or a deleted expense',async t=>{
    const {flags,base,write,expense}=await setup(t);
    const intent={},draft={...base,expenses:[expense]};
    flags.drop=drop;
    await assert.rejects(saveTrip(base,draft,intent));
    flags.drop='';
    await request('books/'+base.id,'PATCH',{action:'identity',member:'p2',revision:drop==='before'?1:2});
    if(drop==='after') {
      await write(b=>b.expenses=[]);
      const replies=flags.attempts;
      const fresh=await saveTrip(base,draft,intent);
      assert.equal(flags.attempts,replies);assert.equal(fresh.me,'p2');
      assert.equal(fresh.expenses.length,0);assert(intent.reviewed);
    } else {
      await assert.rejects(saveTrip(base,draft,intent),/身份/);
      assert.equal((await readTrip(base.id)).expenses.length,0);
    }
  });
}

// A native confirmation can remain open while a different member changes
// the original record. The reviewed ID, and not just its amount, matters.
for (const key of ['expenses','transfers']) for(const action of ['remove','replace','keepBoth','edit','identity','unrelated','recheckOffline']){
  test(key+' verify the record again after duplicate decision: '+action,async t=>{
    const {base,write,expense,payment,flags}=await setup(t);
    const local=key==='expenses'?expense:payment;
    const twin={...local,id:uid()};
    const input={...base,[key]:[local]},intent={};
    await write(trip=>trip[key].push(twin));
    let prompts=0,intervened=false,offline=action==='recheckOffline';
    const oldWindow=global.window,oldFetch=global.fetch;
    t.after(()=>{global.window=oldWindow;});
    global.window={confirm:()=>{prompts++;return action==='keepBoth';}};
    global.fetch=async (path,opt)=>{
      if(offline && prompts && opt.method==='GET')throw Error('simulated offline');
      const reply=await oldFetch(path,opt);
      if(!intervened && opt.headers['X-Snowshare-Write']){
        intervened=true;
        if(action==='identity')await request('books/'+base.id,'PATCH',{action:'identity',member:'p2',revision:2});
        else if(!offline)await write(t=>{
          if(action==='unrelated')t.name='补记后';
          else if(action==='replace')t[key][0].id=uid();
          else if(action==='edit'){
            if(key==='expenses')t[key][0].title='已修正';
            else t[key][0].amount=3900;
          } else t[key]=[];
        });
      }
      return reply;
    };
    if(action==='unrelated'){
      const result=await saveTrip(base,input,intent);
      assert.equal(result.name,'补记后');assert.deepEqual(result[key],[twin]);assert(intent.reviewed);
    } else if(offline){
      await assert.rejects(saveTrip(base,input,intent),/云端|联网/);
      assert(!intent.reviewed);offline=false;const attempts=flags.attempts;
      const result=await saveTrip(base,input,intent);
      assert.deepEqual(result[key],[twin]);assert(intent.reviewed);assert.equal(flags.attempts,attempts);
    } else {
      await assert.rejects(saveTrip(base,input,intent),/已变|重新核对|已修改/);
      assert(!intent.reviewed);
      const latest=await readTrip(base.id);
      assert(!latest[key].some(row=>row.id===local.id));
      if(['remove','keepBoth'].includes(action))assert.deepEqual(latest[key],[]);
      if(action==='identity')assert.equal(latest.me,'p2');
    }
    assert.equal(prompts,1);
  });
}

for(const key of ['expenses','transfers'])for(const path of ['back-cancelled','back-same','third','both-third','unrelated']){
  test(key+' on-screen comparison: '+path,async t=>{
    const {base,write,expense,payment,flags}=await setup(t);
    const local=key==='expenses'?expense:payment;
    const twin={...local,id:uid()},input={...base,[key]:[local]},intent={};
    await write(trip=>trip[key].push(twin));
    let seen;
    const submit=()=>saveTrip(base,input,intent,true);
    await assert.rejects(submit,e=>(seen=e.comparison)?.row.id===twin.id);
    if(!path.startsWith('back'))intent.comparison={...seen,keep:path==='both-third'};
    if(path==='back-cancelled')await write(t=>t[key]=[]);
    if(path.endsWith('third'))await write(t=>t[key].push({...local,id:uid()}));
    const attempts=flags.attempts;
    if(path==='back-same'){
      await assert.rejects(submit,e=>e.comparison?.row.id===twin.id);
      assert.equal(flags.attempts,attempts,'no PUT to reopen a choice');
    }else if(path==='unrelated'){
      await write(t=>t.name='雪友周末');
      const fresh=await submit();
      assert.equal(fresh.name,'雪友周末');assert.deepEqual(fresh[key],[twin]);
    }else{
      await assert.rejects(submit,/撤销|相似记录|重新核对/);
      const actual=(await readTrip(base.id))[key];
      assert.equal(actual.length,path==='back-cancelled'?0:2);
      assert(!actual.some(item=>item.id===local.id));
      if(path!=='both-third')assert.equal(flags.attempts,attempts);
    }
  });
}

for (const field of ['expenses','transfers']) for(const keep of [true,false]) for(const when of ['earlier','during','unrelated']){
  test(field+' compare with existing ID, '+when+', keep='+keep,async t=>{
    const {base,expense,payment,write}=await setup(t);
    const local=field==='expenses'?{...expense,title:'加油',amount:8401,shares:allocate(8401,['p1','p2','p3'])}:payment;
    const original={...local,id:uid()};
    const change=e=>{
      e.amount--;
      if(e.shares)e.shares=allocate(e.amount,Object.keys(e.shares));
    };
    if(when!=='earlier')change(original);
    await write(t=>t[field].push(original));
    const viewed=await readTrip(base.id);
    const input={...viewed,[field]:[...viewed[field],local]};
    const first={...local,id:uid()};
    await write(t=>t[field].push(first));
    const intent={};
    const save=()=>saveTrip(viewed,input,intent,true);
    await assert.rejects(save,e=>e.comparison?.row.id===first.id);
    intent.comparison.keep=keep;
    await write(t=>{
      if(when==='during')t[field][0]={...local,id:original.id};
      else if(when==='unrelated')change(t[field][0]);
      else t.name='另一晚';
    });
    if(when==='during')await assert.rejects(save,/相似记录|重新核对/);
    else await save();
    const fresh=await readTrip(base.id);
    assert.equal(fresh[field].length,keep&&when!=='during'?3:2);
    assert.equal(fresh[field].filter(e=>e.id===local.id).length,keep&&when!=='during'?1:0);
  });
}

for(const keep of [false,true])for(const mutation of ['older','another','same','gone']){
  test('manual transfer checks the displayed set of matching receipts '+mutation+' keep='+keep,async t=>{
    const {flags,base,payment,write}=await setup(t);
    const first={...payment,id:uid()},second={...payment,id:uid()},third={...payment,id:uid()};
    await write(s=>s.transfers.push(first));
    const original=await readTrip(base.id),draft={...original,transfers:[first,payment]};
    await write(s=>s.transfers.push(second));
    const intent={},save=()=>saveTrip(original,draft,intent,true);
    const previous=flags.attempts;
    await assert.rejects(save,e=>e.comparison?.row.id===second.id && e.comparison.priorCount===2);
    assert.equal(flags.attempts,previous);
    intent.comparison.keep=keep;
    await write(s=>{
      if(mutation==='older')s.transfers[0].amount-=1;
      if(mutation==='another')s.transfers.push(third);
      if(mutation==='same')s.name='另改标题';
      if(mutation==='gone')s.transfers.pop();
    });
    const sent=flags.attempts;
    if(mutation==='same'){
      await save();const updated=await readTrip(base.id);
      assert.equal(updated.name,'另改标题');
      assert.deepEqual(updated.transfers,keep?[first,second,payment]:[first,second]);
      assert.equal(flags.attempts,sent+(keep?2:0));
    } else {
      await assert.rejects(save,/重新核对|变更|撤销/);
      assert(!(await readTrip(base.id)).transfers.some(e=>e.id===payment.id));
    }
  });
}

test('an old client cannot retry a delayed deletion across delete and undo, existing receipts still win',async t=>{
  const {base,write,expense,payment}=await setup(t);
  const path='books/'+base.id;
  await write(s=>s.expenses.push(expense));
  const opened=await readTrip(base.id),before=sharedData(opened);
  const removal={trip:{...before,expenses:[]},revision:opened.sync.revision,writeId:uid()};
  await request(path,'PUT',removal);
  const gap=await readTrip(base.id);
  await request(path,'PUT',{trip:before,revision:gap.sync.revision,writeId:uid()});
  const reviewed=await request(path,'PUT',removal);
  assert.equal(reviewed.alreadySaved,true);
  await assert.rejects(request(path,'PUT',{...removal,writeId:uid()}),e=>e.status===422 && /核对/.test(e.message));
  const stale={...removal,writeId:uid(),trip:{...before,transfers:[payment]}};
  await assert.rejects(request(path,'PUT',stale),e=>e.status===409);
  const latest=await readTrip(base.id);assert.deepEqual(sharedData(latest),before);
  assert.equal(latest.sync.revision,opened.sync.revision+2);
});

test('old deletes across restore survive intervening edits, ordinary additions still rebase',async t=>{
  const {base,write,expense,payment}=await setup(t);
  const path='books/'+base.id;
  await write(s=>s.expenses.push(expense));
  const opened=await readTrip(base.id),before=sharedData(opened);
  const requestFromOld=trip=>request(path,'PUT',{trip,revision:opened.sync.revision,writeId:uid()});
  await write(s=>s.expenses=[]);
  await write(s=>s.expenses.push(expense));
  const extra={...expense,id:uid()};
  await write(s=>s.expenses.push(extra));
  await write(s=>{s.transfers.push(payment);s.name='另一晚';});
  await assert.rejects(requestFromOld({...before,expenses:[]}),e=>e.status===422 && /核对/.test(e.message));
  await assert.rejects(requestFromOld({...before,name:'旧页改名'}),{status:409});
  await assert.rejects(requestFromOld({...before,expenses:[expense,{...expense,id:uid()}]}),{status:409});
  const latest=await readTrip(base.id);
  assert.deepEqual(latest.expenses,[expense,extra]);assert.deepEqual(latest.transfers,[payment]);
  assert.equal(latest.sync.revision,opened.sync.revision+4);
  assert(!('expenseCounts' in latest));assert(!('expenseCounts' in latest.sync));
});

test('a row born after an old editor opened is not a deletion and count history has a bound',async t=>{
  const {base,write,expense}=await setup(t);
  const path='books/'+base.id,prior=sharedData(base);
  const attempt=trip=>request(path,'PUT',{trip,revision:base.sync.revision,writeId:uid()});
  for(let i=0;i<129;i++){
    await write(t=>{t.expenses=i%2?[]:[expense];});
    if(i===2 || i===126)await assert.rejects(attempt(prior),{status:409});
  }
  // No count is reliable beyond the receipt window. An old page must stop.
  await assert.rejects(attempt(prior),{status:412});
  const addition={...expense,id:uid()};
  await assert.rejects(attempt({...prior,expenses:[addition]}),{status:412});
  assert.deepEqual((await readTrip(base.id)).expenses,[expense]);
  const newRow={...addition,title:'另外一张',amount:102,shares:allocate(102,['p1','p2'])};
  const merged=await saveTrip(base,{...base,expenses:[newRow]});
  assert.deepEqual(merged.expenses,[expense,newRow]);
});

test('a removal losing the conditional write also stops an old auto-merging editor',async t=>{
  const {base,write,expense,db}=await setup(t);
  await write(s=>s.expenses.push(expense));
  const opened=await readTrip(base.id);
  const prepare=db.prepare.bind(db);
  let changed=false;
  db.prepare=sql=>{
    if(!changed && sql.startsWith('UPDATE journeys SET body=')){
      changed=true;
      prepare('UPDATE journeys SET revision=revision+1 WHERE id=?').bind(base.id).run();
    }
    return prepare(sql);
  };
  await assert.rejects(request('books/'+base.id,'PUT',{
    trip:{...sharedData(opened),expenses:[]},revision:opened.sync.revision,writeId:uid(),
  }),{status:412});
  assert(changed);assert.deepEqual((await readTrip(base.id)).expenses,[expense]);
});

for(const missingSecondRead of [false,true]){
  test('a late first write expires between retry check and rebase, interrupted read '+missingSecondRead,async t=>{
    const {flags,base,write,expense}=await setup(t);
    const draft={...base,expenses:[expense]},intent={};
    flags.drop='before';
    await assert.rejects(saveTrip(base,draft,intent),{unknown:true});
    flags.drop='';
    const fetch=global.fetch;
    let block=true,disconnect=false;
    global.fetch=async (path,options)=>{
      if(block && options.method==='PUT'){
        block=false;
        // The initial request is finally accepted after the retry saw no receipt.
        assert.equal(JSON.parse(options.body).writeId,intent.writeId);
        assert((await fetch(path,options)).ok);
        for(let i=0;i<128;i++)await write(t=>{t.expenses=[];t.name='更新 '+i;});
        disconnect=missingSecondRead;
      }else if(disconnect && options.method==='GET'){
        disconnect=false;throw Error('lost second lookup');
      }
      return fetch(path,options);
    };
    const retry=async()=>{
      const t=await saveTrip(base,draft,intent);
      console.log('unexpected retry after expiry, rows and revision',t.expenses.length,t.sync.revision);
    };
    if(missingSecondRead)await assert.rejects(retry,/无法连接/);
    await assert.rejects(retry,/无法核对.*未重新提交/);
    await assert.rejects(retry,/无法核对.*未重新提交/);
    const fresh=await readTrip(base.id);assert.equal(fresh.sync.revision,130);assert.deepEqual(fresh.expenses,[]);
  });
}

for(const arrived of [true,false]) {
  test('at exactly 128 revisions only a positive receipt resolves, delivered='+arrived,async t=>{
    const {flags,base,write,expense}=await setup(t);
    const draft={...base,expenses:[expense]},intent={};
    flags.drop=arrived?'after':'before';
    await assert.rejects(saveTrip(base,draft,intent),{unknown:true});flags.drop='';
    for(let i=0;i<128-Number(arrived);i++)await write(t=>{t.expenses=[];t.name='收据 '+i;});
    const mark=await request('books/'+base.id,'GET',undefined,undefined,intent.writeId);
    assert.equal(mark.applied,arrived);assert.equal(mark.trip.sync.revision,129);
    const attempts=flags.attempts;
    if(arrived)assert.deepEqual((await saveTrip(base,draft,intent)).expenses,[]);
    else await assert.rejects(saveTrip(base,draft,intent),/无法核对.*未重新提交/);
    assert.equal(flags.attempts,attempts);
    const book=await readTrip(base.id);assert.equal(book.sync.revision,129);assert.deepEqual(book.expenses,[]);
  });
}
