import {assert,run,url,click,action,close,device,register,newBook,expense,save,inspect,modalClosed,
  net,ready,shot} from './cloud-fixture.mjs';
const before=process.argv.includes('--measure');
const people='Franklin Roosevelt、冬、李小明、Liam、Sky、春、初雪、Catherine Snow、Dylan、鹤、北美滑雪俱乐部小伙伴';
await run(async()=>{
  for(const width of [320,390,430]) {
    const p=await device('mobile'+width,width);
    const over=[],small=[];
    async function measure(stage){
      const sizes=await p.evaluate(()=>{
        const modal=document.querySelector('dialog[open]');
        const pane=modal || document.querySelector('main');
        const overflow=[document.documentElement,modal,modal?.querySelector('.modal-body')].some(el=>el&&el.scrollWidth>el.clientWidth+1);
        const targets=[...pane.querySelectorAll('.button.primary,.icon-button,.pill,[data-page],.participant,.button.invite,.totals button')].filter(b=>b.offsetHeight&&(b.offsetHeight<44||b.offsetWidth<44)).map(b=>b.className||b.dataset.page||b.tagName);
        return {overflow,targets};
      });
      if(sizes.overflow)over.push(stage);
      small.push(...sizes.targets);
    }
    await p.goto(url);await p.waitForSelector('#register-name');await measure('registration');
    await register(p,'晨');
    await action(p,'new-trip');await p.fill('#trip-name','Mammoth 超长跨年周末');
    await p.fill('#trip-members',people);
    const consumed=await p.locator('#trip-members').evaluate(el=>!el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,cancelable:true,bubbles:true})));
    assert.equal(consumed,false);assert.equal(await p.inputValue('#trip-members'),people);
    await p.press('#trip-members','Enter');await measure('names');
    await click(p,'#create-trip');await modalClosed(p);
    await p.locator('[data-action=add-expense]').focus();
    await p.keyboard.press('Enter');await p.waitForSelector('#expense-amount');
    assert(await p.getByRole('textbox',{name:/金额/}).isVisible());
    await p.fill('#expense-amount','0');await click(p,'.save-expense');
    assert.match(await p.innerText('#form-error'),/大于/);
    await p.fill('#expense-amount','100,01');await measure('expense');
    await p.setViewportSize({width,height:380});await measure('keyboard');
    const reachable=await p.locator('.save-expense').evaluate(b=>{
      const r=b.getBoundingClientRect();
      return r.bottom<=innerHeight+1 && r.y>=0 && b.contains(document.elementFromPoint(r.x+10,r.y+10));
    });
    assert(reachable);
    await p.setViewportSize({width,height:844});
    await p.locator('.participant').last().click();
    assert.equal(await p.locator('input[name=participant]:checked').count(),11);
    await p.locator('.participant').last().click();
    const closed=p.evaluate(()=>new Promise(resolve=>{
      document.querySelector('#modal').addEventListener('close',()=>resolve(true),{once:true});
    }));
    await p.locator('#expense-amount').press('Enter');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'expense-title');
    await p.fill('#expense-title','午餐');await p.locator('#expense-title').press('Enter');
    await modalClosed(p);await closed;await ready(p);
    const focused=await p.evaluate(()=>document.activeElement.dataset.action==='add-expense');
    await measure('overview');
    assert.match(await p.innerText('.totals'),/100\.01/);
    await p.locator('[data-page=settlements]').focus();await p.keyboard.press('Enter');
    await p.waitForSelector('.balances');await measure('balances');
    await p.evaluate(()=>document.documentElement.style.fontSize='200%');
    await measure('largeBalances');
    await action(p,'add-expense');await measure('largeExpense');
    await close(p);
    await action(p,'share');await measure('largeShare');
    await close(p);
    await p.evaluate(()=>document.documentElement.style.fontSize='');
    await expense(p,'33','停车',3,[0,1,11]);await shot(p,'roster-'+width);
    await p.context().setOffline(true);await click(p,'.save-expense');
    let dialogs=0;
    p.on('dialog',d=>{dialogs++;return d.dismiss();});
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>document.querySelector('#modal').open);
    await p.mouse.click(2,2);
    await p.evaluate(()=>history.back());
    await p.waitForFunction(()=>history.state?.inside);
    assert.equal(await p.inputValue('#expense-amount'),'33');
    assert.equal(await p.locator('input[name=participant]:checked').count(),3);
    await p.context().setOffline(false);await save(p);
    await inspect(p);
    console.log('MOBILE',width,JSON.stringify({over,small:[...new Set(small)],focused,dialogs}));
    if(!before){assert.deepEqual(over,[]);assert.deepEqual(small,[]);assert(focused);assert.equal(dialogs,3);}
    await p.context().close();
  }
});
