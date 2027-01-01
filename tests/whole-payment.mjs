// One person sends the full amount for two friends. Match the external
// receipt, not portions of a suggested repayment. No real payments.
import {assert,run,device,url,register,newBook,expense,save,action,close,click,latest,net,payment,
  modalClosed,fit,shot,inspect} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.13';
const confirm=p=>click(p,'#confirm-button');
const enter=async(p,n)=>{
  await action(p,'transfer');await p.selectOption('#paid-by',{index:0});await p.selectOption('#paid-to',{index:2});
  await p.fill('#transfer-amount',n);await confirm(p);
};
const half=[0,-5000,5000],covered=[5000,-5000,0],clear=[0,0,0];
await run(async()=>{
  for(const mode of process.argv[2]==='--default'?['default']:['one','two','separate','pending','correct','during','after','lost','before-send']){
    const a=await device('leader'+mode,320),c=await device('payee'+mode,390);
    await a.goto(url);await register(a,'安');await newBook(a,'替同车人一起付','博、晨');
    await action(a,'share');await click(a,'#start-share');const invite=await a.inputValue('#invite-link');await close(a);
    const id=new URL(invite).hash.slice(6).split('.')[0];
    await c.goto(invite);await register(c,'晨');await c.getByRole('button',{name:'晨',exact:true}).click();
    await c.waitForSelector('#expenses-region');
    await expense(c,'90','停车',null);await save(c);
    await expense(c,'40','停车',null,[1,2]);await save(c);
    const initial=await latest(a,id),ids=initial.members.map(m=>m.id);
    assert.deepEqual(initial.expenses.map(e=>[e.payer,e.amount,Object.values(e.shares)]),
      [[ids[2],9000,[3000,3000,3000]],[ids[2],4000,[2000,2000]]]);
    const verify=async(p,amounts,balance,origin=[])=>{
      const fresh=await latest(p,id);
      assert.deepEqual(fresh.expenses,initial.expenses);
      assert.deepEqual(fresh.transfers.slice(0,origin.length),origin);
      assert.deepEqual(fresh.transfers.map(e=>e.amount),amounts);
      assert.equal(new Set(fresh.transfers.map(e=>e.id)).size,amounts.length);
      await net(p,balance);await inspect(p);
      return fresh.transfers;
    };
    await net(a,[-3000,-5000,8000]);
    let leader=0,received=0;
    a.on('request',r=>{if(r.method()==='PUT')leader++;});
    c.on('request',r=>{if(r.method()==='PUT')received++;});
    const carry=async()=>{
      await click(a,'#record-whole');await a.waitForSelector('#paid-by');
      assert.equal(await a.inputValue('#paid-by'),ids[0]);assert.equal(await a.inputValue('#paid-to'),ids[2]);
      assert.equal(await a.inputValue('#transfer-amount'),'80.00');
      assert.equal(await a.evaluate(()=>document.activeElement?.id),'paid-by');
      assert.equal(leader,0);await fit(a);
    };
    if(mode==='default'){
      await click(a,'[data-settle]');await a.fill('#transfer-amount','80');await confirm(a);
      let discarded=0;
      a.once('dialog',dialog=>{discarded++;return dialog.accept();});await close(a);await modalClosed(a);
      await action(a,'transfer');
      assert.equal(await a.inputValue('#paid-by'),ids[0]);assert.equal(await a.inputValue('#paid-to'),ids[1]);
      assert.equal(await a.inputValue('#transfer-amount'),'');
      await a.fill('#transfer-amount','80');await shot(a,'manual-default');await confirm(a);await modalClosed(a);
      await verify(c,[8000],[5000,-13000,8000]);
      console.log('new unrelated form defaults to 博, discard prompts',discarded,'not 晨, $130 owed if unchanged');
    }else if(['correct','during','after','lost','before-send'].includes(mode)){
      await click(a,'[data-settle]');await a.fill('#transfer-amount','800');await confirm(a);
      await a.waitForSelector('#record-whole');await a.fill('#transfer-amount','80');
      assert(!(await a.isVisible('#record-whole')));await confirm(a);
      await a.waitForSelector('#record-whole');
      if(mode==='during'||mode==='after'){
        if(mode==='after')await carry();
        await verify(c,[],[-3000,-5000,8000]);await payment(c);
        await enter(c,'50');await modalClosed(c);
        if(mode==='during')await click(a,'#record-whole');else await confirm(a);
        await a.waitForSelector('#form-error.visible');assert.equal(leader,0);
        assert.match(await a.innerText('#form-error'),mode==='during'?/账目或身份有变化/:/待付款已变化/);
        if(mode==='during'){
          assert(!(await a.isVisible('#paid-by')));
          assert(!(await a.isVisible('#record-whole')));
        }
        else assert.equal(await a.inputValue('#paid-to'),ids[2]);
        await verify(c,[3000,5000],covered);console.log('PASS',mode,'other end recorded two prior payments, no accepted third');
      }else{
        await carry();
        if(mode==='correct'){
          await a.fill('#transfer-amount','70');await confirm(a);await modalClosed(a);
          const actual=await verify(c,[7000],[4000,-5000,1000]);assert.equal(actual[0].to,ids[2]);
          console.log('PASS typo corrected before confirmation');
        }else{
          const attempts=[];
          await a.route('**/api/books/*',async r=>{
            if(r.request().method()!=='PUT')return r.fallback();
            const submitted=r.request().postDataJSON();attempts.push([submitted.writeId,submitted.trip.transfers.at(-1)]);
            if(attempts.length===1){
              if(mode==='lost')assert((await r.fetch()).ok());
              return r.abort();
            }
            return r.fallback();
          });
          await confirm(a);await a.waitForSelector('#form-error.visible');assert.equal(leader,1);
          assert.equal(await a.locator('#record-whole').count(),0);
          await confirm(a);await modalClosed(a);
          const actual=await verify(c,[8000],covered);assert.equal(actual[0].to,ids[2]);
          assert.equal(leader,mode==='lost'?1:2);assert.equal(attempts.length,leader);
          assert.deepEqual(attempts.at(-1),attempts[0]);assert.deepEqual(attempts[0][1],actual[0]);
          console.log('PASS',mode,'one ID, accepted once, attempts',leader);
        }
      }
    }else if(mode==='pending'){
      await a.route('**/api/books/*',async r=>{
        if(r.request().method()!=='PUT')return r.fallback();
        const response=await r.fetch();assert(response.ok());await r.abort();
      });
      await click(a,'[data-settle]');await confirm(a);await a.waitForSelector('#form-error.visible');
      assert.equal(leader,1);
      await a.fill('#transfer-amount','80');await confirm(a);
      const warning=await a.innerText('#form-error');
      assert(!(await a.isVisible('#record-whole')));
      assert(warning.includes('恢复原金额'));assert(!warning.includes('「补记转账」'));
      await a.fill('#transfer-amount','30');await confirm(a);await modalClosed(a);
      await verify(c,[3000],half);assert.equal(leader,1);
      console.log('PASS lost response does not invite recording again');
    }else if(mode==='one'){
      await click(a,'[data-settle]');assert.equal(await a.inputValue('#transfer-amount'),'30.00');
      await a.fill('#transfer-amount','0');await confirm(a);
      const zero=await a.innerText('#form-error');
      await a.fill('#transfer-amount','80');await confirm(a);await a.waitForSelector('#form-error.visible');
      const message=await a.innerText('#form-error');
      console.log('zero:',zero,'over:',message,'writes',leader);
      assert.equal(leader,0);await fit(a);await shot(a,'whole-guidance');
      if(before){
        assert(message.includes('超额部分可另行补记'));
        await a.fill('#transfer-amount','30');await confirm(a);await modalClosed(a);
        await net(a,half);await enter(a,'50');await modalClosed(a);
        const staged=await verify(c,[3000,5000],covered);
        await enter(c,'80');await modalClosed(c);
        await verify(a,[3000,5000,8000],[13000,-5000,-8000],staged);
        console.log('BEFORE followed remainder guidance, one $80 receipt became 30+50+80, payee owes $80');
      }else{
        assert(!/超额|补记/.test(zero));assert(!/超额部分/.test(message));
        for(const term of ['「去补记整笔」','$30.00','$80.00','核对双方'])assert(message.includes(term));
        let discarded=0;a.on('dialog',async dialog=>{discarded++;await dialog.accept();});
        await carry();await shot(a,'prefilled-payment');
        assert.equal(discarded,0);await confirm(a);await modalClosed(a);assert.equal(leader,1);
        const actual=await verify(c,[8000],covered);assert.equal(actual[0].from,ids[0]);assert.equal(actual[0].to,ids[2]);
        await enter(c,'80');await c.waitForSelector('#compare-existing');assert.equal(received,0);
        await shot(c,'check-receipt');await click(c,'#compare-existing');await modalClosed(c);assert.equal(received,0);
        for(const p of [a,c]){
          await verify(p,[8000],covered,actual);
          assert.equal(await p.locator('[data-settle]').count(),1);
        }
        await payment(a);const all=await verify(c,[8000,5000],clear,actual);
        assert.equal(all[1].from,ids[1]);assert.equal(all[1].to,ids[0]);
        console.log('PASS one $80 receipt kept once, $50 due from 博 to 安, then all zero');
      }
    }else{
      await payment(a);const first=await verify(c,[3000],half);
      if(mode==='two'){await enter(a,'50');await modalClosed(a);}else await payment(a);
      const balance=mode==='two'?covered:clear;
      const rows=await verify(c,[3000,5000],balance,first);
      assert.equal(rows[1].from,ids[mode==='two'?0:1]);assert.equal(rows[1].to,ids[2]);
      await verify(a,[3000,5000],balance,rows);assert.equal(leader,2);
      if(mode==='two'){
        // If the users really have a third independent receipt, an arithmetic
        // coincidence must not block it or silently replace the first two.
        await enter(c,'80');await modalClosed(c);
        await verify(a,[3000,5000,8000],[13000,-5000,-8000],rows);
      }
      console.log('PASS',mode,'two real receipts retained',balance);
    }
    await a.context().close();await c.context().close();
  }
});
