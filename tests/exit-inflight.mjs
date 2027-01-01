// Watch both DOM mutations and frames in the interval BEFORE a later directory
// read can clear an old account or remove a revoked journey. No account deletes.
import {assert,run,url,device,action,click,ready,close,register,newBook,expense,save,inspect,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.11';
const defer=()=>{let release;const gate=new Promise(resolve=>release=resolve);return {gate,release};};
const old=demoState().trips[0],members=[{id:'p1',name:'安'},{id:'p2',name:'旧同伴'}];
const item={...old.expenses[0],title:'私人票据',amount:7319,payer:'p1',shares:{p1:3660,p2:3659}};
async function watch(p){
  await p.evaluate(()=>{
    window.exposure={rows:false,teammate:false,amount:false,detail:false,destructive:false,frames:0};
    const sample=()=>{
      if(document.hidden)return;
      const el=document.querySelector('#modal[open]');
      const review=el?.querySelector('[data-review-book]');
      const text=el?.innerText||'';
      const read=window.exposure;
      if(review)read.rows=true;
      if(review && text.includes('旧同伴'))read.teammate=true;
      if(review && text.includes('73.19'))read.amount=true;
      if(el?.querySelector('#empty-review') && el.querySelector('#confirm-button'))read.destructive=true;
      if(document.querySelector('.exit-guide') && document.querySelector('.expense-row')?.innerText.includes('私人票据'))read.detail=true;
    };
    new MutationObserver(sample).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
    const frame=()=>{sample();window.exposure.frames++;requestAnimationFrame(frame);};
    requestAnimationFrame(frame);
  });
}
async function shared(p,mode){
  const owner=await device('owner'+mode,390);
  await owner.goto(url);await register(owner,'旧同伴');await newBook(owner,'私密雪旅','安');
  await expense(owner,'73.19','私人票据',null);await save(owner);
  await action(owner,'share');await click(owner,'#start-share');
  const link=await owner.inputValue('#invite-link');await close(owner);
  await p.goto(link);await register(p,'安');await click(p,'[data-join]');
  await p.waitForSelector('#expenses-region');await p.reload();await p.waitForSelector('.journey');
  await owner.reload();await click(owner,'.journey');await action(owner,'manage-members');
  return owner;
}
await run(async()=>{
  await seedBooks('replacement',0);
  for(const mode of ['list','detail','empty','shown-list','shown-empty','lost-list','lost-detail','offline-list','offline-empty']){
    const lost=mode.startsWith('lost'),detail=mode.endsWith('detail'),empty=mode.endsWith('empty');
    const shown=mode.startsWith('shown'),offline=mode.startsWith('offline');
    const p=await device('prior'+mode,320);
    const owner=lost?await shared(p,mode):null;
    if(!owner){
      await seedBooks('prior'+mode,empty?0:1,{...old,me:'p1',expenses:[item],transfers:[],members});
      await p.goto(url);await p.waitForSelector('#journeys');
    }
    await ready(p);await action(p,'account');
    if(detail||shown)await action(p,'delete-account');
    if(shown)await p.evaluate(()=>{window.detached=document.querySelector('#modal [data-review], #modal #confirm-button');});
    const held=defer(),release=defer(),later=defer();let blocked=0,deletes=0,skip=detail?0:1,taken=shown;
    p.on('request',r=>{if(r.method()==='DELETE')deletes++;});
    await p.route('**/api/books**',async r=>{
      const path=r.request().url(),index=path===url+'api/books';
      if(r.request().method()!=='GET')return r.fallback();
      if(!taken && (detail?!index:index) && skip--===0){
        taken=true;const response=await r.fetch();assert(response.ok());held.release();
        await release.gate;await r.fulfill({response});return;
      }
      if(taken && index){blocked++;await later.gate;}
      return r.fallback();
    });
    try{
      if(!shown){
        await p.locator(detail?'[data-review]':'#modal [data-action=delete-account]').first().click();
        await Promise.race([held.gate,new Promise((_,reject)=>setTimeout(()=>reject(Error('not held')),5500).unref())]);
      }
      await p.evaluate(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
      });
      if(owner){
        await click(owner,'[data-revoke]');await click(owner,'#confirm-binding');await owner.waitForSelector('#my-identity');
      } else await p.context().setExtraHTTPHeaders({'x-fixture':'replacement'});
      await watch(p);
      await p.evaluate(offline=>{
        if(offline)window.dispatchEvent(new Event('offline'));
        Object.defineProperty(document,'hidden',{configurable:true,value:false});
        document.dispatchEvent(new Event('visibilitychange'));
      },offline);
      release.release();await ready(p);
      await p.evaluate(()=>new Promise(ok=>{
        let n=0;const next=()=>++n===8?ok():requestAnimationFrame(next);requestAnimationFrame(next);
      }));
      await fit(p);await shot(p,'exit-held-'+mode);
      const found=await p.evaluate(()=>window.exposure);
      console.log(mode,'list,people,total,details,confirm',+found.rows,+found.teammate,+found.amount,+found.detail,+found.destructive,
        'frames',found.frames,'pending',blocked,'deletes',deletes);
      assert.equal(deletes,0);assert(found.frames>=7);
      if(before){
        assert(detail?found.detail:empty?found.destructive:found.rows&&found.teammate&&found.amount);
      }else{
        assert(!found.rows&&!found.teammate&&!found.amount&&!found.detail&&!found.destructive);
        assert.equal(await p.locator('#modal[open] [data-action=delete-account]').count(),1);
        assert(await p.locator('#modal[open] [data-exit-retry]').isVisible());
        if(shown){
          assert(await p.evaluate(()=>!!window.detached&&!window.detached.isConnected));
          await p.evaluate(()=>window.detached.click());await ready(p);
          assert.equal(deletes,0);
          assert.equal(await p.locator('#modal [data-review], #modal #confirm-button,.exit-guide').count(),0);
        }
      }
      if(!offline)assert(blocked>0);
      if(!before){
        if(mode==='lost-list'||mode==='offline-empty')await p.keyboard.press('Escape');
        else if(mode==='shown-list')await p.evaluate(()=>window.dispatchEvent(new PopStateEvent('popstate')));
        else await close(p);
        await p.waitForSelector('#modal',{state:'hidden'});
        const priorVisible=await p.evaluate(()=>!!document.querySelector('.profile-button,.journey,.ledger,[data-trip],.expense-row') ||
          /私密雪旅|雪季 1|73\.19|旧同伴/.test(document.body.innerText));
        console.log(mode,'previous page visible after dismiss',priorVisible);
        await shot(p,'exit-closed-'+mode);
        assert.equal(priorVisible,BUILD_VERSION.version==='2.7.12');
      }
    }finally{release.release();later.release();}
    if(offline)await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    if(owner){
      await p.waitForSelector('#journeys');await p.waitForFunction(()=>!document.querySelector('.journey,.exit-guide,[data-review],#empty-review'));
      await owner.context().close();
    }else await p.waitForSelector('a[href^="/signin-with-chatgpt"]');
    assert.equal(deletes,0);await inspect(p);await p.context().close();
  }
});
