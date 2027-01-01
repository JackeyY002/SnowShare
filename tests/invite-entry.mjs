// Run only with the loopback Sites fixture and synthetic identities.
import {assert,run,url,click,action,close,inspect,device,register,newBook,expense,ready,fit} from './cloud-fixture.mjs';

await run(async()=>{
  const owner=await device('organizer');
  await owner.goto(url);await register(owner,'领队');
  const invite=async(title,names='')=>{
    await newBook(owner,title,names);
    await action(owner,'share');await click(owner,'#start-share');
    const link=await owner.inputValue('#invite-link');
    await close(owner);await owner.reload();await owner.waitForSelector('#journeys');
    return link;
  };
  const first=await invite('双板周六');
  const second=await invite('单板周日','小鹿、阿雪');

  const guest=await device(null,320);
  await guest.goto(url);await guest.waitForSelector('a.button');
  assert.equal(await guest.getAttribute('a.button','target'),'_top');
  await guest.goto(first);
  await guest.waitForSelector('a.button[target="_blank"]');
  assert.equal(guest.url(),url);
  assert.match(await guest.innerText('main'),/登录后选择/);
  assert(!/双板周六|领队/.test(await guest.innerText('body')));
  const dest=await guest.getAttribute('a.button','href');
  assert(!dest.includes(first.split('.').at(-1)) && !dest.includes('join='));
  await fit(guest);await inspect(guest);
  await guest.context().setExtraHTTPHeaders({'x-fixture':'friend'});
  // Simulate an initially suspended source tab, losing the first six ready signals.
  await guest.context().addInitScript(()=>{
    const send=BroadcastChannel.prototype.postMessage;
    let remaining=6;
    BroadcastChannel.prototype.postMessage=function(data){
      if(this.name.startsWith('resume-') && data==='ready' && remaining-->0)return;
      return send.call(this,data);
    };
  });
  const next=guest.context().waitForEvent('page',{timeout:7000});
  await guest.getByRole('link',{name:'注册雪伴账号'}).click();
  const friend=await next;friend.setDefaultTimeout(9000);
  await friend.waitForSelector('#register-name');
  assert.match(await friend.innerText('#registration-hint'),/加入旅程/);
  await register(friend,'小鹿');
  await friend.waitForSelector('#join-submit');
  assert.equal(await friend.innerText('#modal-title'),'加入旅程');
  assert.equal(await friend.inputValue('#join-name'),'小鹿');
  assert.match(await friend.innerText('#modal'),/双板周六/);
  assert.equal(friend.url(),url);
  await fit(friend);await inspect(friend);
  console.log('PASS same-tab login invitation, delayed handoff, empty roster and prefilled nickname');

  let posts=0,reads=0;
  await friend.route('**/api/join/*',async r=>{
    if(r.request().method()!=='POST')return r.fallback();
    posts++;
    const res=await r.fetch();assert(res.ok());await r.abort();
  });
  await friend.route('**/api/books/*',r=>reads++===0?r.abort():r.fallback());
  await click(friend,'#join-submit');
  await friend.waitForSelector('#join-retry');
  assert.equal(await friend.locator('#join-submit').count(),0);
  await click(friend,'#join-retry');
  await friend.waitForSelector('#expenses-region');
  assert.equal(posts,1);
  assert.equal(await friend.locator('.member-tag').count(),2);
  await friend.unroute('**/api/books/*');await friend.unroute('**/api/join/*');
  await friend.goto(first);await ready(friend);
  await friend.waitForSelector('#expenses-region');
  await owner.reload();await owner.waitForSelector('.journey');
  assert.match(await owner.locator('.journey').filter({hasText:'双板周六'}).innerText(),/2 人/);
  console.log('PASS lost join response plus failed readback, one membership and one POST');

  await expense(friend,'12.30','雪场停车',null);
  await friend.goto(second);
  await friend.waitForFunction(()=>!location.hash);
  assert.equal(await friend.inputValue('#expense-amount'),'12.30');
  assert.equal(await friend.locator('#join-people').count(),0);
  await saveAndInspect(friend);
  await friend.getByRole('button',{name:'小鹿',exact:true}).click();
  await friend.waitForSelector('#expenses-region');await ready(friend);
  await friend.reload();await friend.waitForSelector('.journey');
  assert.equal(await friend.locator('.journey').count(),2);
  assert.match(await friend.locator('.journey').filter({hasText:'双板周六'}).innerText(),/12\.30/);
  assert.match(await friend.locator('.journey').filter({hasText:'单板周日'}).innerText(),/0\.00/);
  await inspect(friend);
  console.log('PASS opening a second invitation during editing preserves draft and original trip');

  const signup=await device('other',390);
  await signup.goto(url);await signup.fill('#register-name','阿雪');
  await signup.goto(second);await signup.waitForFunction(()=>!location.hash);
  assert.equal(await signup.inputValue('#register-name'),'阿雪');
  assert.match(await signup.innerText('#registration-hint'),/加入旅程/);
  await click(signup,'#account-form button');await signup.waitForSelector('#join-people');
  assert.equal(await signup.locator('[data-join]').count(),1);
  await signup.getByRole('button',{name:'阿雪',exact:true}).click();
  await signup.waitForSelector('#expenses-region');await ready(signup);
  await inspect(signup);await fit(signup);
  console.log('PASS registration in progress preserves the typed name and excludes taken names');

  const fallback=await device(null,390);
  await fallback.addInitScript(()=>Object.defineProperty(window,'BroadcastChannel',{value:undefined}));
  await fallback.goto(first);await fallback.waitForSelector('a.button');
  assert.equal(await fallback.getAttribute('a.button','target'),'_top');
  await fallback.context().setExtraHTTPHeaders({'x-fixture':'fallback'});
  await fallback.locator('a.button').click();await fallback.waitForSelector('#register-name');
  assert.match(await fallback.innerText('#registration-hint'),/重新打开/);
  await register(fallback,'回到邀请');
  assert.match(await fallback.innerText('main'),/重新打开朋友发来的邀请/);
  await fallback.goto(first);await fallback.waitForSelector('#join-submit');
  await click(fallback,'#join-submit');await fallback.waitForSelector('#expenses-region');
  assert.equal(await fallback.locator('.member-tag').count(),3);
  await inspect(fallback);
  console.log('PASS without BroadcastChannel, login explains how to return without storing the invitation');

  async function saveAndInspect(page) {
    await click(page,'.save-expense');
    await page.waitForSelector('#join-people');
    assert.match(await page.innerText('#modal'),/单板周日/);
  }
});
