import {assert,run,url,device,register,newBook,action,click,close,ready,fit,shot,inspect,expense,save} from './cloud-fixture.mjs';

await run(async()=>{
  const names='Alex、Kevin、林、阿雪、晗晗、Catherine Winters、冬、雨、云、晨、山顶北坡雪友小分队';
  const lead=await device('owner',1280);
  await lead.goto(url);await register(lead,'领队');await newBook(lead,'内华达长周末',names);
  await action(lead,'share');await click(lead,'#start-share');
  const link=await lead.inputValue('#invite-link');await close(lead);
  const guest=await device(null,320);await guest.goto(link);
  await guest.waitForSelector('[data-action=help]');await action(guest,'help');
  await click(guest,'summary');await fit(guest);await shot(guest,'help');
  await guest.keyboard.press('Escape');
  await guest.waitForFunction(()=>document.activeElement?.dataset.action==='help');
  await inspect(guest);
  async function check(p,name) {
    await ready(p);await shot(p,name);await fit(p);
    if(await p.locator('dialog[open] #modal-title').count()){
      assert(await p.locator('#modal-title').evaluate(n=>n.scrollHeight<=n.clientHeight+1),'clipped heading '+name);
    }
    const bad=await p.evaluate(()=>{
      const pane=document.querySelector('dialog[open]') || document.querySelector('main');
      return [...pane.querySelectorAll('button,summary,select,.modal-body,.modal-foot')].filter(n=>{
        if(!n.offsetHeight)return false;
        return n.scrollWidth>n.clientWidth+2 || (n.matches('button,summary,select')&&(n.offsetHeight<44||n.offsetWidth<44));
      }).map(n=>[n.id||n.className||n.tagName,n.clientWidth,n.scrollWidth,n.offsetHeight]);
    });
    console.log(name,'small or overflow',JSON.stringify(bad));
    assert.deepEqual(bad,[]);
  }
  for(const [i,width] of [320,390,430].entries()){
    const p=await device('skier'+i,width);
    await p.goto(link);
    const name=['Alex','Kevin','林'][i];
    await register(p,name);
    await p.waitForSelector('#join-people');
    await check(p,'claim-'+width);
    await p.setViewportSize({width,height:380});
    await p.evaluate(()=>document.documentElement.style.fontSize='200%');
    await check(p,'zoom-claim-'+width);
    await p.getByRole('button',{name,exact:true}).click();await p.waitForSelector('#expenses-region');
    await action(p,'manage-members');await check(p,'zoom-members-'+width);
    await p.selectOption('#my-identity',{label:'阿雪'});await check(p,'zoom-switch-'+width);
    await click(p,'#modal [data-action=manage-members]');await close(p);
    await expense(p,'12','停车',null);await check(p,'zoom-amount-'+width);
    await save(p);
    await action(p,'account');await check(p,'zoom-account-'+width);
    await action(p,'delete-account');await check(p,'zoom-exit-'+width);
    await close(p);await inspect(p);
    await p.context().close();
  }
  console.log('PASS 320/390/430, 200% type, short viewport, targeted focus and controls');
});
