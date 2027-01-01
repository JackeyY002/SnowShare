// Exercise 2.0.11 and the candidate against the same ephemeral, synthetic DB.
// Never load real data or allow a service import from a remote URL.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {balances} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {openDatabase} from '../services/sync/database.mjs';
import {handleApi} from '../services/sync/api.js';

const baseline='05a2bbfcf85e80cf84ecf19a6f19e86cd8b3cc33';
export async function priorService(){
  // Resolve the entire old service from its own commit, including both pure modules.
  const read=path=>execFileSync('git',['show',baseline+':'+path],{encoding:'utf8'});
  const asModule=code=>'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
  let source=read('services/sync/api.js');
  for(const name of ['ledger','shared']){
    const path='dist/'+name+'.js';
    assert(source.includes('../../'+path));
    source=source.replaceAll('../../'+path,asModule(read(path)));
  }
  assert(!source.includes('../../dist/'));
  return (await import(asModule(source))).handleApi;
}

export async function checkRecovery(snapshot,expected){
  const previous=await priorService();
  let serve=handleApi;
  const db=openDatabase(':memory:');
  const book=sharedData(snapshot);
  const ids=book.members.map(m=>m.id);
  const id=randomUUID(),path='books/'+id,join='join/'+id;
  async function session(user){
    const headers={'Content-Type':'application/json','oai-authenticated-user-id':user,
      'oai-authenticated-user-email':user+'@example.invalid'};
    async function call(route,method='GET',input,status=200,extra={}){
      const request=new Request('https://example.invalid/api/'+route,
        {method,headers:{...headers,...extra},body:input&&JSON.stringify(input)});
      const res=await serve(request,db);
      assert.equal(res.status,status,method+' '+route.split('/')[0]+' expected '+status+', got '+res.status);
      return res.json();
    }
    const account=await call('account');
    headers['x-snowshare-account']=account.account;
    if(!account.nickname)await call('account','POST',{nickname:user},201);
    return call;
  }
  async function check(who,index,revision){
    const {trip}=await who(path);
    assert.equal(trip.me,ids[index]);
    assert.equal(trip.sync.revision,revision);
    assert.deepEqual(sharedData(trip),book);
    const b=balances(trip);
    assert.deepEqual(ids.map(i=>b[i].net),expected);
  }
  try {
    const lead=await session('lead'),friend=await session('friend'),peer=await session('peer');
    await lead(path,'POST',{trip:book,me:ids[0]},201);
    const invite=async revision=>({'x-snowshare-key':(await lead(path,'PATCH',{action:'invite',revision})).key});
    const old=await invite(1);
    await friend(join,'POST',{member:ids[1],revision:2},200,old);
    await peer(join,'POST',{member:ids[5],revision:3},200,old);
    await check(friend,1,4);
    await friend(path,'PATCH',{action:'identity',member:ids[2],revision:4});
    await check(friend,2,5);
    await lead(path,'PATCH',{action:'revoke',member:ids[2],revision:5});
    const fresh=await invite(6);
    assert(fresh['x-snowshare-key']!==old['x-snowshare-key']);
    for(serve of [handleApi,previous,handleApi]){
      const again=await session('friend');
      await again(path,'GET',undefined,404);
      await friend(path,'PUT',{trip:book,revision:6,writeId:randomUUID()},404);
      await again(join,'GET',undefined,404,old);
      await again(join,'POST',{member:ids[2],revision:6},404,old);
      await again(join,'GET',undefined,200,fresh);
      await check(peer,5,6);await check(lead,0,6);
    }
    await friend(join,'POST',{member:ids[2],revision:6},200,fresh);
    await check(lead,0,7);await check(friend,2,7);await check(peer,5,7);
    console.log('PASS Tahoe copy, identity, revoke, previous service, forward, renewed invitation, unchanged expenses/transfers',book.expenses.length,book.transfers.length);
  } finally {db.close();}
}
