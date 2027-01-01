// Create only synthetic journeys, through the same local API and database as the pages.
import {randomUUID} from 'node:crypto';
import {demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {handleApi} from '../services/sync/api.js';
import {assert,url,db} from './cloud-fixture.mjs';
export async function seedBooks(user,count,source=demoState().trips[0]) {
  const headers={'x-snowshare-import':'1','Content-Type':'application/json','oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.invalid'};
  async function use(path,method='GET',data,status=200) {
    const res=await handleApi(new Request(url+'api/'+path,{method,headers,body:data?JSON.stringify(data):undefined}),db);
    assert.equal(res.status,status,path.split('/')[0]+' '+method+' response '+res.status);
    return res.json();
  }
  headers['x-snowshare-account']=(await use('account')).account;
  await use('account','POST',{nickname:'安'},201);
  const trip=sharedData(source);
  for(let i=0;i<count;i++)await use('books/'+randomUUID(),'POST',{trip:{...trip,name:'雪季 '+(i+1)},me:source.me},201);
  return use;
}
