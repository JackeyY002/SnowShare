// On keyboard, selection bounds alone do not ensure that the next Copy
// shortcut applies to the expected text. Do not use the OS clipboard.
import {assert,run,url,device,click,action,inspect,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.10';
const t=demoState().trips[0],members=[{id:'p1',name:'安'},{id:'p2',name:'晨'}];
const expenses=Array.from({length:48},(_,i)=>({...t.expenses[0],amount:100,title:'票据'+(i+1),id:'row'+i,payer:'p1',shares:{p2:100}}));
const status=f=>[f===document.activeElement,f.selectionStart,f.selectionEnd,f.selectionDirection,Math.round(f.scrollTop)];
await run(async()=>{
  await seedBooks('next-user',0);
  for(const kind of ['personal','group','leave-focus']){
    await seedBooks(kind,1,{...t,me:'p1',members,expenses,transfers:[]});
    const p=await device(kind,1024);
    await p.goto(url);await click(p,'.journey');await click(p,'[data-page=settlements]');
    await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
    const group=kind==='group';
    if(group)await action(p,'copy-settlement');
    else {await click(p,'[data-bill=p2]');await click(p,'#copy-bill');}
    const field=p.locator(group?'#settlement-text':'#personal-copy');
    await field.waitFor();const first=await field.inputValue();
    await field.evaluate(f=>{
      f.focus();const offset=Math.floor(f.value.length/2);
      f.setSelectionRange(offset,offset+6,'backward');
      f.scrollTop=(f.scrollHeight-f.clientHeight)/2;
    });
    const initial=await field.evaluate(status);assert(initial[0]);
    if(!group)assert(initial[4]>400);
    await p.context().setOffline(true);await p.waitForSelector('textarea:disabled');
    assert.equal(await field.inputValue(),'');
    const closer=p.locator('#modal .modal-head button');
    if(kind==='leave-focus')await closer.focus();
    await p.context().setOffline(false);await p.waitForSelector('textarea:enabled');
    await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
    const final=await field.evaluate(status);
    console.log(kind,'focus, selection, direction, scroll before/after',initial,final);
    assert.equal(await field.inputValue(),first);await fit(p);await shot(p,'resume-'+kind);
    if(kind==='leave-focus')assert(await closer.evaluate(el=>el===document.activeElement));
    else if(!before)assert.deepEqual(final,initial);
    await p.context().setExtraHTTPHeaders({'x-fixture':'next-user'});
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await p.waitForSelector('a[href^="/signin-with-chatgpt"]');
    assert.equal(await p.locator('#modal *').count(),0);
    assert(!/票据|雪季|\$48/.test(await p.innerText('body')));
    await inspect(p);await p.context().close();
    console.log('account change cleared active manual copy',kind);
  }
});
