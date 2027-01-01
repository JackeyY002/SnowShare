// Compare fresh page loads against the same in-memory dataset on the same machine.
import {randomUUID} from 'node:crypto';
import {demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {handleApi} from '../services/sync/api.js';
import {assert,run,url,db,device,ready} from './cloud-fixture.mjs';

await run(async()=>{
  for(const n of [1,20,100]){
    const user='directory'+n;
    const headers={'Content-Type':'application/json','oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.invalid'};
    async function call(path,data) {
      const r=await handleApi(new Request(url+'api/'+path,{method:data?'POST':'GET',headers,body:JSON.stringify(data)}),db);
      assert(r.ok);return r.json();
    }
    headers['x-snowshare-account']=(await call('account')).account;
    await call('account',{nickname:'云'});
    const item=demoState().trips[0];
    for(let i=0;i<n;i++)await call('books/'+randomUUID(),{trip:{...sharedData(item),name:'雪山 '+i},me:item.me});
    const p=await device(user);
    let details=0,index=0;
    p.on('request',r=>{
      if(r.url()===url+'api/books') index++;
      if(r.url().startsWith(url+'api/books/')) details++;
    });
    const times=[];
    for(let i=0;i<31;i++){
      details=index=0;
      const start=performance.now();
      await p.goto(url);
      await p.waitForSelector('.journey');await ready(p);
      if(i)times.push(Math.round(performance.now()-start));
      assert.equal(await p.locator('.journey').count(),Math.min(8,n));
      assert.equal(details,Math.min(8,n));assert.equal(index,1);
    }
    times.sort((a,b)=>a-b);
    console.log(JSON.stringify({n,details,index,runs:times.length,median:(times[14]+times[15])/2,p95:times[28],times}));
    await p.context().close();
  }
});
