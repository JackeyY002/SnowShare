// Valid Cloud ledgers can together exceed one 24 MiB JSON input. Download
// from the actual page, restore in a separate account, check every cent.
import {randomUUID} from 'node:crypto';
import {assert,run,url,action,click,device,inspect,ready,modalClosed,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
import {demoState,validateState,total} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {MAX_BACKUP_BYTES} from '../dist/storage.js';
const before=BUILD_VERSION.version==='2.5.1';
const start=performance.now(),log=(...items)=>console.log(Math.round(performance.now()-start),'ms',...items);
const count=64;
await run(async()=>{
  const sample=demoState().trips[0],base=sample.expenses[0];
  const rows=Array.from({length:250},(_,i)=>({...base,id:'ride-'+i,amount:101,payer:'p1',shares:{p1:51,p2:50},title:'车费 '+(i+1),note:'雪'.repeat(500)}));
  rows.push({...rows[0],id:'refund',kind:'refund',refundOf:rows[0].id,mode:'custom',note:'',payer:'p2',amount:3,shares:{p1:2,p2:1}});
  const trip={...sample,expenses:rows};
  const original=await seedBooks('seasons',count,trip);
  const all=(await original('books')).books;assert.equal(all.length,count);
  const source=await device('seasons',390);source.setDefaultTimeout(90000);
  let downloads=0;source.on('download',()=>downloads++);
  await source.goto(url);await source.waitForSelector('.journey');
  const open=async()=>{await action(source,'backup');await action(source,'export-json');};
  const estimate=Buffer.byteLength(JSON.stringify(sharedData(trip)))*count;assert(estimate>MAX_BACKUP_BYTES);
  log('source trips',count,'rows per trip',rows.length,'approx bytes',estimate);
  await open();await fit(source);
  if(before){
    assert.match(await source.innerText('#form-error'),/24 MB/);
    assert.equal(downloads,0);await shot(source,'large-refused');
    log('BEFORE valid collection cannot download; suggested backup is the failed command');return;
  }
  const parts=source.locator('[data-backup-part]');
  await parts.first().waitFor();
  assert.equal(await parts.count(),2);assert.equal(downloads,0);
  await shot(source,'large-options');
  const first=all[0],latest=(await original('books/'+first.id)).trip;
  await original('books/'+first.id,'PUT',{trip:{...sharedData(latest),name:'更正后的旅程'},revision:first.revision,writeId:randomUUID()});
  await parts.first().click();await ready(source);
  assert.equal(downloads,0);assert.match(await source.innerText('#form-error'),/变化|重新/);
  log('stale download stopped before any files');
  if(await source.locator('[data-action=export-json]').isVisible())await action(source,'export-json');
  else {await action(source,'close-modal');await open();}
  await parts.first().waitFor();assert.equal(await parts.count(),2);
  const restored=await seedBooks('private',0);
  const target=await device('private',390);target.setDefaultTimeout(90000);
  await target.goto(url);await target.waitForSelector('#journeys');
  const seen=new Map();
  for(let i=0;i<2;i++){
    const d=source.waitForEvent('download');await parts.nth(i).click();
    const file=await d;const chunks=[];const stream=await file.createReadStream();
    for await(const bytes of stream)chunks.push(bytes);
    await file.delete();const data=Buffer.concat(chunks);
    assert(data.byteLength<=MAX_BACKUP_BYTES);assert(!data.includes('"sync"'));assert(!data.includes('#join='));
    assert(!data.includes('"account"'));assert(!data.includes('"receipts"'));
    const parsed=validateState(JSON.parse(data));
    assert(parsed.trips.some(t=>t.id===parsed.active));
    for(const t of parsed.trips){
      assert(!seen.has(t.id));seen.set(t.id,t.name);assert.equal(total(t),25247);assert.deepEqual(t.expenses,rows);
    }
    log('part',i+1,'bytes',data.byteLength,'trips',parsed.trips.length);
    await action(target,'backup');
    await target.setInputFiles('#import-file',{name:'restore-'+i+'.json',mimeType:'application/json',buffer:data});
    await ready(target);await click(target,'#confirm-button');await modalClosed(target);
    assert.equal((await restored('books')).books.length,seen.size);await inspect(target);
  }
  assert.equal(seen.size,count);assert.equal(seen.get(first.id),'更正后的旅程');assert.equal(downloads,2);
  assert(all.every(book=>seen.has(book.id)));
  const copies=(await restored('books')).books;
  const expected=new Set(Array.from(seen.values(),name=>name+'（导入）'));
  for(const row of copies){
    const other=(await restored('books/'+row.id)).trip;
    assert(!seen.has(other.id));assert(expected.delete(other.name));assert(other.sync.owner&&!other.sync.shared);
    assert.deepEqual(other.expenses,rows);assert.equal(total(other),25247);
  }
  assert.equal(expected.size,0);await inspect(source);await inspect(target);
  log('PASS complete round trip',count,'private copies',count*rows.length,'rows',count*25247,'net cents');
});
