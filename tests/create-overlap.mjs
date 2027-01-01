// Combine two ambiguous deliveries under the same creation ID.
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,device,action,click,inspect,modalClosed,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
const before=BUILD_VERSION.version==='2.2.6';
await run(async()=>{
  for(const mode of ['second-saved','changed-back','late-at-limit']){
    const overlap=mode==='late-at-limit',count=overlap?99:1;
    const call=await seedBooks(mode,count);
    const p=await device(mode,390);
    await p.goto(url);await p.waitForSelector('.journey');await action(p,'new-trip');
    await p.fill('#trip-name','原名称');await p.fill('#trip-members','博');
    let posts=0,id,first,readFail=false;
    await p.route('**/api/books/*',async r=>{
      const req=r.request();
      if(req.method()==='POST') {
        posts++;
        if(posts===1) {
          id=req.url().split('/').at(-1);first=req.postDataJSON();return r.abort();
        }
        assert.equal(req.url(),url+'api/books/'+id);
        if(overlap)await call('books/'+id,'POST',first,201);
        else readFail=true;
      }else if(req.method()==='GET'&&readFail){
        readFail=false;return r.abort();
      }
      await r.fallback();
    });
    await click(p,'#create-trip');await p.waitForSelector('#form-error.visible');
    await p.fill('#trip-name','第二名称');await p.fill('#trip-members','晨');
    await click(p,'#create-trip');await p.waitForSelector('#form-error.visible');
    const stored=(await call('books/'+id)).trip;
    assert.equal(stored.name,overlap?'原名称':'第二名称');
    assert.deepEqual(stored.members.map(m=>m.name),['安',overlap?'博':'晨']);
    if(!overlap){
      if(mode==='changed-back'){await p.fill('#trip-name','原名称');await p.fill('#trip-members','博');}
      await click(p,'#create-trip');
    }
    const closed=!(await p.isVisible('#trip-form'));
    const issue=closed?'':await p.innerText('#form-error');
    await shot(p,mode);
    const warned=/已创建/.test(issue);
    console.log(mode,'opened',closed,'warned',warned,'misleading quota',/100/.test(issue));
    if(before){
      if(overlap)assert.match(issue,/100/);
      else if(mode==='changed-back')assert(closed);
      else assert(warned);
    } else {
      if(mode==='second-saved')assert(closed);
      else{
        assert(warned && !closed);assert(!/100/.test(issue));
        assert.equal(await p.inputValue('#trip-name'),overlap?'第二名称':'原名称');
        await click(p,'#create-trip');
      }
      await modalClosed(p);
      assert.equal(await p.innerText('.book-title'),stored.name);
    }
    assert.equal(posts,2);assert.equal((await call('books')).books.length,count+1);
    assert.deepEqual((await call('books/'+id)).trip,stored);
    await inspect(p);await p.context().close();
  }
});
