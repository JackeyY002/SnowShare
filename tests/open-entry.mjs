// A friend adds an expense or a name while another amount-only entry is open.
// A lost receipt beyond the window needs review, not an endless retry button.
import {randomUUID} from 'node:crypto';
import {run,url,device,expense,save,ready,click,modalClosed,bookId,latest,net,fit,shot,inspect,assert} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState,allocate} from '../dist/ledger.js';
import {sharedData} from '../dist/shared.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.4';
const example=demoState().trips[0],members=example.members.slice(0,3).map((m,i)=>({...m,name:['安','博','晨'][i]}));
const template={...example,members,expenses:[],transfers:[]};
async function load(user){
  const api=await seedBooks(user,1,template);
  const p=await device(user,390);
  await p.goto(url);await p.waitForSelector('.journey');
  const id=await bookId(p);await click(p,'.journey');
  const read=async()=>(await api('books/'+id)).trip;
  const change=async f=>{
    const t=await read();f(t);
    await api('books/'+id,'PUT',{trip:sharedData(t),revision:t.sync.revision,writeId:randomUUID()});
  };
  async function wake(){
    const response=p.waitForResponse(r=>r.request().method()==='GET' && r.url()===url+'api/books/'+id);
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await (await response).finished();
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  }
  return {api,p,id,read,change,wake};
}
const warning=async p=>await p.isVisible('#edit-warning')?p.innerText('#edit-warning'):'';
await run(async()=>{
  const {p,id,change,wake}=await load('roster');
  await expense(p,'18.01','停车',null,[0,2]);
  const independent={...example.expenses[0],title:'加油',id:randomUUID(),payer:'p2',amount:500,shares:allocate(500,['p2'])};
  await change(t=>t.expenses.push(independent));await wake();
  const other=await warning(p);
  console.log('unrelated change, warning',other||'none');
  assert(before?other.includes('结算'):other==='');
  await change(t=>t.members.push({id:'late',name:'丁'}));await wake();
  const roster=await warning(p);console.log('new member, warning',roster);
  assert(before?roster.includes('结算'):roster.includes('名单') && !roster.includes('结算'));
  assert.equal(await p.inputValue('#expense-amount'),'18.01');await fit(p);await shot(p,'updated-roster');
  await save(p);const current=await latest(p,id);
  assert.deepEqual(current.expenses[0],independent);
  assert.deepEqual(current.expenses[1].shares,{p1:901,p3:900});
  assert.equal(current.members.length,4);await net(p,[900,0,-900,0]);await inspect(p);
  await p.context().close();
  for(const payment of [false,true]){
    const {p,api,id,read,wake,change}=await load('expired-'+payment);
    if(payment){
      await change(t=>t.expenses.push({...independent,payer:'p1',shares:{p2:500}}));
      await latest(p,id);await net(p,[500,-500,0]);await click(p,'[data-settle]');
    }else await expense(p,'18.01','停车',null,[0,2]);
    const submit=payment?'#confirm-button':'.save-expense',field=payment?'#transfer-amount':'#expense-amount';
    const value=await p.inputValue(field);
    let sends=0;
    await p.route('**/api/books/*',async r=>{
      if(r.request().method()!=='PUT')return r.fallback();
      sends++;assert((await r.fetch()).ok());return r.abort();
    });
    await click(p,submit);await p.waitForSelector('#form-error.visible');
    assert.match(await p.innerText(submit),/重试/);
    const accepted=await read(),trip=sharedData(accepted);
    if(payment)trip.transfers=[];else trip.expenses=[];
    for(let i=0;i<128;i++)await api('books/'+id,'PUT',{trip:{...trip,name:'更新 '+i},
      revision:accepted.sync.revision+i,writeId:randomUUID()});
    await wake();await click(p,submit);
    await p.waitForFunction(()=>document.querySelector('#form-error').innerText.includes('未重新提交'));
    await wake();await fit(p);await shot(p,'end-'+(payment?'transfer':'charge'));
    const footer='#modal .modal-foot .primary';
    console.log('unverifiable',payment?'transfer':'expense',await warning(p)||'no secondary warning',await p.innerText(footer));
    assert.equal(sends,1);assert.equal(await p.inputValue(field),value);
    if(before){
      assert.match(await p.innerText(footer),/重试/);await p.context().close();continue;
    }
    assert.equal(await warning(p),'');assert.match(await p.innerText(footer),/关闭.*核对/);
    const beforeClose=await read();
    await p.setViewportSize({width:320,height:440});await p.evaluate(()=>document.documentElement.style.fontSize='200%');
    await fit(p);await shot(p,'end-short-'+(payment?'transfer':'charge'));
    await p.locator(field).focus();await p.keyboard.press('Enter');await ready(p);
    assert(await p.isVisible('#form-error'));assert.equal(sends,1);
    let confirmed=false;
    p.once('dialog',async d=>{confirmed=d.type()==='confirm';await d.dismiss();});
    await click(p,footer);assert(confirmed);assert(await p.isVisible('#modal'));
    assert.equal(await p.inputValue(field),value);
    if(!payment){
      assert.deepEqual(await p.locator('input[name=participant]').evaluateAll(xs=>xs.map(x=>x.checked)),[true,false,true]);
      assert.deepEqual((await p.locator('.share-value').allInnerTexts()).filter(Boolean),['$9.01','$9.00']);
    }
    p.once('dialog',d=>d.accept());await click(p,footer);await modalClosed(p);
    assert.equal(sends,1);assert.deepEqual(await read(),beforeClose);
    await inspect(p);await p.context().close();
  }
});
