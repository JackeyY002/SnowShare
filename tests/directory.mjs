// Exercise the same production worker on loopback, with entirely synthetic users.
import {randomUUID} from 'node:crypto';
import {demoState} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {handleApi} from '../services/sync/api.js';
import {assert,run,url,db,device,register,newBook,action,click,ready,inspect,close,expense,save} from './cloud-fixture.mjs';

async function seed(user,count) {
  const headers={'Content-Type':'application/json','oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.invalid'};
  async function request(path,data) {
    const res=await handleApi(new Request(url+'api/'+path,{method:data?'POST':'GET',headers,body:JSON.stringify(data)}),db);
    assert(res.ok);return res.json();
  }
  headers['x-snowshare-account']=(await request('account')).account;
  await request('account',{nickname:'墨'});
  const origin=demoState().trips[0],trip=sharedData(origin);
  for(let i=0;i<count;i++)await request('books/'+randomUUID(),{trip:{...trip,name:'雪季 '+i},me:origin.me});
}
async function json(p) {
  const file=p.waitForEvent('download',{timeout:7500});
  await action(p,'export-json');
  const d=await file,stream=await d.createReadStream(),buffers=[];
  for await(const b of stream)buffers.push(b);
  await d.delete();return JSON.parse(Buffer.concat(buffers).toString());
}
async function refresh(p) {
  const done=p.waitForResponse(r=>r.url()===url+'api/books',{timeout:7000});
  await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await done;
}
await run(async()=>{
  const host=await device('host');
  await host.goto(url);await register(host,'领队');await newBook(host,'一起滑雪');
  await action(host,'share');await click(host,'#start-share');
  const link=await host.inputValue('#invite-link');await close(host);

  for(const n of [1,20,100]) {
    const user='count'+n;
    await seed(user,n);
    const p=await device(user);
    let details=0,indices=0;
    p.on('request',r=>{
      if(r.url()===url+'api/books')indices++;
      if(r.url().startsWith(url+'api/books/') && r.method()==='GET')details++;
    });
    const start=performance.now();
    await p.goto(url);await p.waitForSelector('.journey');await ready(p);
    const shown=Math.min(8,n);
    assert.equal(await p.locator('.journey').count(),shown);
    assert.equal(details,shown);assert.equal(indices,1);
    console.log('PASS first page',n,'books, detail requests',details,'index requests',indices,'local ms',Math.round(performance.now()-start));
    if(n===100) {
      await action(p,'older-trips');
      assert.equal(await p.locator('.journey').count(),16);
      assert.equal(details,16);
      await action(p,'backup');
      const data=await json(p);
      assert.equal(data.trips.length,100);
      assert.equal(new Set(data.trips.map(t=>t.id)).size,100);
      assert(data.trips.every(t=>!t.sync));
      await close(p);
      console.log('PASS all 100 trips included in export after only viewing 16');
    }
    if(n===20){
      const newcomer=await device(user);
      await newcomer.route('**/api/books*',r=>r.abort());
      await newcomer.goto(link);await newcomer.waitForSelector('#join-submit');
      assert.equal(await newcomer.inputValue('#join-name'),'墨');
      await newcomer.context().close();
      await p.route('**/api/books/*',r=>r.abort(),{times:1});
      await p.reload();await p.waitForSelector('[data-action=refresh-books]');await ready(p);
      assert.equal(await p.locator('.journey').count(),7);
      await action(p,'refresh-books');
      assert.equal(await p.locator('.journey').count(),8);
      console.log('PASS invite not blocked by history, unavailable old book does not block remaining cards');
    }
    await inspect(p);await p.context().close();
  }
  const switching=await device('count1');
  await switching.goto(url);await switching.waitForSelector('.journey');await ready(switching);
  let unlock, started, reads=0;
  const held=new Promise(done=>unlock=done), pending=new Promise(done=>started=done);
  await switching.route('**/api/books',async route=>{
    reads++;
    if(reads!==1)return route.fallback();
    const response=await route.fetch();started();await held;
    await route.fulfill({response});
  });
  await click(switching,'.journey');await pending;
  await switching.context().setExtraHTTPHeaders({});
  await switching.evaluate(()=>{
    for(let i=0;i<8;i++)document.dispatchEvent(new Event('visibilitychange'));
  });
  unlock();
  await switching.waitForSelector('a[href^="/signin-with-chatgpt"]');
  assert.equal(reads,2);
  assert(!/雪季/.test(await switching.innerText('body')));
  await inspect(switching);await switching.context().close();
  console.log('PASS eight foreground events mid-read trigger one final account check and clear the old session');
  const editor=await device('editor');
  await editor.goto(link);await register(editor,'朋友');await click(editor,'#join-submit');
  await editor.waitForSelector('#expenses-region');await editor.reload();
  await editor.waitForSelector('.journey');
  await newBook(editor,'私人行程','伙伴');
  await expense(editor,'21.30','私账',null);
  await host.reload();await host.waitForSelector('.journey');await click(host,'.journey');
  await expense(host,'10','另一团',null);await save(host);
  let requests=0;
  await editor.route('**/api/books/*',r=>{requests++;return r.fulfill({status:404,json:{error:'已无权限'}});});
  await refresh(editor);
  await editor.waitForSelector('#expense-form');
  assert.equal(await editor.inputValue('#expense-amount'),'21.30');
  assert.equal(requests,0);
  await editor.unroute('**/api/books/*');await save(editor);
  await editor.reload();await editor.waitForSelector('.journey');
  await action(editor,'new-trip');await editor.fill('#trip-name','草稿');
  await editor.fill('#trip-members','一、二、三、四、五、六、七、八、九、十、十一');
  const another=await device('editor');
  await another.goto(url);await another.waitForSelector('.journey');
  await another.locator('.journey').filter({hasText:'私人行程'}).click();
  await action(another,'backup');
  await action(host,'share');await click(host,'#disconnect');await click(host,'#confirm-button');
  const backup=await json(another);
  assert.deepEqual(backup.trips.map(t=>t.name),['私人行程']);
  assert.equal(backup.trips[0].expenses[0].amount,2130);
  await refresh(editor);
  await editor.waitForFunction(()=>document.querySelectorAll('.journey').length===1);
  assert.equal(await editor.inputValue('#trip-name'),'草稿');
  assert.match(await editor.inputValue('#trip-members'),/十、十一/);
  assert(!/一起滑雪/.test(await editor.innerText('body')));
  await inspect(editor);
  console.log('PASS unrelated revocation keeps private expense and new-trip drafts, pre-opened backup excludes revoked trip');

  // Hold the last result from the second page. A foreground signal during
  // pagination must invalidate the session even after an otherwise good read.
  const pager=await device('count20');
  await pager.goto(url);await pager.waitForSelector('.journey');await ready(pager);
  let last,release,seen=0;
  const paused=new Promise(done=>last=done), resume=new Promise(done=>release=done);
  await pager.route('**/api/books/*',async route=>{
    if(++seen!==8)return route.fallback();
    const response=await route.fetch();
    last();await resume;await route.fulfill({response});
  });
  await pager.locator('[data-action=older-trips]').click();
  await Promise.race([paused,pager.waitForFunction(()=>false,null,{timeout:6000})]);
  await pager.context().setExtraHTTPHeaders({});
  await pager.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  release();
  await pager.waitForSelector('a[href^="/signin-with-chatgpt"]');
  assert.equal(seen,8);
  assert(!/雪季/.test(await pager.innerText('body')));
  await inspect(pager);await pager.context().close();
  console.log('PASS page two does not swallow a foreground sign-out while the last detail is delayed');

  async function shareNew(user,title) {
    const page=await device(user);
    await page.goto(url);await register(page,'领队');await newBook(page,title);
    await action(page,'share');await click(page,'#start-share');
    const invite=await page.inputValue('#invite-link');await close(page);
    return {page,invite};
  }
  const a=await shareNew('hostA','周五团'),b=await shareNew('hostB','周日团');
  const skier=await device('joining');
  await skier.goto(a.invite);await register(skier,'小雪');await click(skier,'#join-submit');
  await skier.waitForSelector('#expenses-region');
  await skier.goto(b.invite);await skier.waitForSelector('#join-name');
  assert.match(await skier.innerText('main'),/周五团/);
  await skier.fill('#join-name','飞雪');
  await a.page.reload();await a.page.waitForSelector('.journey');await click(a.page,'.journey');
  const otherPhone=await device('hostA');
  await otherPhone.goto(url);await click(otherPhone,'.journey');
  await action(otherPhone,'share');await otherPhone.waitForSelector('#copy-invite');
  await action(a.page,'share');await click(a.page,'#disconnect');await click(a.page,'#confirm-button');
  await refresh(otherPhone);
  await otherPhone.waitForSelector('#copy-invite:disabled');
  assert.equal(await otherPhone.inputValue('#invite-link'),'');
  await refresh(skier);await skier.waitForSelector('#journeys');
  assert.equal(await skier.inputValue('#join-name'),'飞雪');
  assert(!/周五团/.test(await skier.innerText('body')));
  await click(skier,'#join-submit');await skier.waitForSelector('#expenses-region');
  assert.match(await skier.innerText('body'),/周日团/);
  assert.match(await skier.getAttribute('.member-link','aria-label'),/我是飞雪/);
  await skier.reload();await skier.waitForSelector('.journey');
  assert.equal(await skier.locator('.journey').count(),1);
  assert.match(await skier.innerText('body'),/周日团/);
  await inspect(skier);
  console.log('PASS stop sharing A invalidates its old link on owner device two, while joining B preserves name');
});
