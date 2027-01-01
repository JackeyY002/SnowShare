// A stopped import is resumed after an independent change to the first copy.
import {randomUUID} from 'node:crypto';
import {assert,run,device,url,ready,action,click,close,inspect,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {exportBackup} from '../dist/storage.js';
import {demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.5.4';
await run(async()=>{
  for(const mode of ['edit','delete','identity','shared']){
    const use=await seedBooks('resume-'+mode,0);
    const p=await device('resume-'+mode,320);
    const original=demoState().trips[0],names=['原订 <第一晚>','周日','回程'];
    const trips=names.map(name=>({...original,name,id:randomUUID()}));
    const file={name:'snow.json',mimeType:'application/json',buffer:Buffer.from(exportBackup({version:1,active:trips[0].id,trips}))};
    await p.goto(url);await p.waitForSelector('#journeys');await ready(p);
    const upload=async()=>{
      await action(p,'backup');await p.setInputFiles('#import-file',file);await p.waitForSelector('#confirm-button');
      await click(p,'#confirm-button');
    };
    let writes=0;
    await p.route('**/api/books/*',r=>r.request().method()==='POST'&&++writes===2?r.abort():r.fallback());
    await upload();await p.waitForSelector('#form-error.visible');
    assert.match(await p.innerText('#form-error'),/已核对 1 趟/);
    await p.unroute('**/api/books/*');
    const booked=(await use('books')).books;assert.equal(booked.length,1);
    const first=booked[0],path='books/'+first.id;
    const copy=(await use(path)).trip;
    if(mode==='edit')await use(path,'PUT',{trip:{...sharedData(copy),name:'另端已改，保留'},writeId:randomUUID(),revision:first.revision});
    if(mode==='delete')await use(path,'DELETE',{revision:first.revision});
    if(mode==='shared')await use(path,'PATCH',{action:'invite',revision:first.revision});
    if(mode==='identity')await use(path,'PATCH',{action:'identity',member:'p3',revision:first.revision});
    await click(p,'#confirm-button');await ready(p);
    const remaining=(await use('books')).books;
    console.log(mode,'original import interrupted after 1, remaining two restored',remaining.filter(r=>r.id!==first.id).length);
    if(before)assert.equal(remaining.length,mode==='delete'?0:1);
    else {
      await p.waitForSelector('#import-skipped');await fit(p);await shot(p,'import-'+mode);
      assert.match(await p.innerText('#import-skipped'),/原订 <第一晚>/);
      assert.match(await p.innerText('#modal'),/跳过 1 趟/);
      assert.equal(remaining.length,mode==='delete'?2:3);
      for(const book of remaining){
        const t=(await use('books/'+book.id)).trip;
        if(book.id===first.id){
          assert.notEqual(mode,'delete');
          if(mode==='edit')assert.equal(t.name,'另端已改，保留');
          else if(mode==='shared'){ assert(t.sync.shared);assert.match(await p.innerText('#modal'),/共享/); }
          else assert.equal(t.me,'p3');
        }else{
          assert(names.slice(1).some(n=>t.name===n+'（导入）'));
          assert.deepEqual(t.expenses,original.expenses);
        }
      }
      await close(p);await p.reload();await p.waitForSelector('#journeys');
      await upload();await p.waitForSelector('#import-skipped');
      assert.deepEqual((await use('books')).books,remaining);
    }
    await inspect(p);await p.context().close();
  }
});
