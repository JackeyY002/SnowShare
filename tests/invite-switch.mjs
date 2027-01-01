// Only local synthetic identity redirects. No grants or secrets in the return URL.
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,device,register,newBook,click,action,close,inspect,shot,ready} from './cloud-fixture.mjs';
const before=BUILD_VERSION.version==='2.2.6';
const as=(p,user)=>p.context().setExtraHTTPHeaders(user?{'x-fixture':user}:{});
const checkClean=async p=>{
  assert.equal(p.url(),url);
  assert(!/旧号|名单隐私|同车人/.test(await p.innerText('body')));
  await inspect(p);
};
await run(async()=>{
  const host=await device('leader'),returning=await device('right');
  await returning.goto(url);await register(returning,'新号');await newBook(returning,'我已有的旅程');
  await host.goto(url);await register(host,'队长');await newBook(host,'名单隐私','同车人');
  await action(host,'share');await click(host,'#start-share');const link=await host.inputValue('#invite-link');await close(host);
  for(const mode of ['picker','registration','expired','ordinary','mid-signup']){
    const user='former-'+mode;
    const p=await device(user,390);
    let joins=0;
    p.on('request',r=>{if(r.url().startsWith(url+'api/join/') && r.method()==='POST')joins++;});
    if(mode==='mid-signup'){
      await p.goto(url);await p.fill('#register-name','旧号');
    }else if(mode!=='registration'){
      await p.goto(url);await register(p,'旧号');
    }
    if(mode==='ordinary')await action(p,'account');
    else {
      if(mode==='expired')await p.route('**/api/join/*',r=>r.fulfill({status:401,body:''}),{times:1});
      await p.goto(link);
      await p.waitForSelector(mode==='expired'?'a.button':['registration','mid-signup'].includes(mode)?'#register-name':'#join-people');
    }
    const shouldHint=mode!=='ordinary'&&!before;
    if(mode!=='expired'){
      if(mode==='mid-signup'){
        await p.waitForFunction(()=>location.hash==='');
        assert.equal(await p.inputValue('#register-name'),'旧号');
        assert.match(await p.innerText('#registration-hint'),/加入旅程/);
      }
      const out=new URL(await p.getAttribute('a.logout','href'),url);
      const next=out.searchParams.get('return_to');
      if(mode==='mid-signup')console.log('nickname preserved, return hint',next==='/?resume=invite');
      assert.equal(next,shouldHint?'/?resume=invite':'/');
      assert(!out.href.includes(link.split('#join=')[1]));
      await p.locator('a.logout').click();
      await as(p,null);await p.goto(new URL(next,url).href);
    }
    await p.waitForSelector('a.button');await ready(p);await checkClean(p);
    const signIn=new URL(await p.getAttribute('a.button','href'),url);
    assert.equal(signIn.searchParams.get('return_to'),shouldHint?'/?resume=invite':'/');
    await as(p,'right');await p.locator('a.button').click();
    await p.waitForSelector('.journey');await ready(p);await checkClean(p);
    assert.equal(await p.locator('.journey').count(),1);
    const msg=await p.innerText('main');
    assert(msg.includes('我已有的旅程'));
    assert.equal(/重新打开朋友发来的邀请/.test(msg),shouldHint);
    assert.equal(joins,0);
    console.log('PASS simulated',mode,'guidance',shouldHint,'no auto join');
    if(mode==='picker')await shot(p,'after-switch');
    if(mode!=='ordinary'){
      await p.goto(link);await p.waitForSelector('#join-people');
      assert(await p.isVisible('button[data-join]'));await close(p);
    }
    await inspect(p);await p.context().close();
  }
});
