import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {demoState, balances} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {openDatabase} from '../services/sync/database.mjs';
import {handleApi} from '../services/sync/api.js';
function fixture(t) {
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  async function actor(id, register=true) {
    const headers={'Content-Type':'application/json'};
    if(id) Object.assign(headers,{'oai-authenticated-user-id':id,'oai-authenticated-user-email':id+'@example.invalid'});
    const call=async (path,method='GET',data,status=200,extra={})=>{
      const r=await handleApi(new Request('https://example.invalid/api/'+path,{method,headers:{...headers,...extra},body:JSON.stringify(data)}),db);
      assert.equal(r.status,status,method+' '+path.split('/')[0]+' expected '+status+' got '+r.status);
      assert.match(r.headers.get('cache-control'),/no-store/);
      return r.json();
    };
    if(id) {
      const me=await call('account');
      headers['x-snowshare-account']=me.account;
      if(register && !me.nickname) await call('account','POST',{nickname:id},201);
    }
    return call;
  }
  return {actor,db};
}
async function create(t) {
  const {actor,db}=fixture(t);
  const a=await actor('Anna'), b=await actor('Ben'), c=await actor('Chen');
  const id=randomUUID(), path='books/'+id, join='join/'+id;
  const trip=sharedData(demoState().trips[0]);
  const input={trip,me:trip.members[0].id};
  await a(path,'POST',input,201);
  const invite=async (rev=1,action='invite')=>{
    const {key}=await a(path,'PATCH',{action,revision:rev});
    return {'x-snowshare-key':key};
  };
  return {a,b,c,actor,db,id,path,join,trip,input,invite};
}
test('未登录、未注册及账号切换后均拒绝读写',async t=>{
  const {actor}=fixture(t);
  const guest=await actor(null);
  await guest('account','GET',undefined,401);
  await guest('books','GET',undefined,401);
  const first=await actor('New',false);
  await first('books','GET',undefined,403);
  await first('account','POST',{nickname:'  '},422);
  await first('account','POST',{nickname:'小安'},201);
  await first('account','POST',{nickname:'其他'},409);
  await first('books','GET',undefined,401,{'x-snowshare-account':'stale'});
  await first('account','PATCH',{nickname:'他人'},403,{origin:'https://others.invalid'});
  await first('account','PATCH',{nickname:'小安2'});
  const elsewhere=await actor('New');
  assert.equal((await elsewhere('account')).nickname,'小安2');
  await first('account','DELETE',{confirm:true});
  assert.equal((await elsewhere('account')).nickname,null);
});
test('新设备恢复私有旅程，其他账号不可读写、冒领或删除',async t=>{
  const {a,b,path,actor,id,input}=await create(t);
  const a2=await actor('Anna');
  assert.deepEqual((await a2('books')).books,[{id,revision:1}]);
  assert.equal((await a2(path)).trip.sync.owner,true);
  assert.deepEqual((await b('books')).books,[]);
  await b(path,'GET',undefined,404);
  await b(path,'PUT',{revision:1},404);
  await b(path,'DELETE',{revision:1},404);
  await b(path,'POST',input,409);
  await a('account','DELETE',{confirm:true},409);
  await a(path,'DELETE',{revision:1});
  assert.deepEqual((await a2('books')).books,[]);
  await a('account','DELETE',{confirm:true});
});
test('凭邀请只显示可选名单，一个成员只绑定一个账号，重开保留身份',async t=>{
  const {a,b,c,path,join,invite,actor}=await create(t);
  const key=await invite();
  await b(join,'GET',undefined,404);
  const pick=await b(join,'GET',undefined,200,key);
  assert.equal(pick.members.length,5);
  assert(!pick.expenses && !pick.trip);
  await b(join,'POST',{revision:2,member:'p1'},409,key);
  await b(join,'POST',{revision:2,member:'p2'},200,key);
  await c(join,'POST',{revision:2,member:'p2'},409,key);
  await c(join,'POST',{revision:3,member:'p2'},409,key);
  const other=await actor('Ben');
  assert((await other(join,'GET',undefined,200,key)).joined);
  const {trip}=await other(path);
  assert.equal(trip.me,'p2');
  assert.equal(trip.sync.owner,false);
  assert.equal((await a(path)).trip.me,'p1');
  assert(!JSON.stringify(trip).includes(key['x-snowshare-key']));
  await b(path,'PATCH',{revision:3,action:'identity',member:'p1'},409);
  await b(path,'PATCH',{revision:3,action:'identity',member:'p3'});
  assert.equal((await other(path)).trip.me,'p3');
  await b(path,'PATCH',{revision:4,action:'leave'});
  await b(path,'GET',undefined,404);
});
test('成员改不了邀请，轮换和停止共享收回访问但保留原账',async t=>{
  const {a,b,c,path,join,invite,trip}=await create(t);
  const key=await invite();
  await b(join,'POST',{revision:2,name:'林'},200,key);
  const book=(await b(path)).trip;
  assert.equal(balances(book)[book.me].net,0);
  assert.deepEqual(book.expenses,trip.expenses);
  await b(path,'PATCH',{revision:3,action:'rotate'},404);
  await b(path,'DELETE',{revision:3},404);
  await a(path,'PUT',{revision:3,trip,writeId:randomUUID()},422);
  const key2=await invite(3,'rotate');
  await b(path,'GET',undefined,404);
  await c(join,'GET',undefined,404,key);
  await c(join,'POST',{revision:4,member:'p2'},200,key2);
  await a(path,'PATCH',{action:'stop',revision:5});
  await c(path,'GET',undefined,404);
  await c(join,'GET',undefined,404,key2);
  assert.deepEqual((await a(path)).trip.expenses,trip.expenses);
});
test('无效金额、币种变更和损坏分摊不落库，写入回执防止重试覆盖',async t=>{
  const {a,path,trip,input}=await create(t);
  await a(path,'POST',input);
  const bad=structuredClone(trip);
  bad.expenses[0].amount++;
  await a(path,'PUT',{revision:1,writeId:randomUUID(),trip:bad},422);
  await a(path,'PUT',{revision:1,writeId:randomUUID(),trip:{...trip,currency:'CNY'}},422);
  await a(path,'PUT',{revision:1,writeId:randomUUID(),trip:{...trip,name:'x'.repeat(524288)}},400);
  const edit={revision:1,writeId:randomUUID(),trip:{...trip,name:'修改一'}};
  await a(path,'PUT',edit);
  await a(path,'PUT',{...edit,writeId:randomUUID()},409);
  await a(path,'PUT',{revision:2,writeId:randomUUID(),trip:{...trip,name:'修改二'}});
  await a(path,'PUT',edit);
  const result=await a(path);
  assert.equal(result.trip.name,'修改二');
  assert.equal(result.trip.sync.revision,3);
  assert(!JSON.stringify(result).includes(edit.writeId));
});
test('两人同时加入及名单变化必须重新核对，不覆盖另一个人的成员',async t=>{
  const {a,b,c,path,join,invite}=await create(t);
  const key=await invite();
  await b(join,'POST',{revision:2,name:'Ada'},200,key);
  await c(join,'POST',{revision:2,name:'李'},409,key);
  await c(join,'POST',{revision:3,name:' aDA '},422,key);
  await c(join,'POST',{revision:3,name:'李'},200,key);
  assert.deepEqual((await a(path)).trip.members.slice(-2).map(m=>m.name),['Ada','李']);
});
test('旧版仅限已注册用户用原密钥只读恢复，旧写入口关闭',async t=>{
  const {db,actor}=fixture(t);
  const user=await actor('Mig');
  const id=randomUUID(), key='5'.repeat(64);
  const hash=createHash('sha256').update(key).digest('hex');
  const old=sharedData(demoState().trips[0]);
  db.prepare('INSERT INTO shared_trips VALUES(?,?,?,?,?,?)').bind(id,hash,hash,1,JSON.stringify(old),1).run();
  await user('legacy/'+id,'GET',undefined,404);
  const extra={'x-snowshare-key':key};
  assert.deepEqual((await user('legacy/'+id,'GET',undefined,200,extra)).trip,old);
  await user('legacy/'+id,'PUT',{},404,extra);
  await user('trips/'+id,'PUT',{},404,extra);
});

test('已删除的旅程不接受迟到的创建重试，也不恢复任何访问权', async t=>{
  const {a,b,id,path,input}=await create(t);
  await a(path,'DELETE',{revision:1});
  await a(path,'POST',input,409);
  await b(path,'POST',input,409);
  assert.deepEqual((await a('books')).books,[]);
  await a(path,'GET',undefined,404);
  await a('account','DELETE',{confirm:true});
});

test('协作者可写，不能管理。换链、离开或停止共享后拒绝旧表单', async t=>{
  const {a,b,path,join,trip,invite}=await create(t);
  const key=await invite();
  await b(join,'POST',{member:'p2',revision:2},200,key);
  await b(path,'PATCH',{revision:3,action:'stop'},404);
  const edit={trip:{...trip,name:'共同出行'},revision:3,writeId:randomUUID()};
  await b(path,'PUT',edit);
  assert.equal((await a(path)).trip.name,edit.trip.name);
  await a(path,'PATCH',{action:'rotate',revision:3},409);
  await b(path,'PATCH',{action:'leave',revision:4});
  await b(path,'PUT',edit,404);
  await b(join,'POST',{member:'p2',revision:5},200,key);
  assert.equal((await b(path)).trip.members.length,trip.members.length);
  await a(path,'PATCH',{action:'stop',revision:6});
  const refusal=await b(path,'PUT',edit,404);
  assert.deepEqual(Object.keys(refusal),['error']);
  await b(path,'GET',undefined,404);
});

test('非法成员、分组、同额错配与个人分摊不能修改版本，兼容省略 values 的自定义旧账',async t=>{
  const {a,b,path,trip,input,join,invite}=await create(t);
  const broken=[
    x=>x.expenses[0].payer='absent',
    x=>x.members[0].name=x.members[1].name,
    x=>x.groups=[{id:'g',name:'car',people:['absent']}],
    x=>{x.expenses[0].shares.p1++;x.expenses[0].shares.p2--;},
    x=>Object.assign(x.expenses[0],{mode:'custom',values:{p1:'599.99',p2:'600.01'}})
  ];
  for(const breakIt of broken) {
    const bad=structuredClone(trip);
    breakIt(bad);
    await a('books/'+randomUUID(),'POST',{...input,trip:bad},422);
    await a(path,'PUT',{trip:bad,revision:1,writeId:randomUUID()},422);
    const before=(await a(path)).trip;
    assert.equal(before.sync.revision,1);
    assert.deepEqual(sharedData(before),trip);
  }
  const key=await invite();
  await b(join,'POST',{revision:2,member:'p2'},200,key);
  const legacy=structuredClone(trip);
  legacy.expenses[0].mode='custom';
  delete legacy.expenses[0].values;
  const writeId=randomUUID();
  await b(path,'PUT',{revision:3,writeId,trip:legacy});
  await a(path,'POST',input,409);
  await a(path,'PUT',{revision:4,writeId:randomUUID(),trip:{...legacy,name:'再改'}});
  const hit=await b(path,'GET',undefined,200,{'x-snowshare-write':writeId});
  assert.equal(hit.applied,true);
  assert.equal(hit.trip.sync.revision,5);
  assert(!JSON.stringify(hit).includes(writeId));
  assert(!('receipts' in hit.trip));
  assert.equal((await b(path,'GET',undefined,200,{'x-snowshare-write':randomUUID()})).applied,false);
});

test('云端上限按账号计算，满额可核对原创建，不可加入第 101 趟',async t=>{
  const {a,b,join,input,invite,trip}=await create(t);
  const key=await invite();
  let last;
  for(let i=0;i<100;i++){
    last='books/'+randomUUID();
    await b(last,'POST',input,201);
  }
  await b(last,'POST',input);
  await b('books/'+randomUUID(),'POST',input,422);
  await b(join,'POST',{member:'p2',revision:2},422,key);
  assert.equal((await b('books')).books.length,100);
  assert.equal((await a('books')).books.length,1);
  const huge={...trip,expenses:Array.from({length:640},(_,i)=>({...trip.expenses[0],id:'e'+i,note:'费'.repeat(400)}))};
  await a('books/'+randomUUID(),'POST',{...input,trip:huge},400);
  assert.equal((await a('books')).books.length,1);
});

test('发起人只释放 12 人中的一个绑定，保存账本、回执、其余十人和别团',async t=>{
  const {a,b,c,path,join,trip,invite,actor}=await create(t);
  const writeId=randomUUID();
  for(let i=7;i<=12;i++)trip.members.push({id:'p'+i,name:'团友'+i});
  await a(path,'PUT',{trip,writeId,revision:1});
  const key=await invite(2);
  const peers=[b,c];
  for(let i=4;i<=12;i++)peers.push(await actor('peer'+i));
  for(const [i,p] of peers.entries()) await p(join,'POST',{revision:i+3,member:'p'+(i+2)},200,key);
  const outsider=await actor('other');
  const extra='books/'+randomUUID();
  await b(extra,'POST',{trip,me:'p2'},201);
  const base=(await a(path)).trip;
  const revoke={action:'revoke',revision:14,member:'p2'};
  assert.equal(base.sync.claimed.length,12);
  assert.equal((await a(path,'GET',undefined,200,key)).inviteValid,true);
  assert.equal((await c(path,'GET',undefined,200,key)).inviteValid,undefined);
  assert.equal((await c(path)).trip.sync.canRevoke,undefined);
  await outsider(path,'PATCH',revoke,404);
  await b(path,'PATCH',revoke,404);
  await a(path,'PATCH',{...revoke,member:'p1'},409);
  await a(path,'PATCH',{...revoke,member:'unrelated'},409);
  await a(extra,'PATCH',revoke,404);
  assert.deepEqual((await a(path)).trip,base);
  const lead2=await actor('Anna');
  await a(path,'PATCH',revoke);
  await lead2(path,'PATCH',revoke,409);
  const after=await a(path,'GET',undefined,200,{...key,'x-snowshare-write':writeId});
  assert.equal(after.applied,true);
  assert.equal(after.inviteValid,false);
  assert.equal(after.trip.sync.revision,15);
  assert.equal(after.trip.sync.claimed.length,11);
  assert.deepEqual(sharedData(after.trip),sharedData(base));
  await b(path,'GET',undefined,404);
  await b(path,'PUT',{revision:15,trip,writeId},404);
  assert.equal((await b(extra)).trip.me,'p2');
  await outsider(join,'GET',undefined,404,key);
  await b(join,'POST',{revision:15,member:'p2'},404,key);
  for (const [i,p] of peers.entries()) if(i){
    const actual=(await p(path)).trip;
    assert.equal(actual.me,'p'+(i+2));
    assert.deepEqual(sharedData(actual),sharedData(base));
    assert.equal((await p(join,'GET',undefined,200,key)).joined,true);
  }
  const updated=await invite(15);
  assert.deepEqual((await outsider(join,'GET',undefined,200,updated)).members,[trip.members[1]]);
  await outsider(join,'POST',{revision:15,member:'p2'},200,updated);
  await lead2(path,'PATCH',{...revoke,revision:15},409);
  assert.equal((await outsider(path)).trip.me,'p2');
  assert.deepEqual(sharedData((await a(path)).trip),sharedData(base));
});

test('换人抢先提交、旧版零行更新、批事务第二句失败均不得撤销新绑定',async t=>{
  const {a,b,c,path,join,invite,db,actor}=await create(t);
  const key=await invite();
  await b(join,'POST',{revision:2,member:'p2'},200,key);
  const revoke={revision:3,member:'p2',action:'revoke'};
  const batch=db.batch.bind(db);
  // Simulate an interleaving after authorization but before the conditional batch.
  db.batch=async statements=>{
    db.batch=batch;
    await b(path,'PATCH',{revision:3,action:'identity',member:'p3'});
    await c(join,'POST',{revision:4,member:'p2'},200,key);
    return batch(statements);
  };
  await a(path,'PATCH',revoke,409);
  assert.equal((await b(path)).trip.me,'p3');
  assert.equal((await c(path)).trip.me,'p2');
  const before=(await a(path)).trip;
  const retry={...revoke,revision:5};
  // A database rejection after the seed update must roll the update back.
  db.batch=statements=>batch([statements[0],{run(){throw new Error('synthetic abort');}}]);
  await assert.rejects(a(path,'PATCH',retry),/synthetic abort/);
  db.batch=batch;
  assert.deepEqual((await a(path)).trip,before);
  const watcher=await actor('watch');
  await watcher(join,'GET',undefined,200,key);
  await a(path,'PATCH',retry);
  await c(path,'GET',undefined,404);
  await watcher(join,'GET',undefined,404,key);
  await a(path,'PATCH',{...retry,revision:6},409);
  assert.equal((await a(path)).trip.sync.revision,6);
});

test('两位互选后退出、换回和重入，发起人也能改回，旧账逐笔不动',async t=>{
  const {a,b,c,path,join,invite}=await create(t);
  const key=await invite();
  await b(join,'POST',{revision:2,member:'p3'},200,key);
  await c(join,'POST',{revision:3,member:'p2'},200,key);
  const before=sharedData((await a(path)).trip);
  await b(path,'PATCH',{revision:4,action:'identity',member:'p2'},409);
  await b(path,'PATCH',{revision:4,action:'leave'});
  await c(path,'PATCH',{revision:5,action:'identity',member:'p3'});
  await b(join,'POST',{revision:6,member:'p2'},200,key);
  await a(path,'PATCH',{revision:7,action:'leave'},404);
  await a(path,'PATCH',{revision:7,action:'identity',member:'p4'});
  await a(path,'PATCH',{revision:8,action:'identity',member:'p1'});
  for(const [i,account] of [a,b,c].entries()){
    const actual=(await account(path)).trip;
    assert.equal(actual.me,'p'+(i+1));assert.deepEqual(sharedData(actual),before);
  }
});

test('共享未关闭时不允许删除，旅程与邀请都保留',async t=>{
  const {a,b,path,join,invite}=await create(t);
  const key=await invite(),before=await a(path);
  await a(path,'DELETE',{revision:2},409);
  assert.deepEqual(await a(path),before);
  await b(join,'GET',undefined,200,key);
  await a(path,'PATCH',{revision:2,action:'stop'});
  await a(path,'DELETE',{revision:3});
  await b(join,'GET',undefined,404,key);
});

test('current old refund removal cannot turn a settled bill into a one-cent reverse payment',async t=>{
  const {actor}=fixture(t),api=await actor('Anna'),path='books/'+randomUUID();
  const trip=sharedData(demoState().trips[0]);
  const room={...trip.expenses[0],amount:10001,shares:{p1:5001,p2:5000}};
  const one={...room,id:'one',refundOf:room.id,mode:'custom',kind:'refund',amount:1201,shares:{p1:601,p2:600}};
  const two={...one,id:'two',amount:1001,shares:{p1:500,p2:501}};
  const corrected={...two,shares:{p1:501,p2:500}};
  trip.expenses=[room,one,two];
  trip.transfers=[{id:'paid',from:'p2',to:'p1',date:room.date,amount:4500}];
  await api(path,'POST',{trip,me:'p1'},201);
  const send=(revision,expenses)=>({revision,writeId:randomUUID(),trip:{...trip,expenses}});
  const harmful=send(1,[room,two]);
  const rejected=await api(path,'PUT',harmful,422);
  assert.match(rejected.error,/刷新/);
  const receipt=id=>api(path,'GET',undefined,200,{'x-snowshare-write':id});
  const unchanged=await receipt(harmful.writeId);
  assert.equal(unchanged.applied,false);assert.equal(unchanged.trip.sync.revision,1);
  assert.deepEqual(sharedData(unchanged.trip),trip);
  const amount=send(1,[room,{...one,amount:200,shares:{p1:100,p2:100}},two]);
  await api(path,'PUT',amount,422);
  const exact=send(1,[room,corrected]);await api(path,'PUT',exact);
  const settled=await receipt(exact.writeId);
  assert(settled.applied);assert.equal(balances(settled.trip).p2.net,0);
  await api(path,'PUT',send(2,trip.expenses));
  assert((await api(path,'PUT',exact)).alreadySaved);
  const restored=(await api(path)).trip;
  assert.equal(restored.sync.revision,3);assert.deepEqual(sharedData(restored),trip);
  await api(path,'PUT',send(3,[room,one]));  // Safe deletion leaves $88.00.
});

test('explicit legacy shares, prior uneven histories and a literal undo remain usable',async t=>{
  const {actor}=fixture(t),api=await actor('Ana');
  const trip=sharedData(demoState().trips[0]);
  const room={...trip.expenses[0],amount:10001,shares:{p1:5001,p2:5000}};
  const r={...room,id:'part',refundOf:room.id,kind:'refund',mode:'custom',amount:1001,shares:{p1:500,p2:501}};
  const s={...r,id:'second',amount:1000,shares:{p1:500,p2:500}};
  const u={...r,id:'third',amount:400,shares:{p1:200,p2:200}};
  const fixed={...r,id:'fixed',values:{p1:'6.01',p2:'6'},amount:1201,shares:{p1:601,p2:600}};
  for(const [old,edited] of [
    [[room,r,s,u],[room,s,u]],
    [[room,r,s,u],[room,r,s]],
    [[room,fixed,r],[room,r]],
    [[room,{...fixed,values:{}},r],[room,{...r,values:{p1:'5',p2:'5.01'}}]],
    [[room,{...fixed,refundOf:undefined},r],[room,r]]
  ]){
    const path='books/'+randomUUID();
    const start={...trip,expenses:old,transfers:[]};
    await api(path,'POST',{trip:start,me:'p1'},201);
    await api(path,'PUT',{revision:1,trip:{...start,expenses:edited},writeId:randomUUID()});
    await api(path,'PUT',{revision:2,trip:start,writeId:randomUUID()});
    assert.deepEqual((await api(path)).trip.expenses,JSON.parse(JSON.stringify(old)));
  }
});
