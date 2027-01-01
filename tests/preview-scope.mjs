// A stale rejection must retire its own journey only. A new invitation or
// renewed membership can already be open on this page when the packet arrives.
import {run,url,register,newBook,action,click,expense,save,assert,device,close,latest,modalClosed,ready,inspect,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.sourceCommit==='c2b7d4c8882e46ba047b990a46100eb953eedaf3';
async function invite(p) {
  await action(p,'share');
  if(await p.isVisible('#start-share'))await click(p,'#start-share');
  await p.waitForSelector('#invite-link');
  const link=await p.inputValue('#invite-link');await close(p);return link;
}
async function enter(p,link,registerFirst=false) {
  await p.goto(link);if(registerFirst)await register(p,'博');
  await p.getByRole('button',{name:'博',exact:true}).click();
  await modalClosed(p);await p.waitForSelector('#expenses-region');await ready(p);
}
await run(async()=>{
  for(const renew of [false,true]){
    const a=await device('lead'+renew,1050),b=await device('guest'+renew,390);
    await a.goto(url);await register(a,'安');
    await newBook(a,'周日新旅程','晨');const next=await invite(a);
    await a.reload();await a.waitForSelector('.journey');
    await newBook(a,'周六旧账本','博、晨');await expense(a,'18.01','周六停车',0);
    await click(a,'.entry-extras summary');
    const png=await a.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
    await a.setInputFiles('#photo-file',{name:'test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await a.waitForSelector('#photo-preview img');await save(a);
    const link=await invite(a),id=new URL(link).hash.slice(6).split('.')[0];
    await enter(b,link,true);await latest(a,id);await latest(b,id);
    const pause=Promise.withResolvers(),release=Promise.withResolvers(),arrived=Promise.withResolvers(),send=Promise.withResolvers();
    await b.route(url+'api/books',r=>r.abort());
    await b.route('**/photos/*',async r=>{
      pause.resolve();await release.promise;
      const response=await r.fetch();assert.equal(response.status(),404);arrived.resolve();
      await send.promise;await r.fulfill({response});
    });
    await click(b,'.expense-row');await click(b,'#detail-photo');await pause.promise;
    await close(b);await modalClosed(b);
    await action(a,'manage-members');await click(a,'[data-revoke]');await click(a,'#confirm-binding');
    await a.waitForSelector('#my-identity');await close(a);
    release.resolve();await arrived.promise;
    if(renew){
      await enter(b,await invite(a));await click(b,'.expense-row');await b.waitForSelector('#expense-detail');
    }else{
      await b.goto(next);await b.waitForSelector('#join-other');await click(b,'#join-other');
      await b.fill('#join-name','想保留的昵称草稿');
    }
    const receipt=b.waitForResponse(r=>r.url().includes('/photos/'));
    send.resolve();await (await receipt).finished();
    await b.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
    const kept=await b.isVisible(renew?'#expense-detail':'#join-name');
    console.log('delayed 404',renew?'renewed membership':'unrelated invitation','preserved',kept,BUILD_VERSION.label);
    assert.equal(kept,renew||!before);
    if(!renew&&!before){
      assert.equal(await b.inputValue('#join-name'),'想保留的昵称草稿');
      assert(!/周六旧账本|周六停车/.test(await b.innerText('body')));
      await shot(b,'unrelated-invite');await close(b);await modalClosed(b);
    }
    await inspect(b);
  }
});
