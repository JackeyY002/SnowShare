// A skier can have a share before creating an account. Correct a mistaken
// addition without merging people or moving their records.
import {assert,run,url,device,register,newBook,expense,save,net,action,click,close,ready,modalClosed,
  latest,inspect,fit,shot,payment} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.16';
await run(async()=>{
  for (const mode of before?['duplicate']:['duplicate','real','claim','used','existing','open']){
    const a=await device('leader-'+mode,390),b=await device('friend-'+mode,320);
    const real=mode==='real', names=real?'博、晨、丁':'博、晨';
    await a.goto(url);await register(a,'安');await newBook(a,'周末',names);
    await expense(a,'90','住宿',null,[0,1,2]);await save(a);
    await net(a,real?[6000,-3000,-3000,0]:[6000,-3000,-3000]);
    await payment(a);await action(a,'share');await click(a,'#start-share');
    const invite=await a.inputValue('#invite-link'),id=new URL(invite).hash.slice(6).split('.')[0];await close(a);
    const start=await latest(a,id);
    assert.equal(start.transfers[0].from,start.members[1].id);
    const old=real?'丁':'小博';
    await b.goto(invite);await register(b,old);
    if(real)await b.getByRole('button',{name:old,exact:true}).click();
    else {await click(b,'#join-other');await click(b,'#join-submit');}
    await b.waitForSelector('#expenses-region');
    if(mode==='existing'){await expense(b,'9','住宿',null,[3]);await save(b);}
    const joined=await latest(a,id),extra=joined.members[3].id;
    assert.equal(joined.members[3].name,old);
    if(mode==='open')await expense(a,'120','住宿',2);
    let writes=0;
    b.on('request',r=>{if(r.method()==='PUT')writes++;});
    await action(b,'manage-members');await b.selectOption('#my-identity',{label:'博'});
    await click(b,'#confirm-binding');await b.waitForSelector('#modal-title:text("你现在是")');
    const label=await b.innerText('#modal');assert.equal(writes,0);await fit(b);
    if(mode==='duplicate')await shot(b,'name-corrected');
    if(mode!=='open'){
      const after=await latest(a,id);
      assert.deepEqual(after.expenses,joined.expenses);assert.deepEqual(after.transfers,joined.transfers);
      assert.deepEqual(after.members,joined.members);assert(!after.sync.claimed.includes(extra));
      assert(after.sync.claimed.includes(start.members[1].id));
    }
    if(before){
      console.log('BEFORE after switch',label.replaceAll('\n',' '));await close(b);
      await expense(a,'120','住宿',2);await shot(a,'next-cost');await save(a);
      const wrong=await latest(b,id);assert.deepEqual(Object.values(wrong.expenses.at(-1).shares),[3000,3000,3000,3000]);
      await net(b,[0,-3000,6000,-3000]);
      console.log('BEFORE same person has two shares, combined due 60 instead of 40');
    } else {
      assert(label.includes('「'+old+'」仍参与全员平分'));
      if(mode==='existing'){
        assert(!label.includes('移除'));await click(b,'#modal [data-bill]');await b.waitForSelector('#copy-bill');
        assert((await b.innerText('#modal')).includes('9.00'));await close(b);
        await action(b,'manage-members');assert.equal(await b.locator('[data-remove-member="'+extra+'"]').count(),0);
        assert.equal(writes,0);console.log('PASS old payer has a zero net bill but still cannot be removed');
      }else if(real){
        await click(b,'#modal .modal-foot [data-action=close-modal]');await modalClosed(b);
        assert.equal(writes,0);await expense(a,'120','住宿',2);await save(a);
        const fresh=await latest(b,id);assert.deepEqual(fresh.members,start.members);
        assert.equal(fresh.expenses.at(-1).shares[extra],3000);await net(b,[0,-3000,6000,-3000]);
        console.log('PASS real fourth skier left untouched');
      }else{
        await click(b,'#modal [data-action=manage-members]');
        const remove='[data-remove-member="'+extra+'"]';await click(b,remove);
        assert.equal(await b.evaluate(()=>document.activeElement?.textContent),'取消');
        assert((await b.innerText('#modal')).includes('小博'));await fit(b);
        if(mode==='duplicate'){
          await shot(b,'name-confirm');await b.keyboard.press('Enter');await modalClosed(b);assert.equal(writes,0);
          await action(b,'manage-members');await click(b,remove);
        }
        if(mode==='claim'||mode==='used'){
          let c;
          if(mode==='claim'){
            c=await device('claimant',375);await c.goto(invite);await register(c,old);
            await c.getByRole('button',{name:old,exact:true}).click();await c.waitForSelector('#expenses-region');
          }else{await expense(a,'120','住宿',2);await save(a);}
          await click(b,'#confirm-button');await b.waitForSelector('#form-error.visible');
          assert((await b.innerText('#form-error')).includes('未移除成员'));assert.equal(writes,1);
          const fresh=await latest(a,id);
          assert.equal(fresh.members[3].id,extra);assert.deepEqual(fresh.transfers,joined.transfers);
          if(c){assert(fresh.sync.claimed.includes(extra));await c.context().close();}
          else assert.equal(fresh.expenses.at(-1).shares[extra],3000);
          console.log('PASS',mode,'other account changed old name status while confirmation was open, no removal');
        }else{
          await click(b,'#confirm-button');await modalClosed(b);assert.equal(writes,1);
          if(mode==='open'){
            await click(a,'.save-expense');await a.waitForSelector('#form-error.visible');
            assert.match(await a.innerText('#form-error'),/成员已改名或移除/);
            assert.equal(await a.inputValue('#expense-amount'),'120');
            a.once('dialog',d=>d.accept());await close(a);
          }
          const clean=await latest(a,id);assert.deepEqual(clean.members,start.members);
          assert.deepEqual(clean.expenses,start.expenses);assert.deepEqual(clean.transfers,start.transfers);
          await expense(a,'120','住宿',2);await shot(a,'next-cost');await save(a);
          const final=await latest(b,id);assert.deepEqual(Object.values(final.expenses.at(-1).shares),[4000,4000,4000]);
          assert.deepEqual(final.expenses[0],start.expenses[0]);assert.deepEqual(final.transfers,start.transfers);
          assert.equal(final.me,start.members[1].id);await net(b,[-1000,-4000,5000]);await net(a,[-1000,-4000,5000]);
          console.log('PASS',mode,'one confirmed cleanup, original records kept, 120 shared by three, total due 40');
        }
      }
      await inspect(b);
    }
    await a.context().close();await b.context().close();
  }
});
