// A trip opens immediately from the home cache. Its first directory response
// must still retire a revoked member's open receipt, without waiting for a poll.
import {run,url,register,newBook,action,click,expense,save,assert,device,close,latest,inspect,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.sourceCommit==='6b37eb3c18b04227807f4852295d388ac532a2b7';
await run(async()=>{
  const a=await device('lead',1024),b=await device('guest',390);
  await a.goto(url);await register(a,'安');await newBook(a,'雪场周末','博、晨');
  await expense(a,'18.01','北坡停车',0);await save(a);await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
  await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await latest(a,id);await b.reload();await b.waitForSelector('.journey');
  const first=Promise.withResolvers(),hold=Promise.withResolvers();
  let reads=0;
  await b.route(url+'api/books',async r=>{
    if(++reads!==1)return r.abort();
    first.resolve();await hold.promise;
    const response=await r.fetch();assert.equal((await response.json()).books.length,0);await r.fulfill({response});
  });
  try {
    await click(b,'.journey');await first.promise;
    await action(a,'manage-members');await click(a,'[data-revoke]');await click(a,'#confirm-binding');
    await a.waitForSelector('#my-identity');await close(a);
    await click(b,'.expense-row');await b.waitForSelector('#expense-detail');
    const reply=b.waitForResponse(r=>r.url()===url+'api/books');
    hold.resolve();await (await reply).finished();
    await b.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const visible=await b.isVisible('#expense-detail');
    console.log('first response, revoked detail visible',visible,'read count',reads,BUILD_VERSION.label);
    await shot(b,'revoked');assert.equal(visible,before);
    if(!before){
      assert.equal(await b.locator('.expense-row,#expense-detail,dialog[open]').count(),0);
      assert(!/北坡停车|雪场周末/.test(await b.innerText('body')));
      await inspect(b);
    }
  } finally {hold.resolve();}

  for(const kind of ['edit','photo']) {
    const x=await device('giver'+kind,1024),y=await device('member'+kind,390);
    await x.goto(url);await register(x,'安');await newBook(x,'晚到撤权','博、晨');
    await expense(x,'18.01','停车小票',0);await click(x,'.entry-extras summary');
    await x.fill('#expense-note','车牌需遮住');
    const png=await x.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
    await x.setInputFiles('#photo-file',{name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await x.waitForSelector('#photo-preview img');await save(x);await action(x,'share');await click(x,'#start-share');
    const link=await x.inputValue('#invite-link'),book=new URL(link).hash.slice(6).split('.')[0];await close(x);
    await y.goto(link);await register(y,'博');await y.getByRole('button',{name:'博',exact:true}).click();
    await y.waitForSelector('#expenses-region');await latest(x,book);
    const pending=Promise.withResolvers(),release=Promise.withResolvers();
    await y.route(url+'api/books',r=>r.abort());
    await y.route(url+'api/books/'+book+(kind==='photo'?'/photos/*':''),async r=>{
      pending.resolve();await release.promise;
      await r.fulfill({response:await r.fetch()});
    });
    await click(y,'[data-bill]');await click(y,'.bill-expense');
    await click(y,kind==='edit'?'#edit-expense':'#detail-photo');await pending.promise;
    await close(y);await y.waitForSelector('.personal-summary');
    await action(x,'manage-members');await click(x,'[data-revoke]');await click(x,'#confirm-binding');
    await x.waitForSelector('#my-identity');
    const reply=y.waitForResponse(r=>r.url().startsWith(url+'api/books/'+book));
    release.resolve();assert.equal((await reply).status(),404);
    await y.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const retained=await y.isVisible('.personal-summary');
    console.log(kind,'404 after Back, revoked bill visible',retained);assert.equal(retained,before);
    if(!before)assert(!/停车小票|晚到撤权|车牌需遮住/.test(await y.innerText('body')));
  }
});
