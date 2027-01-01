import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { demoState, balances } from '../dist/ledger.js';
import { sharedData } from '../dist/shared.js';
import { exportBackup, legacySnapshot, readBackup } from '../dist/storage.js';
import { migrate,restoreBackup } from '../dist/migration.js';
import { request,forgetAccount,listTrips,createTrip } from '../dist/sync.js';
import { handleApi } from '../services/sync/api.js';
import { openDatabase } from '../services/sync/database.mjs';

const ledger='snowshare-ledger-v1',room=randomUUID(),key='a'.repeat(64);
const invite='snowshare-invite-v1:'+room;
const sha=s=>createHash('sha256').update(s).digest('hex');
const mockBook=()=>{
  const data=demoState();
  data.trips[0].name='油费与租车';
  const b=structuredClone(data.trips[0]);b.id='other';b.name='第二趟';b.currency='CAD';
  b.expenses[0].kind='refund';b.expenses[1].mode='custom';
  b.expenses[1].shares={p1:29999,p2:60001};delete b.expenses[1].values;
  b.transfers=[{id:randomUUID(),from:'p1',to:'p2',amount:1801,date:b.start}];
  data.trips.push(b);
  return data;
};
async function setup(t){
  const db=openDatabase(':memory:'), saved=new Map(),flags={id:'A',writes:0};
  const prev=global.fetch;
  t.after(()=>{db.close();global.fetch=prev;forgetAccount();delete global.localStorage;delete global.window;});
  global.localStorage={getItem:k=>saved.get(k)??null,removeItem:k=>saved.delete(k)};
  global.window={dispatchEvent:forgetAccount};
  Object.defineProperty(navigator,'onLine',{configurable:true,value:true});
  global.fetch=async (path,opt)=>{
    if (path.startsWith('/api/books/')&&opt.method==='POST'&&++flags.writes===flags.fail) throw Error('offline');
    const headers={...opt.headers,'oai-authenticated-user-id':flags.id,'oai-authenticated-user-email':'a@example.invalid'};
    return handleApi(new Request('https://example.invalid'+path,{...opt,headers}),db);
  };
  const {account}=await request('account');
  await request('account','POST',{nickname:'领队'});
  const data=mockBook();saved.set(ledger,JSON.stringify(data));
  return {db,flags,saved,account,data};
}
function verify(original,stored) {
  assert(stored.sync.owner && !stored.sync.shared);
  assert.equal(stored.me,original.me);
  assert.equal(stored.currency,original.currency);
  for (const k of ['members','expenses','transfers']) assert.deepEqual(stored[k],original[k]);
  assert.deepEqual(balances(stored),balances(original));
}
test('旧账预览不上传，第二趟中断保留原件，重试核对两份后才清理',async t=>{
  const {flags,saved,account,data}=await setup(t);
  const snapshot=legacySnapshot();
  assert.equal(flags.writes,0);assert(saved.has(ledger));
  flags.fail=2;
  await assert.rejects(migrate(account,()=>{},snapshot));
  assert.equal((await listTrips([])).length,1);assert(saved.has(ledger));
  await migrate(account,()=>{},snapshot);
  const restored=await listTrips([]);
  assert.equal(restored.length,2);assert.equal(saved.size,0);
  for(const book of data.trips) verify(book,restored.find(t=>t.name===book.name));
});
for(const stale of [false,true]) test('旧共享分叉，凭据'+(stale?'过期':'有效'),async t=>{
  const {db,saved,account,data}=await setup(t);
  const book=data.trips[0];book.sync={room};
  saved.set(invite,JSON.stringify({invite:stale?'b'.repeat(64):key}));
  saved.set(ledger,JSON.stringify(data));
  const remote={...sharedData(book),name:'另一个版本',expenses:book.expenses.slice(1)};
  db.prepare('INSERT INTO shared_trips VALUES(?,?,?,?,?,?)').bind(room,sha(key),sha(key),9,JSON.stringify(remote),42).run();
  const result=migrate(account,()=>{});
  if(stale)await assert.rejects(result,/原件已保留/);else await result;
  const books=await listTrips([]);
  assert.equal(books.length,stale?2:3);
  assert.equal(saved.size,stale?2:0);
  verify(book,books.find(t=>t.name===book.name));
  if(!stale)verify({...remote,me:book.me},books.find(t=>t.name.endsWith('（旧共享版）')));
});
for(const change of ['account','source','key']) test('迁移期间变化不删除旧源 '+change,async t=>{
  const {account,saved,flags,data}=await setup(t);
  if(change==='key'){data.trips[0].sync={room};saved.set(ledger,JSON.stringify(data));}
  await assert.rejects(migrate(account,(i)=>{
    if(i!==2)return;
    if(change==='account') flags.id='B';
    if(change==='source') saved.set(ledger,JSON.stringify(demoState()));
    if(change==='key') saved.set(invite,'changed');
  }));
  assert(saved.has(ledger));
  if(change==='key')assert.equal(saved.get(invite),'changed');
  if(change==='source')assert.equal(saved.get(ledger),JSON.stringify(demoState()));
});
test('文件导入不影响原旅程，断点重试与重新选同文件均不重复，排除旧邀请',async t=>{
  const {account,flags,data}=await setup(t);
  const original=await createTrip({...data.trips[0],id:randomUUID()});
  data.trips[0].sync={key};data.trips[1].accessKey=key;
  const json=exportBackup(data);assert(!json.includes(key));
  await assert.rejects(readBackup(new Blob(['broken'])),/有效/);
  const backup=await readBackup(new Blob([json]));
  flags.fail=3;
  await assert.rejects(restoreBackup(account,backup,()=>{}),/已核对 1 趟，还有 1 趟/);
  for(let i=0;i<2;i++) await restoreBackup(account,backup,()=>{});
  const restored=await listTrips([]);assert.equal(restored.length,3);
  assert.deepEqual(restored.find(t=>t.id===original.id),original);
  for(const b of backup.trips)verify(b,restored.find(t=>t.name===b.name+'（导入）'));
});

test('满额时先认出本账号变更过的同一副本，跳过后继续核对其余已存在的旅程',async t=>{
  const {account,data}=await setup(t);
  for(let i=0;i<98;i++)await createTrip({...data.trips[0],id:randomUUID()});
  const previous=[];
  await restoreBackup(account,data,entry=>previous.push(entry));
  assert.equal(previous.length,2);
  const first=previous[0];
  await request('books/'+first.id,'PUT',{trip:{...sharedData(first),name:'已改名'},revision:first.sync.revision,writeId:randomUUID()});
  const checked=[],skipped=[];
  await restoreBackup(account,data,entry=>checked.push(entry.id),i=>skipped.push(i));
  assert.deepEqual(skipped,[1]);assert.deepEqual(checked,[previous[1].id]);
  const books=(await request('books')).books;assert.equal(books.length,100);
  assert.equal((await request('books/'+first.id)).trip.name,'已改名');
  await assert.rejects(createTrip({...data.trips[0],id:randomUUID()}),e=>e.status===422);
});

test('再次导入保留已共享的副本，不把它作为私人旅程打开',async t=>{
  const {account,data,flags}=await setup(t);
  const saved=[];
  await restoreBackup(account,data,row=>saved.push(row));
  const original=saved[0],path='books/'+original.id;
  const link=await request(path,'PATCH',{action:'invite',revision:original.sync.revision});
  const owner=flags.id;
  flags.id='second-reader';forgetAccount();await request('account');await request('account','POST',{nickname:'同车人'});
  const member=original.members.find(m=>m.id!==original.me).id;
  const join='join/'+original.id;
  const options=await request(join,'GET',undefined,link.key);
  await request(join,'POST',{member,revision:options.revision},link.key);
  flags.id=owner;forgetAccount();await request('account');
  const shared=(await request(path)).trip;assert(shared.sync.shared);assert(shared.sync.claimed.includes(member));
  assert.deepEqual(sharedData(shared),sharedData(original));
  const kept=[],skipped=[];
  const active=await restoreBackup(account,data,row=>kept.push(row.id),n=>skipped.push(n));
  assert.deepEqual(skipped,[1]);assert.deepEqual(kept,[saved[1].id]);
  assert.notEqual(active,original.id);assert.equal((await request('books')).books.length,2);
  assert.deepEqual((await request(path)).trip,shared);
});
