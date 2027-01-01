// Measure the exact serialized request at the single-trip limit. Try both a
// short original member ID and a later change of identity to an 80-byte ID.
import {randomUUID} from 'node:crypto';
import {run,assert,action,click,device,url,ready,modalClosed,inspect} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {exportBackup} from '../dist/storage.js';
import {BUILD_VERSION} from '../dist/version.js';
const old=BUILD_VERSION.version==='2.5.2',limit=512*1024;
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
function exact(size,who,byTrip=false){
  const source=demoState().trips[0],base=source.expenses[0];
  const trip=sharedData(source);trip.name='夜场'+who;trip.members.push({id:'Q'.repeat(80),name:'晚到'});
  trip.expenses=Array.from({length:335},(_,i)=>({...base,id:'ride'+i,note:''}));
  const body={trip,me:source.me};let remaining=size-bytes(byTrip?trip:body);
  for(const row of trip.expenses){
    const chinese=Math.min(500,Math.floor(remaining/3));row.note='雪'.repeat(chinese);remaining-=chinese*3;
    if(remaining<3 && remaining+chinese<=500){row.note+='x'.repeat(remaining);remaining=0;break;}
  }
  assert.equal(remaining,0);assert.equal(bytes(byTrip?trip:body),size);return body;
}
await run(async()=>{
  const use=await seedBooks('cap-owner',0);
  const copy=await seedBooks('cap-copies',0);
  const p=await device('cap-copies');await p.goto(url);await p.waitForSelector('#journeys');
  async function restore(t){
    const buffer=Buffer.from(exportBackup({version:1,active:t.id,trips:[t]}));
    await action(p,'backup');await p.setInputFiles('#import-file',{name:'season.json',mimeType:'application/json',buffer});
    await ready(p);await click(p,'#confirm-button');
    const blocked=await p.isVisible('#form-error.visible');
    if(blocked)await action(p,'close-modal');
    await modalClosed(p);return blocked;
  }
  let saved=0;
  for(const [i,size] of [limit-12,limit-11,limit,limit,limit].entries()){
    const raw=i===4;if(raw&&old)continue;
    const id=randomUUID(),body=exact(size,i,raw);
    await use('books/'+id,'POST',body,201);
    if(i===3)await use('books/'+id,'PATCH',{action:'identity',member:'Q'.repeat(80),revision:1});
    const t=(await use('books/'+id)).trip;
    const blocked=await restore(t);
    console.log(raw?'trip bytes':'original request bytes',size,'identity length',t.me.length,'restore blocked',blocked);
    assert.equal(blocked,old&&i>0);
    if(!blocked){
      saved++;
      assert(!await restore(t),'retry the same unmodified file');
      const books=(await copy('books')).books;assert.equal(books.length,saved);
      const other=(await copy('books/'+books.at(-1).id)).trip;
      assert.notEqual(other.id,t.id);assert.equal(other.me,t.me);assert.deepEqual(other.expenses,t.expenses);
      assert.equal(other.name,t.name+(raw?'':'（导入）'));
      if(!old)await copy('books/'+other.id,'PUT',{trip:sharedData(other),revision:other.sync.revision,writeId:randomUUID()});
    }
  }
  if(!old){
    await use('books/'+randomUUID(),'POST',exact(limit+1,'x',true),400);
    assert.equal((await use('books')).books.length,5);
  }
  await inspect(p);console.log(old?'BEFORE envelope overflow confirmed':'PASS original cents, long member IDs, bounded trip size and replay',saved);
});
