// A first-time organizer uses the keyboard to go through the prefilled
// nickname, then enters fellow skiers. No native keyboard is automated.
import {run,url,assert,device,register,expense,save,action,click,ready,modalClosed,net,fit,shot,
  bookId,latest,inspect} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.20';
await run(async()=>{
  for (const mode of before?['group']:['group','solo','changed']){
    const p=await device('first-'+mode,mode==='changed'?1200:320);
    await p.goto(url);await register(p,'安');await action(p,'new-trip');
    const posts=[];
    p.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/books/'))posts.push(r.postDataJSON().trip.members.map(m=>m.name));});
    const focus=()=>p.evaluate(()=>document.activeElement?.id);
    await p.fill('#trip-name','周末');await p.keyboard.press('Enter');
    assert.equal(await focus(),'my-name');assert.equal(await p.inputValue('#my-name'),'安');
    if(mode==='changed'){
      await p.fill('#my-name','  ');await p.keyboard.press('Enter');
      assert.equal(await focus(),'my-name');assert.equal(posts.length,0);
      assert.match(await p.innerText('#form-error'),/昵称/);
      await p.fill('#my-name','安安');
    }
    const event=await p.locator('#my-name').evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',
      {key:'Enter',isComposing:true,cancelable:true,bubbles:true})));
    assert(event);assert.equal(await focus(),'my-name');assert.equal(posts.length,0);
    if(mode!=='solo'){
      await p.keyboard.press('Enter');await ready(p);
      if(before){
        await modalClosed(p);assert.deepEqual(posts,[['安']]);
        await p.waitForSelector('#expenses-region');await shot(p,'implicit-trip');
        console.log('BEFORE second enter created a solo trip, one POST');break;
      }
      assert.equal(await focus(),'trip-members');assert.equal(posts.length,0);await fit(p);
      await p.keyboard.press('Enter');assert.equal(await focus(),'trip-members');assert.equal(posts.length,0);
      await p.fill('#trip-members','博，晨');await p.keyboard.press('Enter');
      assert.equal(await p.locator('.token').count(),2);assert.equal(await focus(),'trip-members');
      await p.fill('#trip-members','丁');await shot(p,'friends-first-'+mode);
      assert.equal(posts.length,0);
    }
    if(mode==='group'){
      await p.setViewportSize({width:320,height:380});await fit(p);
      const inView=await p.locator('#create-trip').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1);
      assert(inView);await shot(p,'short-create');
    }
    await click(p,'#create-trip');await modalClosed(p);await p.waitForSelector('#expenses-region');
    const people=mode==='solo'?['安']:[mode==='changed'?'安安':'安','博','晨','丁'];
    assert.deepEqual(posts,[people]);
    await expense(p,'80','',null);await save(p);
    await p.reload();await p.waitForSelector('.journey');const t=await latest(p,await bookId(p));
    assert.deepEqual(t.members.map(m=>m.name),people);
    assert.deepEqual(Object.values(t.expenses[0].shares),mode==='solo'?[8000]:[2000,2000,2000,2000]);
    await net(p,mode==='solo'?[0]:[6000,-2000,-2000,-2000]);await inspect(p);
    console.log('PASS',mode,'one explicit create, first untitled $80 shared by',people.length);
    await p.context().close();
  }
});
