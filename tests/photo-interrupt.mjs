import {editExpense} from './cloud-fixture.mjs';
// A stale preview cannot repaint. Definitive loss of trip access is different:
// even a collapsed disclosure must clear the still-open editor and notes.
import {assert,run,url,device,register,action,click,close,newBook,expense,save,latest,inspect,bucket,shot,fit,ready,modalClosed} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.8.2';
const latch=()=>{let release;const gate=new Promise(resolve=>release=resolve);return {gate,release};};
const extras='.entry-extras summary';
const bind=async p=>{
  const png=await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=72;c.height=128;
    c.getContext('2d').fillRect(0,0,36,60);
    return c.toDataURL().split(',')[1];
  });
  await p.setInputFiles('#photo-file',{name:'demo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await p.waitForSelector('#photo-preview img');
};
await run(async()=>{
  for (const mode of ['replace','revoke']){
    const a=await device('lead-'+mode,440),friend=await device('friend-'+mode,320);
    await a.goto(url);await register(a,'冬');await newBook(a,'小回转','晨、安');
    await expense(a,'12.03','加油',null);await click(a,extras);await a.fill('#expense-note','团内机密备注');
    await bind(a);await save(a);
    await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');
    const id=new URL(link).hash.slice(6).split('.')[0];await close(a);
    await friend.goto(link);await register(friend,'晨');await friend.getByRole('button',{name:'晨',exact:true}).click();
    await friend.waitForSelector('.expense-row');await latest(a,id);
    await editExpense(friend,'.expense-row');await click(friend,extras);
    assert.equal(await friend.inputValue('#expense-note'),'团内机密备注');
    const held=latch(),released=latch();
    bucket.beforeRead=()=>{held.release();return released.gate;};
    try{
      await friend.route(url+'api/books',r=>r.abort());
      await click(friend,'#view-photo');await held.gate;await click(friend,extras);
      await friend.waitForSelector('#expense-note',{state:'hidden'});
      if(mode==='revoke'){
        await action(a,'manage-members');await click(a,'[data-revoke]');await click(a,'#confirm-binding');
        await a.waitForSelector('#my-identity');await close(a);
      }else{
        await editExpense(a,'.expense-row');await click(a,extras);await bind(a);await save(a);
      }
      const reply=friend.waitForResponse(r=>r.url().includes('/photos/'));
      released.release();const response=await reply;await response.finished();
      assert.equal(response.status(),mode==='revoke'?404:410);
      await friend.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      if(mode==='replace'||before){
        await click(friend,extras);assert.equal(await friend.inputValue('#expense-note'),'团内机密备注');
        assert.equal(await friend.locator('#photo-preview img[src]').count(),0);
        console.log('after collapse',response.status(),'still allowed to reopen notes',await friend.isVisible('#expense-note'));
        await close(friend);await modalClosed(friend);
      }else{
        await friend.waitForSelector('#journeys');await friend.waitForSelector('#expense-note',{state:'detached'});
        assert.equal(await friend.locator('.journey').count(),0);
        assert(!await friend.isVisible('.expense-row'));await fit(friend);
        console.log('PASS 404 while collapsed, no refresh required, old trip and notes removed');
      }
      await inspect(friend);await inspect(a);
    }finally{released.release();bucket.beforeRead=null;}
    await a.context().close();await friend.context().close();
  }
});
