import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uid} from 'node:crypto';
import {demoState, MAX_PHOTO_BYTES,hasDescription} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {exportBackup,readBackup} from '../dist/storage.js';
import {openDatabase} from '../services/sync/database.mjs';
import {handleApi} from '../services/sync/api.js';
import {memoryBucket} from './photo-bucket.mjs';

// A synthetic 4x4 white canvas with no ancillary blocks.
const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAAEAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AB//Z','base64');
const header=token=>({'x-snowshare-photo':token});
const remove=token=>({'x-snowshare-remove':token});
const entry=(trip,first={})=>({...trip,expenses:[{...trip.expenses[0],...first},...trip.expenses.slice(1)]});
const clear=trip=>{const copy=entry(trip);delete copy.expenses[0].photo;return copy;};
const write=(trip,revision,writeId=uid())=>({trip,revision,writeId});
async function setup(t,legacy=false) {
  const db=openDatabase(':memory:'),bucket=memoryBucket();
  t.after(()=>db.close());
  const id=uid(), path='books/'+id;
  async function actor(name) {
    const headers=name?{'oai-authenticated-user-id':name,'oai-authenticated-user-email':name+'@example.invalid'}:{};
    async function call(route,method='GET',input,status=200,extra={},file,store=bucket) {
      let body=input && Buffer.from(JSON.stringify(input));
      const type=file?{'content-type':'application/octet-stream','x-snowshare-json-bytes':String(body.length)}:{'content-type':'application/json'};
      if (file) body=Buffer.concat([body,file]);
      const r=await handleApi(new Request('https://example.invalid/api/'+route,{method,headers:{...headers,...type,...extra},body}),db,store);
      assert.equal(r.status,status,method+' '+route.split('/')[0]+' '+r.status);
      assert.match(r.headers.get('cache-control'),/no-store/);
      if (r.headers.get('content-type')==='image/jpeg') {
        assert.match(r.headers.get('cache-control'),/private/);
        assert.equal(r.headers.get('cross-origin-resource-policy'),'same-origin');
        assert.equal(r.headers.get('x-content-type-options'),'nosniff');
        return Buffer.from(await r.arrayBuffer());
      }
      return r.json();
    }
    if(name) {
      headers['x-snowshare-account']=(await call('account')).account;
      await call('account','POST',{nickname:name},201);
    }
    return call;
  }
  const a=await actor('alpha'),b=await actor('bravo'),guest=await actor();
  const trip=sharedData(demoState().trips[0]);
  if (legacy) trip.expenses[0].title='支出';
  const input={me:'p1',trip};
  await a(path,'POST',input,201,legacy?{'x-snowshare-import':'1'}:{});
  const link=async(revision=1)=>{
    const {key}=await a(path,'PATCH',{action:'invite',revision});
    await b('join/'+id,'POST',{revision:(await read()).sync.revision,member:'p2'},200,{'x-snowshare-key':key});
  };
  const token=uid(), photo=path+'/photos/e1', attach=entry(trip,{photo:token,note:'团内备注'});
  const revoke=revision=>a(path,'PATCH',{action:'revoke',revision,member:'p2'});
  const read=async()=> (await a(path)).trip;
  return {a,b,guest,path,trip,token,photo,attach,link,revoke,read,bucket,db};
}
test('描述规则只对新记录生效，历史占位账可编辑，删除后仅精确原单可撤销',async t=>{
  const {a,path,trip,read}=await setup(t,true);
  for(const title of ['','   ','\u200B','支出','支　出','A'.repeat(81)]){
    assert(!hasDescription(title));
    const more={...trip,expenses:[...trip.expenses,{...trip.expenses[0],id:'later',title}]};
    await a(path,'PUT',write(more,1),422);
  }
  const edited=entry(trip,{note:'旧单可补充'});
  await a(path,'PUT',write(edited,1));
  const gone={...edited,expenses:edited.expenses.slice(1)};
  await a(path,'PUT',write(gone,2));
  await a(path,'PUT',write(entry(edited,{note:'篡改'}),3),422);
  await a(path,'PUT',write(edited,3));
  assert.deepEqual(sharedData(await read()),edited);
  const renamed=entry(edited,{title:'木屋'});
  await a(path,'PUT',write(renamed,4));
  await a(path,'PUT',write(edited,5),422);
});
test('小票与账本一起确认，回执重放、同号竞争、导入及跨旅程不能覆盖或重用对象',async t=>{
  const {a,b,guest,path,trip,token,photo,attach,read,bucket}=await setup(t);
  const first=write(attach,1);
  await a(path,'PUT',first,422);
  await a(path,'PUT',first,422,{},jpeg,null);
  await a(path,'PUT',first,422,{},Buffer.alloc(128));
  await a(path,'PUT',first,400,{},Buffer.alloc(MAX_PHOTO_BYTES+1));
  await a(path,'PUT',first,400,{'x-snowshare-json-bytes':'0'},jpeg);
  await b(path,'PUT',first,404,{},jpeg);
  assert.equal(bucket.writes,0);
  bucket.failPut=true;
  await a(path,'PUT',first,422,{},jpeg);
  assert.deepEqual(sharedData(await read()),trip);
  bucket.failPut=false;
  await a(path,'PUT',first,200,{},jpeg);
  assert.equal((await a(path,'PUT',first,200,{},jpeg)).alreadySaved,true);
  assert.equal(bucket.writes,2);
  const actual=await read();
  assert.deepEqual(sharedData(actual),attach);
  assert(!JSON.stringify(actual).includes('receipts/'));
  assert.equal(bucket.objects.size,1);
  await guest(photo,'GET',undefined,401,header(token));
  await b(photo,'GET',undefined,404,header(token));
  await a(photo,'GET',undefined,401,{...header(token),'x-snowshare-account':'other'});
  await a(photo,'GET',undefined,403,{...header(token),origin:'https://other.invalid'});
  await a(photo,'GET',undefined,410,header(uid()));
  await a(path+'/photos/e2','GET',undefined,410,header(token));
  assert.deepEqual(await a(photo,'GET',undefined,200,header(token)),jpeg);
  const other='books/'+uid();
  await a(other,'POST',{trip:attach,me:'p1'},422,{'x-snowshare-import':'1'});
  await a(other,'POST',{trip,me:'p1'},201);
  await a(other+'/photos/e1','GET',undefined,410,header(token));
  await a(other,'PUT',write(attach,1),422);
  await a(path,'PUT',write(trip,2),422);
  await a(path,'PUT',write(entry(attach,{photo:uid()}),2),422,remove(uid()),jpeg);
  const update=entry(attach,{note:'新的备注'});
  await a(path,'PUT',write(update,2));
  assert.equal(bucket.writes,2);
  const exported=exportBackup({version:1,active:actual.id,trips:[actual]});
  assert(!exported.includes(token));assert(exported.includes('团内备注'));
  const input={version:1,active:actual.id,trips:[actual]};
  const clean=await readBackup(new Blob([JSON.stringify(input)]));
  assert(!clean.trips[0].expenses[0].photo);assert.equal(actual.expenses[0].photo,token);
  await a(path,'DELETE',{revision:3},503,{},undefined,null);
  await a(path,'DELETE',{revision:3});
  assert.equal(bucket.objects.size,0);
  await a(photo,'GET',undefined,404,header(token));
});
test('读到一半撤权，旧用户拿不到照片。替换上传途中撤权，账和图都保留原件',async t=>{
  const {a,b,path,token,photo,attach,link,revoke,read,bucket}=await setup(t);
  await link();
  await b(path,'PUT',write(attach,3),200,{},jpeg);
  const key=[...bucket.objects.keys()][0];
  bucket.beforeRead=()=>revoke(4);
  await b(photo,'GET',undefined,404,header(token));
  bucket.beforeRead=null;
  await b(path,'PUT',write(clear(attach),5),404,remove(token));
  await b(path,'PUT',write(attach,5),404,{},jpeg);
  await link(5);
  const rev=(await read()).sync.revision;
  bucket.afterPut=()=>revoke(rev);
  const replacement=entry(attach,{photo:uid(),note:'已变动'});
  await b(path,'PUT',write(replacement,rev),409,remove(token),jpeg);
  assert.deepEqual([...bucket.objects.keys()],[key]);
  assert.deepEqual(sharedData(await read()),attach);
  assert.deepEqual(await a(photo,'GET',undefined,200,header(token)),jpeg);
});
test('并发替换只保留胜者，已开始的旧图片读取失效，撤掉照片不改余分',async t=>{
  const {a,b,path,token,photo,attach,link,read,bucket}=await setup(t);
  await link();
  await a(path,'PUT',write(attach,3),200,{},jpeg);
  const next=uid(),winner=entry(attach,{photo:next});
  bucket.beforeRead=async()=>{
    bucket.beforeRead=null;
    bucket.afterPut=async()=>{
      bucket.afterPut=null;
      await b(path,'PUT',write(winner,4),200,remove(token),jpeg);
    };
    await a(path,'PUT',write(entry(attach,{photo:uid()}),4),409,remove(token),jpeg);
  };
  await a(photo,'GET',undefined,410,header(token));
  assert.deepEqual(sharedData(await read()),winner);assert.equal(bucket.objects.size,1);
  await b(path,'PUT',write(clear(winner),5),200,remove(next));
  assert.deepEqual(sharedData(await read()),clear(winner));assert.equal(bucket.objects.size,0);
  await b(photo,'GET',undefined,410,header(next));
});
test('同一个请求两次交错抵达，落库一次且失败方不会清掉成功方的文件',async t=>{
  const {a,path,token,photo,attach,read,bucket}=await setup(t);
  const same=write(attach,1);
  bucket.afterPut=async()=>{
    bucket.afterPut=null;
    await a(path,'PUT',same,200,{},jpeg);
  };
  await a(path,'PUT',same,409,{},jpeg);
  assert.equal((await read()).sync.revision,2);assert.equal(bucket.objects.size,1);
  assert.deepEqual(await a(photo,'GET',undefined,200,header(token)),jpeg);
});
