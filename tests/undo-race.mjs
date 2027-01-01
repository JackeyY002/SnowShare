import {editExpense} from './cloud-fixture.mjs';
// Two different registered accounts, including a stale request from before
// the remove/restore cycle and a draft started while a charge was absent.
import {randomUUID} from 'node:crypto';
import {sharedData} from '../dist/shared.js';
import {execFileSync} from 'node:child_process';
import {run,assert,url,click,action,device,register,modalClosed,expense,save,ready,bookId,latest,
  net,inspect,fit,shot,close} from './cloud-fixture.mjs';
import {allocate,demoState,total} from '../dist/ledger.js';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.0',older=BUILD_VERSION.version==='2.7.1';
const base=demoState().trips[0],members=base.members.slice(0,4).map((m,i)=>({...m,name:['安','博','晨','丁'][i]}));
const row=(id,person)=>({...base.expenses[0],amount:1800,payer:'p1',id,date:'2026-12-31',
  title:'支出',shares:allocate(1800,['p1',person]),note:''});
const purchases=[row('first','p2'),row('second','p3')];
const remove=async p=>{
  await editExpense(p,'[data-edit-expense=second]');await click(p,'[data-delete-expense]');await click(p,'#confirm-button');
  await modalClosed(p);await ready(p);
};
const undo='#restore-expense';
await run(async()=>{
  const extra=['cent','cent-two','old-stale','classic-stale'];
  const intervening=['extra-classic-stale','extra-old-stale','extra-current-stale',
    'gap-classic-stale','gap-old-stale','gap-current-stale',
    'claim-classic-stale','aged-classic-stale'];
  const previous=BUILD_VERSION.version==='2.7.2';
  const early=['early-classic-stale','early-old-stale','early-current-stale'];
  const previousGap=BUILD_VERSION.version==='2.7.3';
  for(const mode of previousGap?early:previous?intervening:older?extra:['after','stale','two','withdraw','switch','old-sync','large',...extra,...intervening,...early]){
    const firstConflict=mode.startsWith('early-');
    const claim=firstConflict||mode.startsWith('claim-'),aged=mode.startsWith('aged-');
    const plus=claim||aged||mode.startsWith('extra-'),between=mode.startsWith('gap-');
    const stale=mode.endsWith('stale'),odd=mode.startsWith('cent');
    const expenses=odd?[purchases[0],{...purchases[1],amount:1801,shares:{p3:901,p1:900}}]:purchases;
    const user='ann-'+mode;
    const api=await seedBooks(user,1,{...base,members,expenses});
    const a=await device(user,390),b=await device('bo-'+mode,320);
    await a.goto(url);await a.waitForSelector('.journey');const id=await bookId(a);
    const read=async()=>(await api('books/'+id)).trip;
    await click(a,'.journey');await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link');await close(a);
    if(mode.endsWith('classic-stale')){
      for(const name of ['app','entry','ledger','sync','shared','storage','migration']){
        const body=execFileSync('git',['show','05a2bbfcf85e80cf84ecf19a6f19e86cd8b3cc33:dist/'+name+'.js']);
        await b.route('**/'+name+'.js',r=>r.fulfill({contentType:'text/javascript',body}));
      }
    }else if(mode==='old-sync'||mode.endsWith('old-stale')){
      const body=execFileSync('git',['show','db987bea882ef2f749d633738d9b9360eea90a30:dist/sync.js']);
      await b.route('**/sync.js',r=>r.fulfill({contentType:'text/javascript',body}));
    }
    await b.clock.setFixedTime(new Date('2027-01-01T16:30:00Z'));
    await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');await latest(a,id);
    if(mode==='large'){
      await b.setViewportSize({width:320,height:440});await b.evaluate(()=>document.documentElement.style.fontSize='200%');
    }
    if(['withdraw','switch','old-sync','large'].includes(mode)){
      await remove(b);
      if(mode==='old-sync'){
        assert.equal(await b.locator(undo).count(),0);console.log('PASS no unsafe action with old sync module');
      }else{
        await b.waitForSelector(undo);
        if(mode==='large'){
          await b.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
          const visible=await b.evaluate(()=>{
            const t=document.querySelector('#restore-expense').getBoundingClientRect();
            const f=document.querySelector('.add-zone').getBoundingClientRect();
            return t.top>=0 && t.bottom<=f.top+1;
          });
          await fit(b);await shot(b,'short-undo');console.log('large text control above fixed dock',visible);
          if(!before){
            assert(visible);assert(!await b.isVisible('#toast.visible'));
            assert.match(await b.innerText('#removed-expense'),/12-31.*晨/);
          }
        }else{
          await b.route('**/api/books',r=>r.abort());
          if(mode==='withdraw'){
            await latest(a,id);await action(a,'manage-members');await click(a,'[data-revoke=p2]');await click(a,'#confirm-binding');
            await a.waitForSelector('#my-identity');await close(a);
          }else await b.context().setExtraHTTPHeaders({'x-fixture':'changed-person'});
          await click(b,undo);await b.waitForSelector(undo,{state:'hidden'});
          await b.waitForFunction(()=>!document.body.innerText.includes('雪季 1'));
          console.log('PASS access no longer grants recovery',mode);
        }
      }
      assert.deepEqual((await read()).expenses,[expenses[0]]);
    }else{
      let release,submitted,blocked,deliver,returned;
      if(stale){
        const hold=new Promise(done=>release=done),started=new Promise(done=>submitted=done);
        let first=true,received;
        const send=new Promise(done=>deliver=done);
        returned=new Promise(done=>received=done);
        await b.route('**/api/books/*',async r=>{
          if(r.request().method()!=='PUT')return r.fallback();
          if(!first)return r.fallback();
          first=false;
          submitted();
          if(between||firstConflict){
            await send;const reply=await r.fetch();received();
            console.log('reply before undo, delivered after',mode,reply.status());
            await hold;return r.fulfill({response:reply});
          }
          await hold;return r.fallback();
        });
        await editExpense(b,'[data-edit-expense=second]',mode.endsWith('classic-stale'));await click(b,'[data-delete-expense]');
        blocked=click(b,'#confirm-button');await started;
      }
      if(claim){
        const c=await device('chen-'+mode);
        const atOpen=await read();
        await c.goto(link);await register(c,'晨');await c.getByRole('button',{name:'晨',exact:true}).click();
        await c.waitForSelector('#expenses-region');await latest(a,id);
        const joined=await read();assert.equal(joined.sync.revision,atOpen.sync.revision+1);
        assert.deepEqual(joined.expenses,atOpen.expenses);await c.context().close();
        if(firstConflict){deliver();await returned;}
      }
      await remove(a);await a.waitForSelector(undo);
      const gap=await read();assert.deepEqual(gap.expenses,[expenses[0]]);
      if(between){deliver();await returned;}
      if(!stale){
        await latest(b,id);await expense(b,odd?'18.01':'18','停车',0,[0,2]);
      }
      await click(a,undo);await a.waitForSelector(undo,{state:'hidden'});
      const restored=await read();assert.deepEqual(restored.expenses,expenses);
      if(stale){
        if(plus){
          await expense(a,'5','停车',3,[3]);await save(a);
        }
        if(aged){
          const current=await read();
          for(let i=0;i<129;i++)await api('books/'+id,'PUT',{trip:{...sharedData(current),name:'同行 '+i},
            revision:current.sync.revision+i,writeId:randomUUID()});
          assert.equal((await read()).sync.revision,current.sync.revision+129);
        }
        const expected=await read();assert.equal(total(expected),plus?4100:3600);
        release();await blocked;await ready(b);
        const t=await read();
        console.log('delayed delete after undo',mode,total(t),t.expenses.map(r=>r.id));
        if((previous||previousGap) && !mode.includes('current'))assert.equal(total(t),plus?2300:1800);
        else if(before || older)assert.equal(total(t),1800);
        else {
          await b.waitForSelector('#form-error.visible');assert.match(await b.innerText('#form-error'),/核对/);
          assert(!await b.isVisible(undo));
          assert.deepEqual(t.expenses,expected.expenses);assert.equal(t.sync.revision,expected.sync.revision);
        }
      }else{
        await click(b,'.save-expense');
        const asked=await b.isVisible('#compare-existing');
        console.log('next day re-entry after undo',mode,'asked',asked,'net cents',total(await read()));
        if(before || older){assert(!asked);assert.equal(total(await read()),odd?5402:5400);}
        else {
          assert(asked);assert.match(await b.innerText('.compare-rows'),/2026-12-31[\s\S]*2027-01-01/);
          const twice=mode.endsWith('two');
          if(odd)assert((await b.innerText('.compare-rows')).includes('尾分'));
          await click(b,twice?'#compare-both':'#compare-existing');await modalClosed(b);
          const t=await read();assert.deepEqual(t.expenses.slice(0,2),expenses);
          assert.equal(total(t),twice?(odd?5402:5400):(odd?3601:3600));
          const c=-(twice?1800:900)-(odd?1:0);
          await net(b,[900-c,-900,c,0]);
        }
      }
    }
    for(const p of [a,b]){await inspect(p);await p.context().close();}
  }
});
